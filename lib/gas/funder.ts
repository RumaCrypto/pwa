import "server-only";
import { WaitForTransactionReceiptTimeoutError, parseAbi, type Address, type Hex, type PublicClient } from "viem";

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

/** The two Privy server-wallet calls the funder needs. */
export interface ServerWallet {
  getAddress(walletId: string): Promise<Address>;
  sendTransaction(walletId: string, tx: { to: Address; value: bigint }): Promise<Hex>;
}

/** The gas drip's funding wallet: a Privy server wallet the app controls, with no private key here. */
export function createFunder(deps: {
  walletId: string;
  privy: ServerWallet;
  client: Pick<PublicClient, "getBalance" | "waitForTransactionReceipt">;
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
