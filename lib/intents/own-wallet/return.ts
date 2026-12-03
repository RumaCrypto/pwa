import { getAddress, type Address } from "viem";
import { isValidNetworkAddress } from "../addresses";
import type { IntentsToken } from "../networks";
import { ETH_GAS_RESERVE, type OwnWalletBalance } from "./balances";
import { OWN_WALLET_TOKENS, type OwnWalletNetwork } from "./config";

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
  const amount = balance.token.address === null ? balance.amount - ETH_GAS_RESERVE : balance.amount;
  if (amount <= 0n) throw new Error("Balance does not cover the gas reserve");
  const hash = await deps.transfer(to, amount);
  const { status } = await deps.waitForReceipt({ hash });
  if (status !== "success") throw new Error(`Return transfer reverted: ${hash}`);
  return { hash };
}
