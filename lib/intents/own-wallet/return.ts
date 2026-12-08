import { getAddress, type Address } from "viem";
import { isValidNetworkAddress } from "../addresses";
import type { IntentsToken } from "../networks";
import { WithdrawError } from "../withdraw-errors";
import { spendableAmount, type OwnWalletBalance } from "./balances";
import { OWN_WALLET_TOKENS, type OwnWalletNetwork, type OwnWalletToken } from "./config";
import { gasShortfall, gasWithMargin, holdBackGas, retryHoldingBack } from "./gas-hold-back";
import { leftoverAfter, recordLeftover } from "./conversions";
import type { DepositStorage } from "../deposits";

type Hex = `0x${string}`;

export type ReturnRefusal = "empty" | "invalid" | "own" | "token_contract";

/** Validates the address a user pastes to send a balance to. */
export function checkReturnAddress(
  input: string,
  network: OwnWalletNetwork,
  owner: Address,
  tokens: readonly IntentsToken[],
): { ok: true; to: Address } | { ok: false; reason: ReturnRefusal } {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, reason: "empty" };
  if (!isValidNetworkAddress(network, trimmed)) return { ok: false, reason: "invalid" };
  const to = getAddress(trimmed);
  const lower = to.toLowerCase();
  if (lower === owner.toLowerCase()) return { ok: false, reason: "own" };
  // Own-wallet tokens are checked too, so it holds if Aurora's list is empty.
  const contracts = new Set<string>();
  for (const t of tokens) if (t.contractAddress) contracts.add(t.contractAddress.toLowerCase());
  for (const t of OWN_WALLET_TOKENS[network]) if (t.address) contracts.add(t.address.toLowerCase());
  if (contracts.has(lower)) return { ok: false, reason: "token_contract" };
  return { ok: true, to };
}

export interface ReturnDeps {
  transfer: (to: Address, amount: bigint) => Promise<Hex>;
  waitForReceipt: (params: { hash: Hex }) => Promise<{ status: "success" | "reverted" }>;
}

/** Sends the whole balance to `to`; ETH keeps the gas reserve. */
export async function executeReturn(balance: OwnWalletBalance, to: Address, deps: ReturnDeps): Promise<{ hash: Hex }> {
  const amount = spendableAmount(balance);
  if (amount <= 0n) throw new Error("Balance does not cover the gas reserve");
  const hash = await deps.transfer(to, amount);
  const { status } = await deps.waitForReceipt({ hash });
  if (status !== "success") throw new Error(`Return transfer reverted: ${hash}`);
  return { hash };
}

export interface RunReturnDeps {
  input: string;
  network: OwnWalletNetwork;
  token: OwnWalletToken;
  owner: Address;
  tokens: readonly IntentsToken[];
  /** Where what the return left behind is recorded (see recordLeftover); none skips it. */
  storage?: DepositStorage;
  /** The wallet: its transfer, and the token's balance read on-chain right before signing. */
  signer: () => Promise<ReturnDeps & { readBalance: () => Promise<OwnWalletBalance | undefined> }>;
}

export type ReturnOutcome = { ok: false; reason: ReturnRefusal } | { ok: true; hash: Hex; to: Address; amount: bigint };

/**
 * Validates the destination, then sends the token's whole fresh balance there.
 * A token paying its own gas cannot send all of it: retries holding that gas back.
 */
export async function runReturn(deps: RunReturnDeps): Promise<ReturnOutcome> {
  const check = checkReturnAddress(deps.input, deps.network, deps.owner, deps.tokens);
  if (!check.ok) return check;

  const signer = await deps.signer();
  const fresh = await signer.readBalance();
  if (!fresh || spendableAmount(fresh) <= 0n) throw new WithdrawError("balance");

  let outcome: Extract<ReturnOutcome, { ok: true }> | undefined;
  let sending = fresh;
  let heldBack = 0n;
  for (let retries = 0; !outcome; retries++) {
    try {
      const { hash } = await executeReturn(sending, check.to, signer);
      outcome = { ok: true, hash, to: check.to, amount: spendableAmount(sending) };
    } catch (err) {
      const short = gasShortfall(err);
      if (!retryHoldingBack(short, heldBack, retries)) throw err;
      heldBack = gasWithMargin(short);
      sending = { ...fresh, amount: holdBackGas(fresh.amount, short) };
      if (spendableAmount(sending) <= 0n) throw err;
    }
  }
  // What stayed is ours, not a new deposit; the return already went out, so this never fails it.
  if (deps.storage) {
    try {
      const after = (await signer.readBalance())?.amount ?? 0n;
      recordLeftover(deps.storage, deps.owner, deps.network, deps.token.symbol, leftoverAfter(after, fresh.amount, outcome.amount));
    } catch (err) {
      console.error("Could not record the return's leftover", err);
    }
  }
  return outcome;
}
