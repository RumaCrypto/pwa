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

export type TopUpResult =
  | { status: 200; body: { status: "sent"; hash: Hex; amountWei: string } | { status: "not_needed" } }
  | { status: 400 | 403 | 409 | 429 | 503; body: { error: string } };

const fail = (status: 400 | 403 | 409 | 429 | 503, error: string): TopUpResult => ({ status, body: { error } });

/**
 * Tops up one of the caller's own wallets with a little ETH when it cannot pay
 * for its next transaction. Everything from the balance read to the record runs
 * under the drip lock, so a second request sees the first one's top-up.
 */
export async function handleTopUp(body: unknown, userId: string, deps: TopUpDeps): Promise<TopUpResult> {
  const address = (body as { address?: unknown } | null)?.address;
  if (typeof address !== "string" || !isAddress(address)) return fail(400, "Invalid address");
  if (!(await deps.ownsWallet(userId, address))) return fail(403, "Not your wallet");

  const result = await deps.ledger.withLock(async (): Promise<TopUpResult> => {
    let inputs;
    try {
      const [balanceWei, maxFeePerGas, ethUsdPrice, userSendsToday, globalWeiToday] = await Promise.all([
        deps.getBalance(address),
        deps.getMaxFeePerGas(),
        deps.getEthUsdPrice(),
        deps.ledger.userSendsToday(userId),
        deps.ledger.globalWeiToday(),
      ]);
      inputs = { balanceWei, maxFeePerGas, ethUsdPrice, userSendsToday, globalWeiToday };
    } catch (error) {
      console.error("[gas-drip] could not read the top-up inputs:", error instanceof Error ? error.message : "unknown");
      return fail(503, "Gas top-ups are unavailable");
    }

    const decision = decideTopUp({ ...inputs, config: deps.config });
    if (!decision.send) {
      return decision.reason === "balance_ok" ? { status: 200, body: { status: "not_needed" } } : fail(429, "Gas top-up limit reached");
    }

    if ((await deps.funderBalance()) < decision.amountWei) {
      console.error("[gas-drip] the funding wallet cannot cover a top-up; refill it");
      return fail(503, "Gas top-ups are unavailable");
    }

    let hash: Hex;
    try {
      hash = await deps.broadcast(address, decision.amountWei);
    } catch (error) {
      console.error("[gas-drip] top-up broadcast failed:", error instanceof Error ? error.message : "unknown");
      return fail(503, "Gas top-up failed");
    }

    // Counted on broadcast, not on receipt: once the hash exists the ETH may land,
    // so a slow receipt or a function cut off mid-wait must not slip past the caps.
    try {
      await deps.ledger.record(userId, decision.amountWei);
    } catch (error) {
      console.error("[gas-drip] could not record a sent top-up:", error instanceof Error ? error.message : "unknown");
    }

    let outcome: "success" | "reverted" | "timeout";
    try {
      outcome = await deps.confirm(hash);
    } catch (error) {
      console.error("[gas-drip] could not confirm a top-up:", error instanceof Error ? error.message : "unknown");
      outcome = "timeout";
    }
    if (outcome === "reverted") return fail(503, "Gas top-up failed");
    // On "timeout" the client waits for the receipt itself before sending its transaction.
    return { status: 200, body: { status: "sent", hash, amountWei: decision.amountWei.toString() } };
  });

  return result === "busy" ? fail(409, "A top-up is already in progress") : result;
}
