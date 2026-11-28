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

interface RpcTransaction {
  to?: Hex;
  data?: Hex;
  value?: Hex;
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
  const rpc = <T>(method: string, params: unknown[]) => provider.request({ method, params } as never) as Promise<T>;

  return custom(
    {
      async request({ method, params }: { method: string; params?: unknown }) {
        if (method === "eth_sendTransaction") {
          const [tx] = params as [RpcTransaction];
          let required: bigint | null = null;
          let balance = 0n;
          try {
            const [gas, gasPrice, rawBalance] = await Promise.all([
              rpc<Hex>("eth_estimateGas", [{ from: address, to: tx.to, data: tx.data, value: tx.value ?? "0x0" }]),
              rpc<Hex>("eth_gasPrice", []),
              rpc<Hex>("eth_getBalance", [address, "latest"]),
            ]);
            required = requiredBalanceWei(hexToBigInt(gas), hexToBigInt(gasPrice));
            balance = hexToBigInt(rawBalance);
          } catch {
            // A call that cannot be estimated will fail anyway; let the send surface the real error.
          }
          if (required !== null && balance < required) {
            const outcome = await deps.topUp();
            if (outcome.status === "sent") await deps.waitForReceipt(outcome.hash);
          }
        }
        return provider.request({ method, params } as never);
      },
    },
    { retryCount: 0 },
  );
}
