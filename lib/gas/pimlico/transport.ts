import { custom, type Address, type EIP1193Provider, type Hex } from "viem";
import { isShortOfGas, type RpcTransaction } from "../client";
import type { AaCall } from "./policy";
import { NotEnoughUsdcForGas, SponsorshipRefused, toAaCall, type GasCharge, type SendStage } from "./sender";

/**
 * The network cost could not be paid and nothing was sent: Pimlico would not
 * cover it (NotEnoughUsdcForGas, SponsorshipRefused), or the wallet's own ETH
 * send was refused for insufficient funds. The original error stays in `cause`.
 */
export class InsufficientFundsForGas extends Error {
  constructor(options: { cause: unknown }) {
    super("insufficient funds for gas", { cause: options.cause });
    this.name = "InsufficientFundsForGas";
  }
}

/** A node's or viem's "insufficient funds" refusal, anywhere in the cause chain: nothing was sent. */
function isInsufficientFunds(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== "object" || depth > 8) return false;
  const { name, message, cause } = error as { name?: unknown; message?: unknown; cause?: unknown };
  if (name === "InsufficientFundsError" || (typeof message === "string" && /insufficient funds/i.test(message))) return true;
  return isInsufficientFunds(cause, depth + 1);
}

/**
 * Wraps the wallet's provider so a transaction the wallet cannot pay for in
 * ETH goes out as a Pimlico user operation (sponsored, or paid in USDC); one
 * it can pay for is sent as usual. There is no fallback: a failure is
 * surfaced and nothing is sent another way, so the user retries by hand.
 * Retries are off so viem never resends on its own.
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
        if (!(await isShortOfGas(provider, address, tx))) {
          try {
            return await provider.request({ method, params } as never);
          } catch (error) {
            if (isInsufficientFunds(error)) throw new InsufficientFundsForGas({ cause: error });
            throw error;
          }
        }

        try {
          const { hash, charge } = await deps.send([toAaCall(tx)], deps.onStage?.());
          if (charge) deps.onCharge?.(charge);
          return hash;
        } catch (error) {
          // Only these two promise nothing was sent; anything else (a revert, an
          // unknown outcome, a rejected signature) is surfaced as it is.
          if (error instanceof SponsorshipRefused || error instanceof NotEnoughUsdcForGas) {
            throw new InsufficientFundsForGas({ cause: error });
          }
          throw error;
        }
      },
    },
    { retryCount: 0 },
  );
}
