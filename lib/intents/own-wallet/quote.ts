import { isAddress, type Address } from "viem";
import { FLAGS } from "@/lib/flags";
import { USDC_BASE_ASSET_ID, type IntentsToken } from "../networks";
import { MAX_DEADLINE_MS, WITHDRAW_SLIPPAGE_BPS, WITHDRAW_WINDOW_MS, type WithdrawQuoteRequest } from "../quote";
import type { WithdrawCheck } from "../withdraw-check";
import { listedToken } from "./balances";
import { OWN_WALLET_TOKENS, type OwnWalletNetwork } from "./config";

/** EXACT_INPUT to USDC on Base, paid to and refunded on the origin chain to the same own wallet. */
export function buildConversionQuoteRequest({
  assetId,
  amount,
  owner,
  dry,
  now,
}: {
  assetId: string;
  amount: bigint;
  owner: Address;
  dry: boolean;
  now: Date;
}): WithdrawQuoteRequest {
  return {
    dry,
    swapType: "EXACT_INPUT",
    slippageTolerance: WITHDRAW_SLIPPAGE_BPS,
    originAsset: assetId,
    depositType: "ORIGIN_CHAIN",
    destinationAsset: USDC_BASE_ASSET_ID,
    amount: amount.toString(),
    recipient: owner,
    recipientType: "DESTINATION_CHAIN",
    refundTo: owner,
    refundType: "ORIGIN_CHAIN",
    deadline: new Date(now.getTime() + WITHDRAW_WINDOW_MS).toISOString(),
  };
}

/** Into USDC on Base, from somewhere else, back to the same address: not a withdrawal, not an old deposit. */
export function isConversionBody(body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  const r = body as Record<string, unknown>;
  return r.destinationAsset === USDC_BASE_ASSET_ID && r.originAsset !== USDC_BASE_ASSET_ID &&
    r.recipient === r.refundTo &&
    r.refundType === "ORIGIN_CHAIN" &&
    r.swapType === "EXACT_INPUT";
}

const refuse = (status: number, error: string): WithdrawCheck => ({ ok: false, status, error });

function isListedOrigin(assetId: unknown, tokens: readonly IntentsToken[]): boolean {
  return (Object.keys(OWN_WALLET_TOKENS) as OwnWalletNetwork[]).some((network) =>
    OWN_WALLET_TOKENS[network].some((token) => listedToken(network, token, tokens)?.assetId === assetId),
  );
}

/**
 * Server checks for a conversion quote. Like withdrawals, the refund address
 * ties it to the caller; here it is also the recipient. Returns a fresh
 * object so nothing extra (e.g. appFees) reaches Aurora on our key.
 */
export async function checkConversionRequest(
  body: unknown,
  deps: {
    userId: string | null;
    dry: boolean;
    tokens: () => Promise<IntentsToken[]>;
    ownsWallet: (userId: string, address: string) => Promise<boolean>;
    now?: Date;
    enabled?: boolean;
  },
): Promise<WithdrawCheck> {
  if (!(deps.enabled ?? FLAGS.ownWalletDeposits)) return refuse(503, "Conversions are not available");
  if (!deps.userId) return refuse(401, "Sign in required");

  const r = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const now = (deps.now ?? new Date()).getTime();
  const deadlineMs = typeof r.deadline === "string" ? Date.parse(r.deadline) : NaN;
  const shapeOk =
    r.dry === deps.dry &&
    r.swapType === "EXACT_INPUT" &&
    r.slippageTolerance === WITHDRAW_SLIPPAGE_BPS &&
    r.depositType === "ORIGIN_CHAIN" &&
    r.destinationAsset === USDC_BASE_ASSET_ID &&
    typeof r.originAsset === "string" &&
    typeof r.amount === "string" &&
    /^\d+$/.test(r.amount) &&
    BigInt(r.amount) > 0n &&
    typeof r.recipient === "string" &&
    isAddress(r.recipient) &&
    r.recipientType === "DESTINATION_CHAIN" &&
    r.refundTo === r.recipient &&
    r.refundType === "ORIGIN_CHAIN" &&
    deadlineMs > now &&
    deadlineMs <= now + MAX_DEADLINE_MS;
  if (!shapeOk) return refuse(400, "Invalid quote request");

  if (!isListedOrigin(r.originAsset, await deps.tokens())) return refuse(400, "Invalid quote request");
  if (!(await deps.ownsWallet(deps.userId, r.recipient as string))) return refuse(403, "Convert only your own wallet");

  return {
    ok: true,
    request: {
      dry: deps.dry,
      swapType: "EXACT_INPUT",
      slippageTolerance: WITHDRAW_SLIPPAGE_BPS,
      originAsset: r.originAsset as string,
      depositType: "ORIGIN_CHAIN",
      destinationAsset: USDC_BASE_ASSET_ID,
      amount: r.amount as string,
      recipient: r.recipient as string,
      recipientType: "DESTINATION_CHAIN",
      refundTo: r.refundTo as string,
      refundType: "ORIGIN_CHAIN",
      deadline: r.deadline as string,
    },
  };
}
