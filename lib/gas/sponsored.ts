import { custom, type Address, type EIP1193Provider, type Hex } from "viem";
import { describeError } from "@/lib/errors/describe-error";
import { isShortOfGas, type RpcTransaction } from "./client";

/**
 * Privy native gas sponsorship (EIP-7702 + paymaster), behind
 * NEXT_PUBLIC_FEATURE_GAS_SPONSORSHIP and off today: Privy estimates the gas
 * itself and ignores a caller's limit, so p2p.me's `placeOrder` (~1.5M gas
 * through the 7702 account) reverts with "Execution reverted for an unknown
 * reason". Kept for the light transactions it does handle, should it return.
 */

/** The slice of Privy's `useSendTransaction().sendTransaction` this transport uses. */
export type SponsoredSend = (
  tx: { to?: Hex; data?: Hex; value: Hex; chainId: number },
  options: { sponsor: true; address: Address },
) => Promise<{ hash: Hex }>;

/**
 * Routes `eth_sendTransaction` through Privy with `sponsor: true` only when the
 * wallet cannot pay for its gas (same check as the gas drip); a wallet that can
 * pays as usual. Everything else goes to the wallet's provider. Only `to`, `data` and `value` are forwarded:
 * viem sends JSON-RPC shaped fields (`gas`, hex `type` and `chainId`) that
 * Privy names differently. Retries are off, or viem would resend a failed
 * sponsored transaction (and reopen Privy's modal) three times.
 */
export function sponsoredTransport(deps: { provider: EIP1193Provider; sendTransaction: SponsoredSend; address: Address; chainId: number }) {
  const { provider, sendTransaction, address, chainId } = deps;
  return custom(
    {
      async request({ method, params }: { method: string; params?: unknown }) {
        if (method !== "eth_sendTransaction") return provider.request({ method, params } as never);

        const [tx] = params as [RpcTransaction];
        if (!(await isShortOfGas(provider, address, tx))) return provider.request({ method, params } as never);
        try {
          const { hash } = await sendTransaction({ to: tx.to, data: tx.data, value: tx.value ?? "0x0", chainId }, { sponsor: true, address });
          return hash; // eth_sendTransaction must resolve to the tx hash
        } catch (error) {
          // The bundler drops the revert reason; replay the call to tell a contract revert from a sponsorship failure.
          const revert = await simulateRevert(provider, { from: address, ...tx });
          console.error("[gas-sponsorship] sponsored send failed:", describeError(error), revert ?? "the call succeeds on its own");
          if (revert) throw new Error(`Transaction reverted: ${revert.summary}`, { cause: error });
          throw error;
        }
      },
    },
    { retryCount: 0 },
  );
}

export interface RevertInfo {
  /** The p2p SDK's error code, e.g. "INSUFFICIENT_ALLOWANCE", when the selector is known. */
  code: string | null;
  /** First 4 bytes of the revert data, or null for a bare `revert()`. */
  selector: Hex | null;
  summary: string;
}

/**
 * Replays a call with `eth_call` from the user's address to recover the revert
 * data a bundler drops, named with the p2p SDK's error codes. Null when the
 * call succeeds on its own.
 */
export async function simulateRevert(provider: EIP1193Provider, call: { from: Address } & RpcTransaction): Promise<RevertInfo | null> {
  try {
    await provider.request({
      method: "eth_call",
      params: [{ from: call.from, to: call.to, data: call.data, value: call.value ?? "0x0" }, "latest"],
    } as never);
    return null;
  } catch (error) {
    const data = findRevertData(error);
    const selector = data && data.length >= 10 ? (data.slice(0, 10) as Hex) : null;
    const { parseContractError, getContractErrorMessage } = await import("@p2pdotme/sdk/orders");
    const code = selector ? parseContractError(selector) : null;
    const summary = code ? `${code} (${getContractErrorMessage(code)})` : selector ? `unknown error ${selector}` : describeError(error);
    return { code, selector, summary };
  }
}

/** Digs the hex revert data out of an RPC error, wherever the provider nested it. */
function findRevertData(error: unknown, depth = 0): Hex | null {
  if (!error || typeof error !== "object" || depth > 5) return null;
  const { data, cause } = error as { data?: unknown; cause?: unknown };
  if (typeof data === "string" && data.startsWith("0x")) return data as Hex;
  return findRevertData(data, depth + 1) ?? findRevertData(cause, depth + 1);
}
