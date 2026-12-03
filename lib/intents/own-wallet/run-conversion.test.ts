import { beforeEach, describe, expect, it, vi } from "vitest";
import { NotEnoughUsdcForGas, SponsorshipRefused } from "@/lib/gas/pimlico/sender";
import { IntentsApiError } from "../api";
import type { WithdrawQuote, WithdrawQuoteRequest } from "../quote";
import { WithdrawError } from "../withdraw-errors";
import { ETH_GAS_RESERVE } from "./balances";
import { OWN_WALLET_TOKENS } from "./config";
import { conversionPhaseFor, getConversion, saveConversion, type OwnWalletConversion } from "./conversions";
import {
  arrivals,
  claimAutoAttempt,
  ownWalletErrorKey,
  resetConversionState,
  runConversion,
  startOnce,
  wasAutoAttempted,
  type RunConversionDeps,
} from "./run-conversion";

function memoryStorage() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

const NOW = new Date("2026-12-02T12:00:00Z");
const OWNER = "0x1111111111111111111111111111111111111111" as const;
const DEPOSIT = "0x9f3a00000000000000000000000000000000c21e";
const HASH = `0x${"ab".repeat(32)}` as const;
const USDT0 = OWN_WALLET_TOKENS.arb.find((t) => t.symbol === "USDT0")!;
const ETH = OWN_WALLET_TOKENS.arb.find((t) => t.symbol === "ETH")!;
const BALANCE = { network: "arb" as const, token: USDT0, amount: 20_000_000n };

const quoteFor = (request: WithdrawQuoteRequest): WithdrawQuote => ({
  depositAddress: DEPOSIT,
  amountIn: request.amount,
  amountInFormatted: "20.0",
  amountOut: "19900000",
  amountOutFormatted: "19.9",
  minAmountOut: "19800000",
  timeEstimate: 60,
  deadline: "2026-12-02T12:30:00.000Z",
});

function setup(overrides: Partial<RunConversionDeps> = {}) {
  const transfer = vi.fn(async () => HASH);
  const deps: RunConversionDeps = {
    storage: memoryStorage(),
    now: () => NOW,
    owner: OWNER,
    assetId: "nep141:arb-usdt0",
    quote: vi.fn(async (request: WithdrawQuoteRequest) => quoteFor(request)),
    signer: vi.fn(async () => ({
      readBalance: async () => 20_000_000n,
      transfer,
      waitForReceipt: async () => ({ status: "success" as const }),
      submitTx: async () => {},
      networkCost: () => "paid:12000",
    })),
    ...overrides,
  };
  return { deps, transfer };
}

const conversion = (overrides: Partial<OwnWalletConversion> = {}): OwnWalletConversion => ({
  depositAddress: "0xold",
  network: "arb",
  symbol: "USDT0",
  amountFormatted: "5",
  amountOutFormatted: "4.9",
  createdAt: NOW,
  deadline: new Date("2026-12-02T12:30:00Z"),
  phase: "awaiting_deposit",
  transferTxHash: HASH,
  ...overrides,
});

beforeEach(() => resetConversionState());

describe("runConversion", () => {
  it("quotes the whole balance, sends it and records the network cost", async () => {
    const { deps, transfer } = setup();
    const result = await runConversion(BALANCE, deps);
    expect(vi.mocked(deps.quote).mock.calls[0][0]).toMatchObject({ amount: "20000000", recipient: OWNER, refundTo: OWNER, dry: false });
    expect(transfer).toHaveBeenCalledWith(DEPOSIT, 20_000_000n);
    expect(result).toMatchObject({ phase: "awaiting_deposit", networkCost: "paid:12000" });
    expect(getConversion(deps.storage, DEPOSIT)?.networkCost).toBe("paid:12000");
  });

  it("keeps the gas reserve back on ETH", async () => {
    const { deps } = setup();
    await runConversion({ network: "arb", token: ETH, amount: ETH_GAS_RESERVE + 1000n }, { ...deps, signer: async () => ({ ...(await setup().deps.signer()), readBalance: async () => ETH_GAS_RESERVE + 1000n }) });
    expect(vi.mocked(deps.quote).mock.calls[0][0].amount).toBe("1000");
  });

  it("returns an active conversion without quoting or signing", async () => {
    const { deps } = setup();
    saveConversion(deps.storage, conversion());
    await expect(runConversion(BALANCE, deps)).resolves.toMatchObject({ depositAddress: "0xold" });
    expect(deps.quote).not.toHaveBeenCalled();
    expect(deps.signer).not.toHaveBeenCalled();
  });

  it("treats busy as already converting", async () => {
    const { deps } = setup();
    const execute = vi.fn(async () => {
      saveConversion(deps.storage, conversion());
      throw new WithdrawError("busy");
    });
    await expect(runConversion(BALANCE, { ...deps, execute })).resolves.toMatchObject({ depositAddress: "0xold" });
  });

  it("retries once keeping back the gas the token must pay", async () => {
    const { deps } = setup();
    const execute = vi
      .fn()
      .mockRejectedValueOnce(new WithdrawError("reverted", undefined, { cause: new Error("wrapped", { cause: new NotEnoughUsdcForGas(50_000n) }) }))
      .mockResolvedValueOnce(conversion({ depositAddress: DEPOSIT }));
    await runConversion(BALANCE, { ...deps, execute });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(vi.mocked(deps.quote).mock.calls[1][0].amount).toBe(String(20_000_000n - 60_000n));
  });

  it("gives up after the one gas retry", async () => {
    const { deps } = setup();
    const short = new WithdrawError("reverted", undefined, { cause: new NotEnoughUsdcForGas(50_000n) });
    const execute = vi.fn().mockRejectedValue(short);
    await expect(runConversion(BALANCE, { ...deps, execute })).rejects.toBe(short);
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("does not retry other failures", async () => {
    const { deps } = setup();
    const execute = vi.fn().mockRejectedValue(new WithdrawError("rejected"));
    await expect(runConversion(BALANCE, { ...deps, execute })).rejects.toMatchObject({ code: "rejected" });
    expect(execute).toHaveBeenCalledTimes(1);
  });
});

describe("startOnce", () => {
  it("shares one run between callers of the same key, then lets a new one start", async () => {
    let resolve!: (c: OwnWalletConversion) => void;
    const run = vi.fn(() => new Promise<OwnWalletConversion>((r) => (resolve = r)));
    const a = startOnce("arb:USDT0", run);
    const b = startOnce("arb:USDT0", run);
    expect(run).toHaveBeenCalledTimes(1);
    resolve(conversion());
    await expect(Promise.all([a, b])).resolves.toHaveLength(2);
    await startOnce("arb:USDT0", async () => conversion());
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("frees the key after a failure", async () => {
    await expect(startOnce("k", async () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    await expect(startOnce("k", async () => conversion())).resolves.toBeTruthy();
  });
});

describe("claimAutoAttempt", () => {
  it("claims a balance once; a different amount is a new attempt", () => {
    expect(wasAutoAttempted(BALANCE)).toBe(false);
    expect(claimAutoAttempt(BALANCE)).toBe(true);
    expect(claimAutoAttempt(BALANCE)).toBe(false);
    expect(wasAutoAttempted(BALANCE)).toBe(true);
    expect(claimAutoAttempt({ ...BALANCE, amount: 30_000_000n })).toBe(true);
  });
});

describe("arrivals", () => {
  it("lists new or larger balances of the network only", () => {
    const op = { network: "op" as const, token: OWN_WALLET_TOKENS.op[0], amount: 5n };
    const eth = { network: "arb" as const, token: ETH, amount: 10n };
    const baseline = [BALANCE, eth];
    const current = [{ ...BALANCE, amount: 25_000_000n }, eth, op];
    expect(arrivals(baseline, current, "arb")).toEqual([{ ...BALANCE, amount: 25_000_000n }]);
    expect(arrivals([], current, "arb")).toHaveLength(2);
    expect(arrivals(current, [BALANCE], "arb")).toEqual([]);
  });
});

describe("conversionPhaseFor", () => {
  it("keeps signing until Aurora sees the deposit and transfer_failed for good", () => {
    expect(conversionPhaseFor("signing", "PENDING_DEPOSIT")).toBe("signing");
    expect(conversionPhaseFor("signing", "PROCESSING")).toBe("processing");
    expect(conversionPhaseFor("transfer_failed", "SUCCESS")).toBe("transfer_failed");
    expect(conversionPhaseFor("awaiting_deposit", "SUCCESS")).toBe("completed");
  });
});

describe("ownWalletErrorKey", () => {
  it("uses own-wallet copy where the withdrawal copy names Base or USDC", () => {
    expect(ownWalletErrorKey(new WithdrawError("gas"))).toBe("intents.own.errors.gas");
    expect(ownWalletErrorKey(new WithdrawError("balance"))).toBe("intents.own.errors.balance");
    expect(ownWalletErrorKey(new WithdrawError("reverted", undefined, { cause: new SponsorshipRefused("no") }))).toBe("intents.own.errors.reverted");
    expect(ownWalletErrorKey(new WithdrawError("rejected"))).toBe("withdrawFlow.errors.rejected");
    expect(ownWalletErrorKey(new IntentsApiError("slow down", 429))).toBe("intents.errors.rateLimit");
    expect(ownWalletErrorKey(new Error("x", { cause: { name: "UserRejectedRequestError" } }))).toBe("withdrawFlow.errors.rejected");
    expect(ownWalletErrorKey(new Error("x", { cause: { name: "InsufficientFundsError" } }))).toBe("intents.own.errors.gas");
    expect(ownWalletErrorKey(new Error("unknown"))).toBeNull();
  });
});
