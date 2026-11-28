import { custom, hexToBigInt, type Address, type EIP1193Provider, type Hex } from "viem";
import { requiredBalanceWei } from "./policy";

export type TopUpOutcome = { status: "sent"; hash: Hex } | { status: "not_needed" };

/** Asks the server to top up `address` with gas; throws the server's error message on failure. */
export async function requestGasTopUp(address: Address, token: string | null, fetchImpl: typeof fetch = fetch): Promise<TopUpOutcome> {
  const response = await fetchImpl("/api/gas/top-up", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}` },
    body: JSON.stringify({ address }),
  });
  const body = (await response.json().catch(() => null)) as (TopUpOutcome & { error?: string }) | null;
  if (!response.ok || !body) throw new Error(body?.error ?? `Gas top-up failed (${response.status})`);
  return body.status === "sent" ? { status: "sent", hash: body.hash } : { status: "not_needed" };
}

export interface RpcTransaction {
  to?: Hex;
  data?: Hex;
  value?: Hex;
  gas?: Hex;
}

/**
 * Wraps the wallet's provider so every `eth_sendTransaction` first checks the
 * wallet can pay for its gas, and if not, gets it topped up and waits for the
 * ETH to land. Everything else goes straight to the provider. Retries are off:
 * viem would otherwise repeat a failed top-up (a plain Error) three times.
 */
export function ensureGasTransport(deps: {
  provider: EIP1193Provider;
  address: Address;
  topUp: () => Promise<TopUpOutcome>;
  waitForReceipt: (hash: Hex) => Promise<void>;
}) {
  const { provider, address } = deps;
  return custom(
    {
      async request({ method, params }: { method: string; params?: unknown }) {
        if (method === "eth_sendTransaction" && (await isShortOfGas(provider, address, (params as [RpcTransaction])[0]))) {
          const outcome = await deps.topUp();
          if (outcome.status === "sent") await deps.waitForReceipt(outcome.hash);
        }
        return provider.request({ method, params } as never);
      },
    },
    { retryCount: 0 },
  );
}

/**
 * Whether `address` cannot cover `tx`: gas limit × fee (with headroom) plus the
 * value it sends, honoring a limit the caller set above the estimate. False
 * when the call cannot be estimated: it will fail anyway, and the send then
 * surfaces the real error.
 */
async function isShortOfGas(provider: EIP1193Provider, address: Address, tx: RpcTransaction): Promise<boolean> {
  const rpc = (method: string, params: unknown[]) => provider.request({ method, params } as never) as Promise<Hex>;
  try {
    const [estimate, gasPrice, balance] = await Promise.all([
      rpc("eth_estimateGas", [{ from: address, to: tx.to, data: tx.data, value: tx.value ?? "0x0" }]).then(hexToBigInt),
      rpc("eth_gasPrice", []).then(hexToBigInt),
      rpc("eth_getBalance", [address, "latest"]).then(hexToBigInt),
    ]);
    const callerLimit = tx.gas ? hexToBigInt(tx.gas) : 0n;
    const limit = callerLimit > estimate ? callerLimit : estimate;
    const value = tx.value ? hexToBigInt(tx.value) : 0n;
    return balance < requiredBalanceWei(limit, gasPrice) + value;
  } catch {
    return false;
  }
}

/**
 * For flows that check gas before signing (withdraw to wallet): with the drip
 * on, the wallet client tops the wallet up right before the send, so a "no
 * gas" verdict here would only block the top-up from ever happening.
 */
export async function gasPrecheck(gasDrip: boolean, check: () => Promise<boolean>): Promise<boolean> {
  return gasDrip ? true : check();
}

export type TransportKind = "sponsored" | "drip" | "direct";

/** Which transport the wallet client uses; sponsorship wins when both features are on. */
export function transportKind(flags: { sponsor: boolean; gasDrip: boolean }): TransportKind {
  if (flags.sponsor) return "sponsored";
  return flags.gasDrip ? "drip" : "direct";
}
