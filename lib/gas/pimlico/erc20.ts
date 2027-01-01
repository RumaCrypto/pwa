import { decodeEventLog, decodeFunctionData, encodeFunctionData, erc20Abi, isAddress, type Address, type Hex } from "viem";
import { TRANSFER_WITH_AUTHORIZATION_ABI } from "@/lib/fees/buy-fee-authorization";
import type { AaCall } from "./policy";

/** What Pimlico's `pimlico_getTokenQuotes` says about paying gas in one token. */
export type TokenQuote = { paymaster: Address; exchangeRate: bigint; postOpGas: bigint };

/** Reads the first quote of a whole JSON-RPC answer; null when it is missing or malformed. */
export function parseTokenQuote(raw: unknown): TokenQuote | null {
  const quote = (raw as { result?: { quotes?: unknown[] } } | null | undefined)?.result?.quotes?.[0] as
    | { paymaster?: unknown; exchangeRate?: unknown; postOpGas?: unknown }
    | undefined;
  if (!quote || typeof quote.paymaster !== "string" || !isAddress(quote.paymaster, { strict: false })) return null;
  const { exchangeRate, postOpGas } = quote;
  // "0x" passes isHex but BigInt("0x") throws, so require at least one digit.
  const hexDigits = /^0x[0-9a-fA-F]+$/;
  if (typeof exchangeRate !== "string" || !hexDigits.test(exchangeRate)) return null;
  if (typeof postOpGas !== "string" || !hexDigits.test(postOpGas)) return null;
  // A zero rate would make the approval 0 USDC, so it is as unusable as a missing one.
  if (BigInt(exchangeRate) === 0n) return null;
  return { paymaster: quote.paymaster as Address, exchangeRate: BigInt(exchangeRate), postOpGas: BigInt(postOpGas) };
}

/**
 * The most USDC the paymaster can charge for an operation (Pimlico's
 * BaseSingletonPaymaster formula). The approval must cover this, not the
 * likely cost, because the paymaster pulls the maximum up front and refunds.
 */
export function maxCostInToken(
  op: {
    preVerificationGas: bigint;
    callGasLimit: bigint;
    verificationGasLimit: bigint;
    paymasterPostOpGasLimit?: bigint;
    paymasterVerificationGasLimit?: bigint;
    maxFeePerGas: bigint;
  },
  quote: TokenQuote,
): bigint {
  const gas =
    op.preVerificationGas +
    op.callGasLimit +
    op.verificationGasLimit +
    (op.paymasterPostOpGasLimit ?? 0n) +
    (op.paymasterVerificationGasLimit ?? 0n);
  return ((gas * op.maxFeePerGas + quote.postOpGas * op.maxFeePerGas) * quote.exchangeRate) / 10n ** 18n;
}

/**
 * Prepends the exact approval for the paymaster, unless the current allowance
 * already covers it. `resetFirst` approves 0 before it: USDT on Ethereum
 * reverts an approval over a non-zero allowance.
 */
export function withPaymasterApproval(
  calls: AaCall[],
  input: { token: Address; paymaster: Address; amount: bigint; allowance: bigint; resetFirst?: boolean },
): AaCall[] {
  if (input.allowance >= input.amount) return calls;
  const approve = (amount: bigint): AaCall => ({
    to: input.token,
    value: 0n,
    data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [input.paymaster, amount] }),
  });
  return input.resetFirst ? [approve(0n), approve(input.amount), ...calls] : [approve(input.amount), ...calls];
}

const SPENDING_ABI = [...erc20Abi, ...TRANSFER_WITH_AUTHORIZATION_ABI];

/** Sums the token's `transfer` calls and the transfers `owner` signed; approvals and other calls do not move USDC. */
export function usdcTransferredBy(calls: AaCall[], token: Address, owner?: Address): bigint {
  let total = 0n;
  for (const call of calls) {
    if (call.to.toLowerCase() !== token.toLowerCase()) continue;
    try {
      const { functionName, args } = decodeFunctionData({ abi: SPENDING_ABI, data: call.data });
      if (functionName === "transfer") total += args[1];
      if (functionName === "transferWithAuthorization" && args[0].toLowerCase() === owner?.toLowerCase()) total += args[2];
    } catch {
      // Not an ERC-20 call (or not one we know): it moves no USDC we can count.
    }
  }
  return total;
}

/** `call` with its `transfer` of `token` set to `amount`; null when it is no such transfer. */
export function withTransferAmount(call: AaCall, token: Address, amount: bigint): AaCall | null {
  if (call.to.toLowerCase() !== token.toLowerCase()) return null;
  try {
    const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data: call.data });
    if (functionName !== "transfer") return null;
    return { ...call, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [args[0], amount] }) };
  } catch {
    return null;
  }
}

/** Pimlico's ERC-20 paymasterData: mode byte, flags byte, then fixed fields; the treasury is bytes 98..117. */
const TREASURY_OFFSET = 98;
const TREASURY_END = 118;

/**
 * Where an ERC-20 operation's USDC goes: the treasury in its paymasterData,
 * not the paymaster. Null unless the data is ERC-20 mode (mode byte >> 1 is
 * 1) with no flags and long enough to hold the treasury.
 */
export function treasuryOf(paymasterData: Hex): Address | null {
  if (!/^0x([0-9a-fA-F]{2})*$/.test(paymasterData) || (paymasterData.length - 2) / 2 < TREASURY_END) return null;
  const byte = (index: number) => parseInt(paymasterData.slice(2 + index * 2, 4 + index * 2), 16);
  if (byte(0) >> 1 !== 1 || byte(1) !== 0) return null;
  return `0x${paymasterData.slice(2 + TREASURY_OFFSET * 2, 2 + TREASURY_END * 2).toLowerCase()}` as Address;
}

/** What `recipient` (the paymaster's treasury) actually kept: transfers from the user to it, minus refunds back. Never below zero. */
export function usdcPaidTo(
  logs: { address: Address; topics: Hex[]; data: Hex }[],
  from: Address,
  recipient: Address,
  token: Address,
): bigint {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  let net = 0n;
  for (const log of logs) {
    if (!same(log.address, token)) continue;
    try {
      const event = decodeEventLog({ abi: erc20Abi, eventName: "Transfer", topics: log.topics as [Hex, ...Hex[]], data: log.data });
      if (same(event.args.from, from) && same(event.args.to, recipient)) net += event.args.value;
      else if (same(event.args.from, recipient) && same(event.args.to, from)) net -= event.args.value;
    } catch {
      // Not a Transfer log (e.g. Approval): skip.
    }
  }
  return net > 0n ? net : 0n;
}
