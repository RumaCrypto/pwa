import type { Address, Hex } from "viem";
import { buyFeeTypedData, transferWithAuthorizationData } from "../fees/buy-fee-authorization";
import type { SignBuyFee } from "../fees/buy-fee-client";
import { WouldRevert } from "../gas/client";
import { findInCauses } from "../gas/gas-error";
import { NotEnoughUsdcForGas, SigningFailed, SponsorshipRefused } from "../gas/pimlico/sender";
import { isUserRejection } from "../intents/withdraw-execution";
import type { LinkChain } from "./chain";
import { LinkApiError, type LinkApi } from "./client";
import { linkNonce, matchesLinkId, type LinkFields } from "./fingerprint";
import { errorKind, logLink, shortId } from "./log";
import { clearPendingSend, pendingSendKey, readPendingSend, savePendingSend, type PendingSend, type SendStorage } from "./pending-send";
import { checkHash, resolveAttempt, type AttemptResult } from "./verify";

type Paid = { kind: "paid"; txHash: Hex; paidAt: number };
export type SendResult = Paid | { kind: "unknown" };

/** Every code means this send moved no money. "already-sending" says nothing about the earlier one. */
export type LinkSendCode = "not-started" | "closed" | "changed" | "own-link" | "rejected" | "uncovered" | "already-sending";

export class LinkSendError extends Error {
  /** With "already-sending": the earlier send, when known. */
  readonly saved: PendingSend | null;

  constructor(readonly code: LinkSendCode, { saved = null, ...options }: { cause?: unknown; saved?: PendingSend | null } = {}) {
    super(code, options);
    this.name = "LinkSendError";
    this.saved = saved;
  }
}

export interface SendDeps {
  attempt: LinkApi["attempt"];
  chain: LinkChain;
  sign: SignBuyFee;
  /** Sends this calldata to USDC on Base. */
  submit(data: Hex): Promise<Hex>;
  /** Waits until the transaction is mined; needs its own time limit. */
  waitReceipt(hash: Hex): Promise<unknown>;
  networkCost(): string | undefined;
  storage: SendStorage;
}

/** The server gives 5 minutes; the rest is room for clocks that differ. */
const MAX_VALIDITY_S = 15 * 60;

/** Sends running in this tab, before storage knows about them. */
const running = new Set<string>();

export const isSending = (wallet: Address, id: string): boolean => running.has(pendingSendKey(wallet, id));

/** The last send of this tab, whatever happens to its saved copy or to the screen that started it. */
export interface TabSend {
  /** Null until it is saved. */
  send: PendingSend | null;
  /** Null while it isn't known. "unsent": it moved nothing. */
  result: Paid | "unsent" | null;
}
const tabSends = new Map<string, TabSend>();

export const tabSend = (wallet: Address, id: string): TabSend | null => tabSends.get(pendingSendKey(wallet, id)) ?? null;

/** Once its result is known. One still running stays. */
export function forgetTabSend(wallet: Address, id: string): void {
  if (!isSending(wallet, id)) tabSends.delete(pendingSendKey(wallet, id));
}

/** For a send found paid later, when the device can't store that. */
export function rememberPaid(send: PendingSend, result: Paid): void {
  tabSends.set(pendingSendKey(send.wallet, send.id), { send, result });
}

/** Sends the link's exact transfer. Throws only when this send moved nothing; any doubt is "unknown". */
export async function sendLink(link: LinkFields & { id: string }, wallet: Address, deps: SendDeps): Promise<SendResult> {
  const key = pendingSendKey(wallet, link.id);
  const earlier = tabSends.get(key);
  // Unresolved counts even if its saved copy is gone.
  if (running.has(key) || (earlier?.send && !earlier.result)) throw new LinkSendError("already-sending", { saved: earlier?.send });
  running.add(key);
  const known: TabSend = { send: null, result: null };
  tabSends.set(key, known);
  try {
    const { pending, data } = await prepare(link, wallet, deps);
    known.send = pending;
    const result = await submit(pending, data, deps, (send) => (known.send = send));
    if (result.kind === "paid") known.result = result;
    return result;
  } catch (error) {
    // The earlier send isn't this one.
    if (error instanceof LinkSendError && error.code === "already-sending") tabSends.delete(key);
    else known.result = "unsent";
    throw error;
  } finally {
    running.delete(key);
  }
}

/** Everything before the wallet can send: any failure here moved nothing. */
async function prepare({ id, address, units, name, note, salt }: LinkFields & { id: string }, wallet: Address, deps: SendDeps) {
  const stopIfSaved = () => {
    const saved = readPendingSend(deps.storage, wallet, id);
    if (saved) throw new LinkSendError("already-sending", { saved });
  };
  try {
    stopIfSaved();
    if (address.toLowerCase() === wallet.toLowerCase()) throw new LinkSendError("own-link");

    const { validBefore, fromBlock } = await deps.attempt(id, wallet).catch((cause: unknown) => {
      throw new LinkSendError(attemptCode(cause), { cause });
    });
    if (!matchesLinkId(id, { address, units, name, note, salt })) throw new LinkSendError("changed");
    const checkExpiry = async () => {
      const { timestamp } = await deps.chain.head();
      if (validBefore <= timestamp || validBefore > timestamp + MAX_VALIDITY_S) throw new Error("The expiry is out of range");
    };
    await checkExpiry();

    const authorization = { from: wallet, to: address, value: units, validAfter: 0n, validBefore: BigInt(validBefore), nonce: linkNonce(id) };
    const signature = await deps.sign(buyFeeTypedData(authorization)).catch((cause: unknown) => {
      throw new LinkSendError(isUserRejection(cause) ? "rejected" : "not-started", { cause });
    });
    const data = transferWithAuthorizationData({ ...authorization, signature });

    const pending: PendingSend = { id, wallet, address, units: units.toString(), name, fromBlock: fromBlock.toString(), validBefore };
    // The person may have taken long to sign.
    await checkExpiry();
    // Another tab may have saved one meanwhile.
    stopIfSaved();
    savePendingSend(deps.storage, wallet, id, pending);
    return { pending, data };
  } catch (cause) {
    throw cause instanceof LinkSendError ? cause : new LinkSendError("not-started", { cause });
  }
}

function attemptCode(error: unknown): LinkSendCode {
  switch (error instanceof LinkApiError ? error.code : null) {
    case "closed": return "closed";
    case "own-link": return "own-link";
    case "tampered": return "changed";
    default: return "not-started";
  }
}

/** From here the money may have left. */
async function submit(pending: PendingSend, data: Hex, deps: SendDeps, onHash: (send: PendingSend) => void): Promise<SendResult> {
  const { id, wallet } = pending;
  const clear = () => quietly(() => clearPendingSend(deps.storage, wallet, id));
  const unknown = (error?: unknown): SendResult => {
    logLink("send_unknown", { link: shortId(id), error: errorKind(innermost(error)) });
    return { kind: "unknown" };
  };

  let txHash: Hex;
  try {
    txHash = await deps.submit(data);
  } catch (cause) {
    const code = unsentCode(cause);
    if (!code || !(await isUnused(pending, deps.chain))) return unknown(cause);
    clear();
    throw new LinkSendError(code, { cause });
  }
  const networkCost = quietly(() => deps.networkCost());
  const sent = { ...pending, txHash, networkCost };
  onHash(sent);
  quietly(() => savePendingSend(deps.storage, wallet, id, sent));

  try {
    await deps.waitReceipt(txHash);
    const result = await checkHash(deps.chain, expected(pending), [wallet], txHash);
    if (result.kind !== "paid") return unknown();
    clear();
    return result;
  } catch (error) {
    return unknown(error);
  }
}

/**
 * The code for an error raised strictly before any broadcast, or null. The wallet's own
 * ETH send proves nothing: Privy's modal can retry a broadcast that timed out and then
 * report a rejection or a lack of ETH.
 */
function unsentCode(error: unknown): LinkSendCode | null {
  // First: a delegation that wasn't signed also carries SponsorshipRefused.
  const unsigned = findInCauses(error, (e): e is SigningFailed => e instanceof SigningFailed);
  if (unsigned) return isUserRejection(unsigned) ? "rejected" : "not-started";
  if (findInCauses(error, (e): e is WouldRevert => e instanceof WouldRevert)) return "not-started";
  const refused = findInCauses(
    error,
    (e): e is NotEnoughUsdcForGas | SponsorshipRefused => e instanceof NotEnoughUsdcForGas || e instanceof SponsorshipRefused,
  );
  return refused ? "uncovered" : null;
}

/** Another device may have used the authorization, so the network must say it hasn't. */
async function isUnused({ id, wallet }: PendingSend, chain: LinkChain): Promise<boolean> {
  try {
    const { number } = await chain.head();
    return !(await chain.authorizationUsed(wallet, linkNonce(id), number));
  } catch {
    return false;
  }
}

/** The wrappers' names say nothing; the first error does. */
function innermost(error: unknown): unknown {
  let current = error;
  for (let depth = 0; depth < 10 && current instanceof Error && current.cause instanceof Error; depth++) current = current.cause;
  return current;
}

/** Storage or a cost that fails after the wallet has the send changes nothing about it. */
export function quietly<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch {
    return undefined;
  }
}

const expected = ({ id, address, units }: PendingSend) => ({ id, address, units: BigInt(units) });

/** What became of a saved send. If it throws, we don't know. */
export async function settlePendingSend(send: PendingSend, chain: LinkChain): Promise<AttemptResult> {
  const { wallet, fromBlock, validBefore, txHash } = send;
  // Much cheaper than searching. Only "paid" counts: another transaction may have carried the same authorization.
  const byHash = txHash && (await checkHash(chain, expected(send), [wallet], txHash).catch(() => null));
  if (byHash && byHash.kind === "paid") return byHash;
  return resolveAttempt(chain, expected(send), { wallet, fromBlock: BigInt(fromBlock), validBefore });
}
