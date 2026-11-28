import "server-only";
import {
  WaitForTransactionReceiptTimeoutError,
  encodeFunctionData,
  parseAbi,
  parseSignature,
  verifyTypedData,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { USDC_ADDRESS_BASE } from "@/lib/usdc";
import { TRANSFER_WITH_AUTHORIZATION_TYPES, USDC_EIP712_DOMAIN, type TransferAuthorization } from "./charge";

/** Chainlink ETH/USD on Base mainnet; answers carry 8 decimals. */
export const ETH_USD_FEED: Address = "0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70";
const FEED_ABI = parseAbi(["function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)"]);
/** Older than this, a top-up could be priced off a stale market. */
const MAX_PRICE_AGE_S = 3600;
/** Kept well inside the route's 60 s budget; the client waits for the receipt again on its side. */
const RECEIPT_TIMEOUT_MS = 20_000;

/** ETH/USD with 8 decimals; throws when the feed answers nothing usable or is stale. */
export async function readEthUsdPrice(
  client: Pick<PublicClient, "readContract">,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<bigint> {
  const [, answer, , updatedAt] = await client.readContract({ address: ETH_USD_FEED, abi: FEED_ABI, functionName: "latestRoundData" });
  if (answer <= 0n) throw new Error("ETH/USD feed returned no price");
  if (nowSeconds - Number(updatedAt) > MAX_PRICE_AGE_S) throw new Error("ETH/USD price is stale");
  return answer;
}

const USDC_ABI = parseAbi([
  "function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)",
  "function authorizationState(address authorizer, bytes32 nonce) view returns (bool)",
  "function balanceOf(address account) view returns (uint256)",
]);

/** The two Privy server-wallet calls the funder needs. */
export interface ServerWallet {
  getAddress(walletId: string): Promise<Address>;
  sendTransaction(walletId: string, tx: { to: Address; value: bigint; data?: Hex }): Promise<Hex>;
}

export type AuthorizationCheck = "ok" | "bad_signature" | "used" | "insufficient_usdc" | "rejected";

function transferWithAuthorizationData(auth: TransferAuthorization, signature: Hex): Hex {
  const { r, s, v, yParity } = parseSignature(signature);
  return encodeFunctionData({
    abi: USDC_ABI,
    functionName: "transferWithAuthorization",
    args: [auth.from, auth.to, auth.value, auth.validAfter, auth.validBefore, auth.nonce, Number(v ?? BigInt(yParity + 27)), r, s],
  });
}

/** The gas drip's funding wallet: a Privy server wallet the app controls, with no private key here. */
export function createFunder(deps: {
  walletId: string;
  privy: ServerWallet;
  client: Pick<PublicClient, "getBalance" | "waitForTransactionReceipt" | "readContract" | "call">;
}) {
  let address: Promise<Address> | undefined;
  const funderAddress = () => (address ??= deps.privy.getAddress(deps.walletId));

  return {
    address: funderAddress,
    async balance(): Promise<bigint> {
      return deps.client.getBalance({ address: await funderAddress() });
    },
    /** Signs and broadcasts the top-up; resolves once Privy returns its hash. */
    broadcast(to: Address, amountWei: bigint): Promise<Hex> {
      return deps.privy.sendTransaction(deps.walletId, { to, value: amountWei });
    },
    /**
     * Everything that would make the charge fail, checked without spending gas:
     * the signature off-chain, the nonce and the USDC balance on-chain, and
     * finally a simulated `transferWithAuthorization`. The simulation also
     * catches wallets USDC verifies through ERC-1271 (a 7702-delegated EOA
     * has code), where a plain ECDSA signature may not be accepted.
     */
    async checkAuthorization(auth: TransferAuthorization, signature: Hex): Promise<AuthorizationCheck> {
      const signed = await verifyTypedData({
        address: auth.from,
        domain: USDC_EIP712_DOMAIN,
        types: TRANSFER_WITH_AUTHORIZATION_TYPES,
        primaryType: "TransferWithAuthorization",
        message: auth,
        signature,
      }).catch(() => false);
      if (!signed) return "bad_signature";

      const [used, balance] = await Promise.all([
        deps.client.readContract({ address: USDC_ADDRESS_BASE, abi: USDC_ABI, functionName: "authorizationState", args: [auth.from, auth.nonce] }),
        deps.client.readContract({ address: USDC_ADDRESS_BASE, abi: USDC_ABI, functionName: "balanceOf", args: [auth.from] }),
      ]);
      if (used) return "used";
      if (balance < auth.value) return "insufficient_usdc";

      try {
        await deps.client.call({ account: await funderAddress(), to: USDC_ADDRESS_BASE, data: transferWithAuthorizationData(auth, signature) });
      } catch {
        return "rejected";
      }
      return "ok";
    },
    /** Whether USDC has consumed this authorization, i.e. the charge happened. */
    authorizationUsed(auth: Pick<TransferAuthorization, "from" | "nonce">): Promise<boolean> {
      return deps.client.readContract({ address: USDC_ADDRESS_BASE, abi: USDC_ABI, functionName: "authorizationState", args: [auth.from, auth.nonce] });
    },
    /** Submits the user's signed authorization from the server wallet; resolves with the hash. */
    collect(auth: TransferAuthorization, signature: Hex): Promise<Hex> {
      return deps.privy.sendTransaction(deps.walletId, { to: USDC_ADDRESS_BASE, value: 0n, data: transferWithAuthorizationData(auth, signature) });
    },
    /** Waits for a broadcast top-up; a slow receipt is "timeout", not an error, since the ETH may still land. */
    async confirm(hash: Hex): Promise<"success" | "reverted" | "timeout"> {
      try {
        const receipt = await deps.client.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS });
        return receipt.status === "success" ? "success" : "reverted";
      } catch (error) {
        if (error instanceof WaitForTransactionReceiptTimeoutError) return "timeout";
        throw error;
      }
    },
  };
}
