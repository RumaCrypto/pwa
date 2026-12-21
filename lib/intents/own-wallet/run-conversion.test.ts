import { beforeEach, describe, expect, it, vi } from "vitest";
import { NotEnoughUsdcForGas, SponsorshipRefused } from "@/lib/gas/pimlico/sender";
import { IntentsApiError } from "../api";
import type { WithdrawQuote, WithdrawQuoteRequest } from "../quote";
import { WithdrawError } from "../withdraw-errors";
import { ethGasReserve } from "./balances";
import { OWN_WALLET_TOKENS } from "./config";
import { conversionPhaseFor, getConversion, isLeftover, saveConversion, type OwnWalletConversion } from "./conversions";
import {
  ConversionPriceRefused,
  arrivals,
  claimAutoAttempt,
  conversionFloor,
  oneAtATime,
  ownWalletErrorKey,
  quoteRefusal,
  resetConversionState,
  runConversion,
  startOnce,
  wasAutoAttempted,
  type RunConversionDeps,
} from "./run-conversion";

const ETH_GAS_RESERVE = ethGasReserve("arb");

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
    priceUsd: 1,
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
    expect(transfer).toHaveBeenCalledWith(DEPOSIT, 20_000_000n, expect.any(Function));
    expect(result).toMatchObject({ phase: "awaiting_deposit", networkCost: "paid:12000" });
    expect(getConversion(deps.storage, DEPOSIT)?.networkCost).toBe("paid:12000");
  });

  it("records what stayed after the send as a leftover, capped against a stale read", async () => {
    const eth = { network: "arb" as const, token: ETH, amount: ETH_GAS_RESERVE + 1000n };
    // ETH paid its gas: less than the reserve stayed.
    const { deps } = setup();
    let left = eth.amount;
    const signer = async () => ({ ...(await setup().deps.signer()), readBalance: async () => left, transfer: async () => ((left = ETH_GAS_RESERVE - 50n), HASH) });
    await runConversion(eth, { ...deps, signer });
    expect(isLeftover(deps.storage, OWNER, { ...eth, amount: ETH_GAS_RESERVE - 50n })).toBe(true);
    expect(isLeftover(deps.storage, OWNER, { ...eth, amount: ETH_GAS_RESERVE - 49n })).toBe(false);

    // A stale read still showing the whole balance records only what was there less what left.
    const stale = setup();
    await runConversion(BALANCE, stale.deps);
    expect(isLeftover(stale.deps.storage, OWNER, { ...BALANCE, amount: 0n })).toBe(true);
    expect(isLeftover(stale.deps.storage, OWNER, { ...BALANCE, amount: 1n })).toBe(false);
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
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await runConversion(BALANCE, { ...deps, execute });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(vi.mocked(deps.quote).mock.calls[1][0].amount).toBe(String(20_000_000n - 50_000n));
    // A recovered first try is a warning, not an error.
    expect(warn).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("reports quoting before each quote, and pricing again on the gas retry", async () => {
    const onProgress = vi.fn();
    const { deps } = setup({ onProgress });
    const execute = vi.fn(async (_input: unknown, d: { onProgress?: (p: { step: "pricing" }) => void }) => {
      d.onProgress?.({ step: "pricing" });
      if (execute.mock.calls.length === 1) throw new WithdrawError("reverted", undefined, { cause: new NotEnoughUsdcForGas(50_000n) });
      return conversion({ depositAddress: DEPOSIT });
    });
    await runConversion(BALANCE, { ...deps, execute: execute as never });
    expect(onProgress.mock.calls.map(([p]) => p.step)).toEqual(["quoting", "pricing", "quoting", "pricing"]);
  });

  it("holds back the new shortfall plus 20% when the fee rose before the retry", async () => {
    const { deps } = setup();
    const short = (needed: bigint) => new WithdrawError("reverted", undefined, { cause: new NotEnoughUsdcForGas(needed) });
    const execute = vi
      .fn()
      .mockRejectedValueOnce(short(50_000n))
      .mockRejectedValueOnce(short(55_000n))
      .mockResolvedValueOnce(conversion({ depositAddress: DEPOSIT }));
    await runConversion(BALANCE, { ...deps, execute });
    expect(vi.mocked(deps.quote).mock.calls[2][0].amount).toBe(String(20_000_000n - 66_000n));
  });

  it("gives up after the two gas retries", async () => {
    const { deps } = setup();
    const short = new WithdrawError("reverted", undefined, { cause: new NotEnoughUsdcForGas(50_000n) });
    const execute = vi.fn().mockRejectedValue(short);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(runConversion(BALANCE, { ...deps, execute })).rejects.toBe(short);
    expect(execute).toHaveBeenCalledTimes(3);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]).toContain(short);
    vi.restoreAllMocks();
  });

  it("keeps and logs the shortfall when holding back the gas leaves nothing to send", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { deps } = setup();
    const short = new WithdrawError("reverted", undefined, { cause: new NotEnoughUsdcForGas(20_000_000n) });
    const execute = vi.fn().mockRejectedValue(short);
    await expect(runConversion(BALANCE, { ...deps, execute })).rejects.toMatchObject({ code: "balance", cause: short });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]).toContain(short);
    log.mockRestore();
  });

  it("prices the gas first and quotes once, holding it back with the margin", async () => {
    const onProgress = vi.fn();
    const gasCost = vi.fn(async () => 50_000n);
    const { deps, transfer } = setup({ onProgress });
    const signer = async () => ({ ...(await setup().deps.signer()), transfer, gasCost });
    await runConversion(BALANCE, { ...deps, signer });
    expect(gasCost).toHaveBeenCalledTimes(1);
    expect(deps.quote).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deps.quote).mock.calls[0][0].amount).toBe(String(20_000_000n - 55_000n));
    expect(transfer).toHaveBeenCalledWith(DEPOSIT, 20_000_000n - 55_000n, expect.any(Function));
    expect(onProgress.mock.calls.map(([p]) => p.step).slice(0, 2)).toEqual(["pricing", "quoting"]);
  });

  it("sends the whole balance when the gas costs it nothing", async () => {
    const { deps } = setup();
    const signer = async () => ({ ...(await setup().deps.signer()), gasCost: async () => 0n });
    await runConversion(BALANCE, { ...deps, signer });
    expect(vi.mocked(deps.quote).mock.calls[0][0].amount).toBe("20000000");
  });

  it("holds back the shortfall when pricing finds the gas short, keeping it as the cause", async () => {
    const { deps } = setup();
    const short = new NotEnoughUsdcForGas(50_000n);
    const signer = async () => ({ ...(await setup().deps.signer()), gasCost: async () => Promise.reject(short) });
    await runConversion(BALANCE, { ...deps, signer });
    expect(vi.mocked(deps.quote).mock.calls[0][0].amount).toBe(String(20_000_000n - 55_000n));

    const all = setup();
    const empty = async () => ({ ...(await setup().deps.signer()), gasCost: async () => Promise.reject(new NotEnoughUsdcForGas(20_000_000n)) });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(runConversion(BALANCE, { ...all.deps, signer: empty })).rejects.toMatchObject({ code: "balance", cause: { neededUsdc: 20_000_000n } });
    expect(all.deps.quote).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("falls back to the retry when the gas cannot be priced", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { deps } = setup();
    const signer = async () => ({ ...(await setup().deps.signer()), gasCost: async () => Promise.reject(new Error("bundler down")) });
    await runConversion(BALANCE, { ...deps, signer });
    expect(vi.mocked(deps.quote).mock.calls[0][0].amount).toBe("20000000");
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("does not retry other failures", async () => {
    const { deps } = setup();
    const execute = vi.fn().mockRejectedValue(new WithdrawError("rejected"));
    await expect(runConversion(BALANCE, { ...deps, execute })).rejects.toMatchObject({ code: "rejected" });
    expect(execute).toHaveBeenCalledTimes(1);
  });
});

describe("conversion quote floor", () => {
  const priced = (minAmountOut: string) => vi.fn(async (request: WithdrawQuoteRequest) => ({ ...quoteFor(request), minAmountOut }));

  it("values stablecoins at $1 and ETH at Aurora's price, less slippage and the fee margin", () => {
    expect(conversionFloor(20_000_000n, USDT0, 0.5)).toBe(18_800_000n);
    expect(conversionFloor(10n ** 16n, ETH, 3000)).toBe(28_200_000n);
    expect(conversionFloor(10n ** 16n, ETH, Number.NaN)).toBeNull();
  });

  it("refuses, without signing, a quote guaranteeing less than the floor", async () => {
    const { deps, transfer } = setup({ quote: priced("18799999") });
    await expect(runConversion(BALANCE, deps)).rejects.toEqual(new ConversionPriceRefused("floor"));
    expect(transfer).not.toHaveBeenCalled();
    expect(ownWalletErrorKey(new ConversionPriceRefused("floor"))).toBe("intents.own.errors.priceFloor");
  });

  it("prices ETH from the token list", async () => {
    const eth = { network: "arb" as const, token: ETH, amount: ETH_GAS_RESERVE + 10n ** 16n };
    const signer = async () => ({ ...(await setup().deps.signer()), readBalance: async () => eth.amount });
    const low = setup({ quote: priced("19800000"), priceUsd: 3000, signer });
    await expect(runConversion(eth, low.deps)).rejects.toMatchObject({ reason: "floor" });
    const fair = setup({ quote: priced("29000000"), priceUsd: 3000, signer });
    await expect(runConversion(eth, fair.deps)).resolves.toMatchObject({ phase: "awaiting_deposit" });
  });

  it("refuses a quote below the estimate the user saw (manual)", async () => {
    const shown = { amount: 20_000_000n, estimate: { minAmountOut: "19900000" } };
    const { deps, transfer } = setup({ shown });
    await expect(runConversion(BALANCE, deps)).rejects.toEqual(new ConversionPriceRefused("moved"));
    expect(transfer).not.toHaveBeenCalled();
    expect(ownWalletErrorKey(new ConversionPriceRefused("moved"))).toBe("intents.own.errors.priceMoved");
    // Within the 0.1% drift it goes through.
    const ok = setup({ shown: { amount: 20_000_000n, estimate: { minAmountOut: "19810000" } } });
    await expect(runConversion(BALANCE, ok.deps)).resolves.toMatchObject({ phase: "awaiting_deposit" });
  });

  it("scales the shown estimate down when gas is held back", async () => {
    // The retry quotes 19.94 of the 20 shown: 19.85 scales to 19.79, which the second quote holds; unscaled it would not.
    const shown = { amount: 20_000_000n, estimate: { minAmountOut: "19850000" } };
    const quote = vi.fn(async (request: WithdrawQuoteRequest) => ({ ...quoteFor(request), minAmountOut: request.amount === "20000000" ? "19850000" : "19790000" }));
    const execute = vi
      .fn()
      .mockRejectedValueOnce(new WithdrawError("reverted", undefined, { cause: new NotEnoughUsdcForGas(50_000n) }))
      .mockResolvedValueOnce(conversion({ depositAddress: DEPOSIT }));
    const { deps } = setup({ shown, quote, execute });
    await expect(runConversion(BALANCE, deps)).resolves.toMatchObject({ depositAddress: DEPOSIT });
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("judges a held-back retry by what Aurora keeps, not a proportional share of the estimate", () => {
    // Arbitrum 2026-12-04: 0.20 USDC shown (min 195573), the retry after holding back 1.2 x 32824
    // quotes 160612 (min 156563). Aurora's fee is ~0.0024 USDC fixed, so scaling 195573 by
    // 160612/200000 asked 157058 and refused it as "moved".
    const ARB_USDC = OWN_WALLET_TOKENS.arb.find((t) => t.symbol === "USDC")!;
    const shown = { amount: 200_000n, estimate: { minAmountOut: "195573" } };
    const retry = { ...quoteFor({ amount: "160612" } as WithdrawQuoteRequest), minAmountOut: "156563" };
    expect(quoteRefusal(retry, ARB_USDC, 1, shown)).toBeNull();
    // Keeping more than the user saw kept (plus the 0.1% drift) is still a move.
    expect(quoteRefusal({ ...retry, minAmountOut: "156000" }, ARB_USDC, 1, shown)).toBe("moved");
    // The same amount as shown is judged as before.
    expect(quoteRefusal({ ...retry, amountIn: "200000", minAmountOut: "195400" }, ARB_USDC, 1, shown)).toBeNull();
    expect(quoteRefusal({ ...retry, amountIn: "200000", minAmountOut: "195300" }, ARB_USDC, 1, shown)).toBe("moved");
  });

  it("compares an 18-decimal stablecoin with USDC in the same unit", () => {
    const BSC_USDT = OWN_WALLET_TOKENS.bsc.find((t) => t.symbol === "USDT")!;
    const amount = (5n * 10n ** 18n).toString();
    const shown = { amount: 5n * 10n ** 18n, estimate: { minAmountOut: "4943000" } };
    const quote = { ...quoteFor({ amount } as WithdrawQuoteRequest), minAmountOut: "4943000" };
    expect(quoteRefusal(quote, BSC_USDT, 1, shown)).toBeNull();
    // 0.1% of drift is 5000 units; one more is a move.
    expect(quoteRefusal({ ...quote, minAmountOut: "4938000" }, BSC_USDT, 1, shown)).toBeNull();
    expect(quoteRefusal({ ...quote, minAmountOut: "4937999" }, BSC_USDT, 1, shown)).toBe("moved");
  });

  it("judges ETH by the shown minimum scaled to the amount, as wei and USDC units differ", () => {
    // 0.01 ETH at $3000: shown min 29.40; a live 28.50 is 3% worse, above the floor.
    const shown = { amount: 10n ** 16n, estimate: { minAmountOut: "29400000" } };
    const quote = { ...quoteFor({ amount: (10n ** 16n).toString() } as WithdrawQuoteRequest), minAmountOut: "29400000" };
    expect(quoteRefusal(quote, ETH, 3000, shown)).toBeNull();
    expect(quoteRefusal({ ...quote, minAmountOut: "28500000" }, ETH, 3000, shown)).toBe("moved");
  });
});

describe("sponsored tokens", () => {
  it("convert the whole on-chain balance, not the one read earlier", async () => {
    const usdt0 = OWN_WALLET_TOKENS.op.find((t) => t.symbol === "USDT0")!;
    const gasCost = vi.fn(async () => 50_000n);
    const signer = async () => ({ ...(await setup().deps.signer()), readBalance: async () => 25_000_000n, gasCost });
    const quote = vi.fn(async (request: WithdrawQuoteRequest) => ({ ...quoteFor(request), minAmountOut: "24750000" }));
    const { deps } = setup({ signer, quote });
    await runConversion({ network: "op", token: usdt0, amount: 20_000_000n }, deps);
    expect(vi.mocked(deps.quote).mock.calls[0][0].amount).toBe("25000000");
    // Their gas is sponsored: nothing to price or hold back.
    expect(gasCost).not.toHaveBeenCalled();
  });
});

describe("oneAtATime", () => {
  it("starts a send only after the one before it settles, failed or not", async () => {
    const order: string[] = [];
    let finishFirst!: () => void;
    const first = oneAtATime(
      () =>
        new Promise<void>((resolve, reject) => {
          order.push("first:start");
          finishFirst = () => {
            order.push("first:end");
            reject(new Error("first failed"));
          };
        }),
    );
    const second = oneAtATime(async () => {
      order.push("second:start");
      return 2;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(["first:start"]);
    finishFirst();
    await expect(first).rejects.toThrow("first failed");
    await expect(second).resolves.toBe(2);
    expect(order).toEqual(["first:start", "first:end", "second:start"]);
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
