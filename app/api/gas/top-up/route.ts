import { NextRequest, NextResponse } from "next/server";
import { toHex, type Address, type Hex } from "viem";
import { DEFAULT_SETTLEMENT_NETWORK } from "@/constants/blockchain";
import { FLAGS } from "@/lib/flags";
import { readChargeConfig } from "@/lib/gas/charge";
import { readDripConfig } from "@/lib/gas/config";
import { createFunder, readEthUsdPrice, type ServerWallet } from "@/lib/gas/funder";
import { getGasLedger } from "@/lib/gas/ledger";
import { handleTopUp } from "@/lib/gas/top-up-handler";
import { buildLimiter, guardRequest, readGuardConfig, type Limiter } from "@/lib/intents/guard";
import { privy, userOwnsWallet, verifyPrivyToken } from "@/lib/intents/privy-server";
import { baseClient } from "@/lib/viem";

export const runtime = "nodejs";
// Waiting for the drip lock and then for the top-up's receipt can pass Vercel's default limit.
export const maxDuration = 60;

const CAIP2 = `eip155:${DEFAULT_SETTLEMENT_NETWORK.id}` as const;
const RATE_LIMIT = { limit: 5, windowMs: 60_000 };

let limiter: Promise<Limiter> | undefined;

const serverWallet: ServerWallet = {
  async getAddress(walletId) {
    return (await privy().wallets().get(walletId)).address as Address;
  },
  async sendTransaction(walletId, { to, value, data }) {
    const { hash } = await privy()
      .wallets()
      .ethereum()
      .sendTransaction(walletId, { caip2: CAIP2, params: { transaction: { to, value: toHex(value), ...(data ? { data } : {}) } } });
    return hash as Hex;
  },
};

/** Tops up one of the signed-in user's wallets with a little ETH for gas (issue #33). */
export async function POST(request: NextRequest) {
  // With the feature off the route should not exist, not just be unlinked.
  if (!FLAGS.gasDrip) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const walletId = process.env.GAS_DRIP_WALLET_ID;
  if (!walletId || !process.env.PRIVY_APP_SECRET || !process.env.NEXT_PUBLIC_PRIVY_APP_ID) {
    return NextResponse.json({ error: "Gas top-ups are not configured" }, { status: 503 });
  }

  limiter ??= buildLimiter(RATE_LIMIT);
  const shared = await limiter;
  // This route moves money, so it always needs a session, whatever INTENTS_AUTH_REQUIRED says.
  const caller = await guardRequest(request, {
    config: { ...readGuardConfig(), authRequired: true },
    verify: verifyPrivyToken,
    limiter: (key) => shared(`gas-top-up:${key}`),
  });
  if (caller instanceof Response) return caller;

  const ledger = await getGasLedger();
  if (!ledger) {
    console.error("[gas-drip] refusing to run in production without Redis (UPSTASH_REDIS_REST_* or KV_REST_API_*)");
    return NextResponse.json({ error: "Gas top-ups are not configured" }, { status: 503 });
  }

  const funder = createFunder({ walletId, privy: serverWallet, client: baseClient });
  const body: unknown = await request.json().catch(() => null);
  const result = await handleTopUp(body, caller.userId!, {
    config: readDripConfig(),
    ledger,
    ownsWallet: userOwnsWallet,
    getBalance: (address) => baseClient.getBalance({ address }),
    getMaxFeePerGas: async () => (await baseClient.estimateFeesPerGas()).maxFeePerGas,
    getEthUsdPrice: () => readEthUsdPrice(baseClient),
    funderBalance: funder.balance,
    broadcast: funder.broadcast,
    confirm: funder.confirm,
    charge: readChargeConfig(),
    checkAuthorization: funder.checkAuthorization,
    collect: funder.collect,
    authorizationUsed: funder.authorizationUsed,
  });
  return NextResponse.json(result.body, { status: result.status });
}
