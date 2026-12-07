import { custom, type Address, type EIP1193Provider, type Hex } from "viem";
import { isShortOfGas, type RpcTransaction } from "../client";
import type { AaCall } from "./policy";
import { SponsorshipRefused, toAaCall, type GasCharge, type SendStage } from "./sender";

/**
 * Wraps the wallet's provider so a transaction the wallet cannot pay for in
 * ETH goes out as a Pimlico user operation (sponsored, or paid in USDC); one
 * it can pay for is sent as usual. There is no fallback: a refusal is
 * surfaced and nothing is sent another way. Retries are off so viem never
 * resends on its own.
 */
export function pimlicoTransport(deps: {
  provider: EIP1193Provider;
  address: Address;
  /** Sends the calls as one user operation; resolves with the on-chain tx hash and what the gas cost (null when unknown). */
  send: (calls: AaCall[], onStage?: (stage: SendStage) => void) => Promise<{ hash: Hex; charge: GasCharge | null }>;
  onCharge?: (charge: GasCharge) => void;
  /** Who hears the current send's stages; read per request. */
  onStage?: () => ((stage: SendStage) => void) | undefined;
}) {
  const { provider, address } = deps;
  return custom(
    {
      async request({ method, params }: { method: string; params?: unknown }) {
        if (method !== "eth_sendTransaction") return provider.request({ method, params } as never);

        const [tx] = params as [RpcTransaction];
        if (!(await isShortOfGas(provider, address, tx))) return provider.request({ method, params } as never);

        try {
          const { hash, charge } = await deps.send([toAaCall(tx)], deps.onStage?.());
          if (charge) deps.onCharge?.(charge);
          return hash;
        } catch (error) {
          // The original stays in `cause`, so callers can still tell why.
          if (error instanceof SponsorshipRefused) throw new Error("The network cost could not be covered", { cause: error });
          throw error;
        }
      },
    },
    { retryCount: 0 },
  );
}
