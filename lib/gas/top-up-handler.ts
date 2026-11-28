import { isAddress, isHex, type Address, type Hex } from "viem";
import { authorizationProblem, chargeTerms, parseAuthorization, type ChargeConfig, type ChargeTerms, type TransferAuthorization } from "./charge";
import type { DripConfig } from "./config";
import type { AuthorizationCheck } from "./funder";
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
  /** Waits for a broadcast transaction (a top-up or a charge). */
  confirm(hash: Hex): Promise<"success" | "reverted" | "timeout">;
  /** What a paid top-up costs and where the USDC goes. */
  charge: ChargeConfig;
  checkAuthorization(auth: TransferAuthorization, signature: Hex): Promise<AuthorizationCheck>;
  /** Submits the user's signed USDC authorization; resolves with the hash. */
  collect(auth: TransferAuthorization, signature: Hex): Promise<Hex>;
  /** Whether USDC has consumed an authorization (the charge happened), read on-chain. */
  authorizationUsed(auth: Pick<TransferAuthorization, "from" | "nonce">): Promise<boolean>;
  nowSeconds?: () => number;
}

export type TopUpCharge = { kind: "free" } | { kind: "credit" } | { kind: "paid"; usdc: string };

type FailStatus = 400 | 403 | 409 | 429 | 503;

export type TopUpResult =
  | { status: 200; body: { status: "sent"; hash: Hex; amountWei: string; charge: TopUpCharge } | { status: "not_needed" } }
  | { status: 402; body: { status: "payment_required"; terms: ChargeTerms } }
  | { status: FailStatus; body: { error: string } };

const fail = (status: FailStatus, error: string): TopUpResult => ({ status, body: { error } });
const UNAVAILABLE = () => fail(503, "Gas top-ups are unavailable");
const reason = (error: unknown) => (error instanceof Error ? error.message : "unknown");

const CHECK_ERRORS: Record<Exclude<AuthorizationCheck, "ok">, string> = {
  bad_signature: "Invalid signature",
  used: "Authorization already used",
  insufficient_usdc: "Not enough USDC to pay the network top-up",
  rejected: "This wallet cannot pay the network top-up with a signature",
};

interface Payment {
  authorization: TransferAuthorization;
  signature: Hex;
}

/**
 * Tops up one of the caller's own wallets with a little ETH when it cannot pay
 * for its next transaction. Each user's first top-up is free; later ones are
 * paid in USDC with a signed EIP-3009 authorization, collected before any ETH
 * goes out. Everything from the balance read to the record runs under the
 * drip lock, so a second request sees the first one's top-up.
 */
export async function handleTopUp(body: unknown, userId: string, deps: TopUpDeps): Promise<TopUpResult> {
  const raw = body as { address?: unknown; authorization?: unknown; signature?: unknown } | null;
  const address = raw?.address;
  if (typeof address !== "string" || !isAddress(address)) return fail(400, "Invalid address");
  if (!(await deps.ownsWallet(userId, address))) return fail(403, "Not your wallet");

  let payment: Payment | null = null;
  if (raw?.authorization !== undefined) {
    const authorization = parseAuthorization(raw.authorization);
    if (!authorization || typeof raw.signature !== "string" || !isHex(raw.signature)) return fail(400, "Invalid authorization");
    payment = { authorization, signature: raw.signature };
  }

  const result = await deps.ledger.withLock(() => topUpLocked(address, userId, payment, deps));
  return result === "busy" ? fail(409, "A top-up is already in progress") : result;
}

/** The decision, the charge and the send, run while holding the drip lock. */
async function topUpLocked(address: Address, userId: string, payment: Payment | null, deps: TopUpDeps): Promise<TopUpResult> {
  const amountWei = await decideAmount(address, userId, deps);
  if (typeof amountWei !== "bigint") return amountWei;

  const charge = await settleCharge(address, userId, payment, deps);
  if ("status" in charge) return charge;

  let hash: Hex;
  try {
    hash = await deps.broadcast(address, amountWei);
  } catch (error) {
    console.error("[gas-drip] top-up broadcast failed:", reason(error));
    if (charge.kind === "free") return fail(503, "Gas top-up failed");
    // The user already paid (now or before): keep it owed rather than lost.
    await deps.ledger.addCredit(userId).catch((e) => console.error(`[gas-drip] could not record a credit for ${userId}:`, reason(e)));
    return fail(503, "Your network top-up is paid and will be sent with your next transaction");
  }

  if (charge.kind === "free") {
    await deps.ledger.markFreeTopUpUsed(userId).catch((e) => console.error("[gas-drip] could not record the free top-up:", reason(e)));
  }
  // Counted on broadcast, not on receipt: once the hash exists the ETH may land,
  // so a slow receipt or a function cut off mid-wait must not slip past the caps.
  await deps.ledger.record(userId, amountWei).catch((error) => console.error("[gas-drip] could not record a sent top-up:", reason(error)));

  const outcome = await deps.confirm(hash).catch((error) => {
    console.error("[gas-drip] could not confirm a top-up:", reason(error));
    return "timeout" as const;
  });
  if (outcome === "reverted") {
    if (charge.kind === "free") return fail(503, "Gas top-up failed");
    // Paid (now or before) but the ETH did not arrive: keep it owed.
    await deps.ledger.addCredit(userId).catch((e) => console.error(`[gas-drip] could not record a credit for ${userId}:`, reason(e)));
    return fail(503, "Your network top-up is paid and will be sent with your next transaction");
  }
  // On "timeout" the client waits for the receipt itself before sending its transaction.
  return { status: 200, body: { status: "sent", hash, amountWei: amountWei.toString(), charge } };
}

/** How this top-up is paid for: the free one, an earlier credit, or a USDC charge collected now. */
async function settleCharge(address: Address, userId: string, payment: Payment | null, deps: TopUpDeps): Promise<TopUpCharge | TopUpResult> {
  if (!(await deps.ledger.freeTopUpUsed(userId))) return { kind: "free" };

  const pending = await settlePendingCharge(userId, deps);
  if (pending !== "none") return pending;

  if (await deps.ledger.consumeCredit(userId)) return { kind: "credit" };

  const { treasury } = deps.charge;
  if (!treasury) return fail(503, "Gas top-ups are not configured");
  if (!payment) return { status: 402, body: { status: "payment_required", terms: chargeTerms({ ...deps.charge, treasury }) } };

  const nowSeconds = (deps.nowSeconds ?? (() => Math.floor(Date.now() / 1000)))();
  const problem = authorizationProblem(payment.authorization, { from: address, config: deps.charge, nowSeconds });
  if (problem) return fail(400, problem);

  const check = await deps.checkAuthorization(payment.authorization, payment.signature).catch((error) => {
    console.error("[gas-drip] could not check a charge authorization:", reason(error));
    return null;
  });
  if (check === null) return UNAVAILABLE();
  if (check !== "ok") return fail(400, CHECK_ERRORS[check]);

  const paid: TopUpCharge = { kind: "paid", usdc: payment.authorization.value.toString() };
  let outcome: "success" | "reverted" | "unknown";
  try {
    outcome = await deps.confirm(await deps.collect(payment.authorization, payment.signature)).then((o) => (o === "timeout" ? "unknown" : o));
  } catch (error) {
    // It may still have been broadcast (e.g. the response was lost).
    console.error(`[gas-drip] charge collection for ${userId} failed:`, reason(error));
    outcome = "unknown";
  }
  if (outcome === "success") return paid;

  // Not confirmed: USDC itself says whether the charge happened (a slow receipt,
  // a lost response, or the same authorization submitted elsewhere).
  const used = await deps.authorizationUsed(payment.authorization).catch(() => null);
  if (used) return paid;
  if (outcome === "unknown") {
    const { from, nonce, validBefore } = payment.authorization;
    console.error(`[gas-drip] charge for ${userId} unconfirmed (nonce ${nonce}); held as pending`);
    await deps.ledger
      .setPendingCharge(userId, { from, nonce, validBefore: validBefore.toString() })
      .catch((e) => console.error(`[gas-drip] could not record a pending charge for ${userId} (nonce ${nonce}):`, reason(e)));
  }
  return fail(503, "Gas top-up payment failed");
}

/**
 * An earlier charge whose outcome was unknown: if USDC shows it went through,
 * it pays for this top-up; if it can no longer go through (expired unused),
 * it is dropped; otherwise no new charge is taken until it settles, so the
 * user is never charged twice for one top-up.
 */
async function settlePendingCharge(userId: string, deps: TopUpDeps): Promise<TopUpCharge | TopUpResult | "none"> {
  const pending = await deps.ledger.pendingCharge(userId);
  if (!pending) return "none";

  const used = await deps.authorizationUsed(pending).catch(() => null);
  if (used) {
    await deps.ledger.clearPendingCharge(userId);
    return { kind: "credit" };
  }
  const nowSeconds = (deps.nowSeconds ?? (() => Math.floor(Date.now() / 1000)))();
  if (used === false && BigInt(pending.validBefore) <= BigInt(nowSeconds)) {
    await deps.ledger.clearPendingCharge(userId);
    return "none";
  }
  return fail(409, "Your last network top-up payment is still being confirmed");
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
