import { NextRequest, NextResponse } from "next/server";
import { erc20Abi, type Address } from "viem";
import { DEFAULT_SETTLEMENT_NETWORK } from "@/constants/blockchain";
import { FLAGS } from "@/lib/flags";
import { getFreeOpsStore, readFreeSponsoredOps } from "@/lib/gas/pimlico/gas-mode";
import { SPONSORED_OPS_PER_DAY, aaNetworkFrom, ownWalletGas } from "@/lib/gas/pimlico/own-wallet";
import { allowedTargets, diamondAddress, treasuryAddress } from "@/lib/gas/pimlico/policy";
import { handleAaRpc, type AaProxyDeps, type JsonRpcRequest, type OwnWalletAaProxyDeps } from "@/lib/gas/pimlico/proxy-handler";
import { buildLimiter, guardRequest, readGuardConfig, type Limiter } from "@/lib/intents/guard";
import { redisUrl } from "@/lib/redis";
import { userOwnsEmbeddedWallet, verifyPrivyToken } from "@/lib/intents/privy-server";
import { USDC_ADDRESS_BASE } from "@/lib/usdc";
import { baseClient, ownWalletClient } from "@/lib/viem";

export const runtime = "nodejs";
// Above the 20 s forward timeout plus the session and chain reads.
export const maxDuration = 30;

/** Receipts aside, an operation paid in USDC makes about 8-9 calls here, and a whole sell flow about 16. */
const RATE_LIMIT = { limit: 60, windowMs: 60_000 };
/** Receipt polling has its own budget: a rate-limited poll must never make a sent op look failed. */
const RECEIPT_RATE_LIMIT = { limit: 120, windowMs: 60_000 };
const RECEIPT_METHODS = new Set(["eth_getUserOperationReceipt", "eth_getUserOperationByHash"]);
const FORWARD_TIMEOUT_MS = 20_000;

let limiter: Promise<Limiter> | undefined;
let receiptLimiter: Promise<Limiter> | undefined;
let sponsoredLimiter: Promise<Limiter> | undefined;

/** Per-user daily cap on sponsored ops off Base; without Redis in production nothing is sponsored. */
async function sponsoredToday(userId: string): Promise<boolean> {
  if (!redisUrl() && process.env.VERCEL_ENV === "production") return false;
  sponsoredLimiter ??= buildLimiter({ limit: SPONSORED_OPS_PER_DAY, windowMs: 24 * 60 * 60 * 1000 }, "ruma:aa-sponsored");
  return (await sponsoredLimiter)(`aa-sponsored-day:${userId}`);
}

/**
 * Ruma's bundler and paymaster endpoint: the client's account-abstraction
 * calls come here, are checked (see handleAaRpc) and go on to Pimlico with
 * Ruma's API key and sponsorship policy, neither of which reaches the browser.
 * `?network=eth|arb|op` serves own-wallet sends on Ethereum, Arbitrum or Optimism.
 */
export async function POST(request: NextRequest) {
  // With the feature off the route should not exist, not just be unlinked.
  if (!FLAGS.gasPimlico) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const selected = aaNetworkFrom(request.nextUrl.searchParams.get("network"), FLAGS.ownWalletDeposits);
  if ("status" in selected) return NextResponse.json({ error: selected.status === 404 ? "Not found" : "Unknown network" }, { status: selected.status });
  const { network } = selected;

  const apiKey = process.env.PIMLICO_API_KEY;
  const policyId = process.env.PIMLICO_SPONSORSHIP_POLICY_ID;
  // Off Base only its own policy, never Base's; unset sponsors nothing there. Ethereum is never sponsored.
  const ownWalletPolicyId = network === "eth" ? null : process.env.PIMLICO_OWN_WALLET_POLICY_ID?.trim() || null;
  if (!apiKey || (network === "base" && !policyId) || !process.env.PRIVY_APP_SECRET || !process.env.NEXT_PUBLIC_PRIVY_APP_ID) {
    return NextResponse.json({ error: "Pimlico is not configured" }, { status: 503 });
  }

const freeOps = network === "base" ? await getFreeOpsStore() : null;
if (network === "base" && !freeOps) return NextResponse.json({ error: "No Pimlico free ops" }, { status: 503 });

  const body: unknown = await request.json().catch(() => null);
  const polling = RECEIPT_METHODS.has((body as { method?: unknown } | null)?.method as string);

  limiter ??= buildLimiter(RATE_LIMIT, "ruma:aa");
  receiptLimiter ??= buildLimiter(RECEIPT_RATE_LIMIT, "ruma:aa-receipt");
  const shared = await (polling ? receiptLimiter : limiter);
  // This route spends Ruma's sponsorship budget, so it always needs a session.
  const caller = await guardRequest(request, {
    config: { ...readGuardConfig(), authRequired: true },
    verify: verifyPrivyToken,
    limiter: (key) => shared(`${polling ? "aa-receipt" : "aa-rpc"}:${key}`),
  });
  if (caller instanceof Response) return caller;

  const chainId = network === "base" ? DEFAULT_SETTLEMENT_NETWORK.id : ownWalletGas(network).chainId;
  const pimlicoUrl = `https://api.pimlico.io/v2/${chainId}/rpc?apikey=${apiKey}`;
  const client = network === "base" ? baseClient : ownWalletClient(network);
  const common = {
    ownsWallet: userOwnsEmbeddedWallet,
    getCode: (address: Address) => client.getCode({ address }),
    getNonce: (address: Address) => client.getTransactionCount({ address }),
    forward: async (rpc: JsonRpcRequest) => {
      const upstream = await fetch(pimlicoUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(rpc),
        signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
      });
      return upstream.json();
    },
  };
  const deps: AaProxyDeps | OwnWalletAaProxyDeps =
    network === "base"
      ? {
          ...common,
          policyId: policyId!,
          targets: allowedTargets(),
          diamond: diamondAddress(),
          treasury: treasuryAddress(),
          freeOps: freeOps!,
          freeOpsLimit: readFreeSponsoredOps(),
          token: USDC_ADDRESS_BASE,
        }
      : {
          ...common,
          ownWallet: ownWalletGas(network),
          policyId: ownWalletPolicyId,
          balanceOf: (token: Address, owner: Address) =>
            ownWalletClient(network).readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
          sponsoredToday,
        };
  const response = await handleAaRpc(body, caller.userId!, deps);
  // Refusals answer 200 with a JSON-RPC error; log them so a failed send can be traced.
  const failure = (response as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  if (failure) console.warn(`[aa-rpc${network === "base" ? "" : `:${network}`}] ${String((body as { method?: unknown } | null)?.method)} → ${String(failure.code)} ${String(failure.message).slice(0, 300)}`);
  return NextResponse.json(response);
}
