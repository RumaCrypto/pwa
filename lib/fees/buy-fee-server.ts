import "server-only";
import { createInMemoryRelayStore, createOrders } from "@p2pdotme/sdk/orders";
import { erc20Abi, parseAbi, toHex, WaitForTransactionReceiptTimeoutError, type Address, type Hex } from "viem";
import { DEFAULT_SETTLEMENT_NETWORK } from "@/constants/blockchain";
import { diamondAddress } from "@/lib/gas/pimlico/policy";
import { privy, userOwnsEmbeddedWallet } from "@/lib/intents/privy-server";
import { USDC_ADDRESS_BASE } from "@/lib/usdc";
import { baseClient } from "@/lib/viem";
import { buyFeeTypedData } from "./buy-fee-authorization";
import type { BuyFeeDeps } from "./buy-fee-handler";
import { getBuyFeeStore } from "./buy-fee-store";
import { RAMP_FEE } from "./ramp-fee";

const CAIP2 = `eip155:${DEFAULT_SETTLEMENT_NETWORK.id}` as const;
const RECEIPT_TIMEOUT_MS = 30_000;
const AUTHORIZATION_STATE_ABI = parseAbi(["function authorizationState(address authorizer, bytes32 nonce) view returns (bool)"]);

let orders: ReturnType<typeof createOrders> | undefined;
function serverOrders() {
  const diamond = diamondAddress();
  if (!diamond) throw new Error("NEXT_PUBLIC_DIAMOND_ADDRESS is not set");
  // Reads only: the relay identity is never used here.
  return (orders ??= createOrders({
    publicClient: baseClient,
    diamondAddress: diamond,
    usdcAddress: USDC_ADDRESS_BASE,
    subgraphUrl: process.env.NEXT_PUBLIC_P2P_SUBGRAPH_URL ?? "",
    relayIdentityStore: createInMemoryRelayStore(),
  }));
}

/** Why the buy fee routes cannot run, or null when they can. */
export function buyFeeConfigProblem(): string | null {
  if (!RAMP_FEE.enabled) return "fees off";
  if (!process.env.RUMA_FEE_WALLET_ID) return "RUMA_FEE_WALLET_ID is not set";
  if (!process.env.PRIVY_APP_SECRET || !process.env.NEXT_PUBLIC_PRIVY_APP_ID) return "Privy is not configured";
  if (!diamondAddress()) return "NEXT_PUBLIC_DIAMOND_ADDRESS is not set";
  return null;
}

/** The handler's dependencies, against Base, p2p.me and Ruma's Privy fee wallet; null without a store. */
export async function buyFeeDeps(): Promise<BuyFeeDeps | null> {
  const store = await getBuyFeeStore();
  const walletId = process.env.RUMA_FEE_WALLET_ID;
  if (!store || !walletId) return null;

  return {
    store,
    fee: RAMP_FEE,
    async getOrder(orderId) {
      const result = await serverOrders().getOrder({ orderId });
      if (result.isErr()) throw result.error;
      if (!result.value) return null;
      const { type, status, user, usdcAmount, currency } = result.value;
      return { type, status, user, usdcAmount, currency };
    },
    async getFeeConfig(currency) {
      const result = await serverOrders().getFeeConfig({ currency: currency as Parameters<ReturnType<typeof serverOrders>["getFeeConfig"]>[0]["currency"] });
      return result.isOk() ? result.value : null;
    },
    verifySignature: ({ signature, ...auth }) => {
      const typed = buyFeeTypedData(auth);
      return baseClient
        .verifyTypedData({ address: auth.from, ...typed, message: { ...typed.message }, signature })
        .catch(() => false);
    },
    ownsWallet: userOwnsEmbeddedWallet,
    usdcBalance: (owner: Address) => baseClient.readContract({ address: USDC_ADDRESS_BASE, abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
    authorizationUsed: (from, nonce) =>
      baseClient.readContract({ address: USDC_ADDRESS_BASE, abi: AUTHORIZATION_STATE_ABI, functionName: "authorizationState", args: [from, nonce] }),
    async submit(data) {
      const { hash } = await privy()
        .wallets()
        .ethereum()
        .sendTransaction(walletId, { caip2: CAIP2, params: { transaction: { to: USDC_ADDRESS_BASE, value: toHex(0n), data } } });
      try {
        const receipt = await baseClient.waitForTransactionReceipt({ hash: hash as Hex, timeout: RECEIPT_TIMEOUT_MS });
        return { hash: hash as Hex, status: receipt.status === "success" ? "success" : "reverted" };
      } catch (error) {
        if (error instanceof WaitForTransactionReceiptTimeoutError) return { hash: hash as Hex, status: "timeout" };
        throw error;
      }
    },
    async receiptStatus(hash) {
      const receipt = await baseClient.getTransactionReceipt({ hash }).catch(() => null);
      return receipt ? receipt.status : null;
    },
    nowSeconds: () => Math.floor(Date.now() / 1000),
  };
}
