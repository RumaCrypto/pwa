import { custom, type Address, type EIP1193Provider, type Hex } from "viem";
import { isShortOfGas, type RpcTransaction, type TopUpCharge } from "../client";

/**
 * Pimlico would not sponsor the transaction, and nothing was sent: the user's
 * per-user allowance is spent, the policy expired, Ruma's balance ran out, or
 * our proxy refused the call. Safe to send the same transaction another way.
 */
export class SponsorshipRefused extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SponsorshipRefused";
  }
}

/**
 * Wraps the wallet's provider so a transaction the wallet cannot pay for goes
 * out as a Pimlico-sponsored user operation; one it can pay for is sent as
 * usual. If Pimlico refuses before anything was sent, `fallback` sends it
 * (the gas drip or a direct send). Any later failure is surfaced, never sent
 * again. Retries are off so viem never resends on its own.
 */
export function pimlicoTransport(deps: {
  provider: EIP1193Provider;
  address: Address;
  /** Sends the transaction as a sponsored user operation; resolves with the on-chain tx hash. */
  sponsor: (tx: RpcTransaction) => Promise<Hex>;
  fallback: (method: string, params: unknown) => Promise<unknown>;
  onTopUp?: (charge: TopUpCharge) => void;
}) {
  const { provider, address } = deps;
  return custom(
    {
      async request({ method, params }: { method: string; params?: unknown }) {
        if (method !== "eth_sendTransaction") return provider.request({ method, params } as never);

        const [tx] = params as [RpcTransaction];
        if (!(await isShortOfGas(provider, address, tx))) return provider.request({ method, params } as never);

        try {
          const hash = await deps.sponsor(tx);
          deps.onTopUp?.({ kind: "free" });
          return hash;
        } catch (error) {
          if (!(error instanceof SponsorshipRefused)) throw error;
          console.warn("[pimlico] sponsorship refused, using the fallback:", error.message);
          return deps.fallback(method, params);
        }
      },
    },
    { retryCount: 0 },
  );
}
