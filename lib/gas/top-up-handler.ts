import { isAddress, type Address, type Hex } from "viem";
import type { DripConfig } from "./config";
import type { GasLedger } from "./ledger";
import { decideTopUp } from "./policy";

export interface TopUpDeps {
  config: DripConfig;
  ledger: GasLedger;
  ownsWallet(userId: string, address: string): Promise<boolean>;
  getBalance(address: Address): Promise<bigint>;
  getMaxFeePerGas(): Promise<bigint>;
  /** Chainlink's 8 decimals; throws when the price is stale or unreadable. */
  getEthUsdPrice(): Promise<bigint>;
  funderBalance(): Promise<bigint>;
  /** Signs and broadcasts ETH from the funding wallet; resolves with the hash. */
  broadcast(to: Address, amountWei: bigint): Promise<Hex>;
  /** Waits for a broadcast top-up. */
  confirm(hash: Hex): Promise<"success" | "reverted" | "timeout">;
}

type FailStatus = 400 | 403 | 409 | 429 | 503;

export type TopUpResult =
  | { status: 200; body: { status: "sent"; hash: Hex; amountWei: string } | { status: "not_needed" } }
  | { status: FailStatus; body: { error: string } };

const fail = (status: FailStatus, error: string): TopUpResult => ({ status, body: { error } });
const UNAVAILABLE = () => fail(503, "Gas top-ups are unavailable");
const reason = (error: unknown) => (error instanceof Error ? error.message : "unknown");

/**
 * Tops up one of the caller's own wallets with a little ETH when it cannot pay
 * for its next transaction. Everything from the balance read to the record runs
 * under the drip lock, so a second request sees the first one's top-up.
 */
export async function handleTopUp(body: unknown, userId: string, deps: TopUpDeps): Promise<TopUpResult> {
  const address = (body as { address?: unknown } | null)?.address;
  if (typeof address !== "string" || !isAddress(address)) return fail(400, "Invalid address");
  if (!(await deps.ownsWallet(userId, address))) return fail(403, "Not your wallet");

  const result = await deps.ledger.withLock(() => topUpLocked(address, userId, deps));
  return result === "busy" ? fail(409, "A top-up is already in progress") : result;
}

/** The decision and the send, run while holding the drip lock. */
async function topUpLocked(address: Address, userId: string, deps: TopUpDeps): Promise<TopUpResult> {
  const amountWei = await decideAmount(address, userId, deps);
  if (typeof amountWei !== "bigint") return amountWei;

  let hash: Hex;
  try {
    hash = await deps.broadcast(address, amountWei);
  } catch (error) {
    console.error("[gas-drip] top-up broadcast failed:", reason(error));
    return fail(503, "Gas top-up failed");
  }

  // Counted on broadcast, not on receipt: once the hash exists the ETH may land,
  // so a slow receipt or a function cut off mid-wait must not slip past the caps.
  await deps.ledger.record(userId, amountWei).catch((error) => console.error("[gas-drip] could not record a sent top-up:", reason(error)));

  const outcome = await deps.confirm(hash).catch((error) => {
    console.error("[gas-drip] could not confirm a top-up:", reason(error));
    return "timeout" as const;
  });
  if (outcome === "reverted") return fail(503, "Gas top-up failed");
  // On "timeout" the client waits for the receipt itself before sending its transaction.
  return { status: 200, body: { status: "sent", hash, amountWei: amountWei.toString() } };
}

/** How much to send, or the answer to give when nothing should be sent. */
async function decideAmount(address: Address, userId: string, deps: TopUpDeps): Promise<bigint | TopUpResult> {
  let decision;
  try {
    const [balanceWei, maxFeePerGas, ethUsdPrice, userSendsToday, globalWeiToday] = await Promise.all([
      deps.getBalance(address),
      deps.getMaxFeePerGas(),
      deps.getEthUsdPrice(),
      deps.ledger.userSendsToday(userId),
      deps.ledger.globalWeiToday(),
    ]);
    decision = decideTopUp({ balanceWei, maxFeePerGas, ethUsdPrice, userSendsToday, globalWeiToday, config: deps.config });
  } catch (error) {
    console.error("[gas-drip] could not read the top-up inputs:", reason(error));
    return UNAVAILABLE();
  }

  if (!decision.send) {
    return decision.reason === "balance_ok" ? { status: 200, body: { status: "not_needed" } } : fail(429, "Gas top-up limit reached");
  }

  const funderBalance = await deps.funderBalance().catch((error) => {
    console.error("[gas-drip] could not read the funding wallet's balance:", reason(error));
    return null;
  });
  if (funderBalance === null) return UNAVAILABLE();
  if (funderBalance < decision.amountWei) {
    console.error("[gas-drip] the funding wallet cannot cover a top-up; refill it");
    return UNAVAILABLE();
  }
  return decision.amountWei;
}
