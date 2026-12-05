import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { USDC_BASE_ASSET_ID } from "./networks";

const flags = vi.hoisted(() => ({ ownWalletDeposits: true }));
const checks = vi.hoisted(() => ({
  withdraw: vi.fn(),
  conversion: vi.fn(),
  deposit: vi.fn(),
}));

vi.mock("@/lib/flags", () => ({ FLAGS: flags }));
vi.mock("./guard", () => ({ intentsGuard: vi.fn(async () => ({ userId: "u1" })) }));
vi.mock("./aurora", () => ({
  auroraApiKey: () => "key",
  auroraUrl: (endpoint: string) => `https://aurora.test/${endpoint}`,
  fetchAuroraTokens: vi.fn(async () => []),
}));
vi.mock("./privy-server", () => ({ userOwnsWallet: vi.fn(async () => true) }));
vi.mock("./near-account", () => ({ nearAccountExists: vi.fn(async () => true) }));
vi.mock("./deposit-check", () => ({ checkDepositAsset: vi.fn(async () => null) }));
vi.mock("./withdraw-check", () => ({ checkWithdrawRequest: checks.withdraw }));
vi.mock("./own-wallet/quote", async (original) => ({
  ...(await original<typeof import("./own-wallet/quote")>()),
  checkConversionRequest: checks.conversion,
}));
vi.mock("./quote", async (original) => ({
  ...(await original<typeof import("./quote")>()),
  validateQuoteRequest: checks.deposit,
}));

const { handleQuote } = await import("./quote-handler");

const OWNER = "0x1111111111111111111111111111111111111111";
const post = (body: unknown) => new NextRequest("http://localhost/api/intents/quote", { method: "POST", body: JSON.stringify(body) });

const withdrawal = { originAsset: USDC_BASE_ASSET_ID, destinationAsset: "nep141:arb-usdt", recipient: "0x2222222222222222222222222222222222222222" };
const conversion = {
  originAsset: "nep141:arb-usdt0",
  destinationAsset: USDC_BASE_ASSET_ID,
  recipient: OWNER,
  refundTo: OWNER,
  refundType: "ORIGIN_CHAIN",
  swapType: "EXACT_INPUT",
};
const deposit = { originAsset: "nep141:tron-usdt", destinationAsset: USDC_BASE_ASSET_ID, recipient: OWNER, refundTo: "T-refund", refundType: "ORIGIN_CHAIN" };

describe("handleQuote routing", () => {
  const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));

  beforeEach(() => {
    vi.clearAllMocks();
    flags.ownWalletDeposits = true;
    vi.stubGlobal("fetch", fetchMock);
    checks.withdraw.mockResolvedValue({ ok: true, request: { kind: "withdrawal" } });
    checks.conversion.mockResolvedValue({ ok: true, request: { kind: "conversion" } });
    checks.deposit.mockReturnValue({ kind: "deposit", originAsset: "nep141:tron-usdt", recipient: OWNER });
  });

  const forwarded = () => JSON.parse((fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body as string);

  it("sends a USDC-on-Base origin through the withdrawal check", async () => {
    expect((await handleQuote(post(withdrawal), "live")).status).toBe(200);
    expect(checks.withdraw).toHaveBeenCalledOnce();
    expect(checks.conversion).not.toHaveBeenCalled();
    expect(forwarded()).toEqual({ kind: "withdrawal" });
  });

  it("sends an own-wallet conversion through the conversion check, live and dry", async () => {
    expect((await handleQuote(post(conversion), "live")).status).toBe(200);
    expect(checks.conversion).toHaveBeenCalledWith(conversion, expect.objectContaining({ userId: "u1", dry: false }));
    expect(forwarded()).toEqual({ kind: "conversion" });
    await handleQuote(post(conversion), "dry");
    expect(checks.conversion).toHaveBeenLastCalledWith(conversion, expect.objectContaining({ dry: true }));
    expect(checks.withdraw).not.toHaveBeenCalled();
    expect(checks.deposit).not.toHaveBeenCalled();
  });

  it("refuses a conversion with the feature off before checking it", async () => {
    flags.ownWalletDeposits = false;
    expect((await handleQuote(post(conversion), "live")).status).toBe(503);
    expect(checks.conversion).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends anything else through the old deposit check, live only", async () => {
    expect((await handleQuote(post(deposit), "live")).status).toBe(200);
    expect(checks.deposit).toHaveBeenCalledOnce();
    expect(checks.conversion).not.toHaveBeenCalled();
    expect(forwarded()).toMatchObject({ kind: "deposit" });
    expect((await handleQuote(post(deposit), "dry")).status).toBe(400);
  });

  it("answers a failed check with its status, forwarding nothing", async () => {
    checks.conversion.mockResolvedValue({ ok: false, status: 403, error: "Convert only your own wallet" });
    const response = await handleQuote(post(conversion), "live");
    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
