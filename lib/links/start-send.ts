import { encodeFunctionData, type Address } from "viem";
import { findInCauses } from "../gas/gas-error";
import { networkCostField } from "../gas/operating-costs";
import { NotEnoughUsdcForGas, type GasCharge } from "../gas/pimlico/sender";
import { USDC_ADDRESS_BASE, erc20TransferAbi } from "../usdc";
import { within } from "./deadline";
import type { SessionDeps } from "./link-session";
import type { DeviceStorage } from "./pending-send";
import type { OpenLink } from "./screen-state";
import { LinkSendError, quietly, type SendResult } from "./send-link";

const WALLET_MS = 30_000;
const PRICE_MS = 15_000;

interface Signer {
  address: Address;
  gasCharges(): GasCharge[];
  /** Throws NotEnoughUsdcForGas when the balance wouldn't cover the gas too. */
  checkGas: ((tx: { to: Address; data: `0x${string}` }) => Promise<void>) | null;
}

export interface StartDeps<W extends Signer> {
  /** The account on screen. */
  wallet: Address | null;
  /** Null when the browser blocks it. */
  storage: DeviceStorage | null;
  /** Null when it can't be read. */
  balance(): Promise<bigint | null>;
  getWallet(): Promise<W>;
  send(signer: W, storage: DeviceStorage): Promise<SendResult>;
}

/** Checks what sending needs, then sends. Throws only when nothing was sent. */
export async function startSend<W extends Signer>(link: OpenLink, deps: StartDeps<W>): ReturnType<SessionDeps["send"]> {
  const { wallet, storage } = deps;
  const available = await deps.balance();
  if (available === null || !storage || !wallet) throw new LinkSendError("not-started");
  if (available < BigInt(link.units)) return { kind: "short" };

  const signer = await within(WALLET_MS, deps.getWallet());
  if (signer.address.toLowerCase() !== wallet.toLowerCase()) throw new LinkSendError("not-started");
  await within(PRICE_MS, requireGas(signer, link)).catch((cause: unknown) => {
    // Any other failure says nothing about the balance: the send checks again.
    if (findInCauses(cause, (e): e is NotEnoughUsdcForGas => e instanceof NotEnoughUsdcForGas)) throw new LinkSendError("uncovered", { cause });
  });

  const result = await deps.send(signer, storage);
  return { ...result, networkCost: quietly(() => networkCostField(signer.gasCharges)) };
}

/** Prices a plain transfer of the same amount: the real one needs a signature first. */
async function requireGas({ checkGas }: Signer, { address, units }: OpenLink): Promise<void> {
  const data = encodeFunctionData({ abi: erc20TransferAbi, functionName: "transfer", args: [address, BigInt(units)] });
  await checkGas?.({ to: USDC_ADDRESS_BASE, data });
}
