import { describe, expect, it, vi } from "vitest";
import { NotEnoughUsdcForGas } from "@/lib/gas/pimlico/sender";
import { executeConversion, type ConversionDeps } from "./execute";
import { activeConversionFor, getConversion, saveConversion } from "./conversions";
import { OWN_WALLET_TOKENS } from "./config";
import { WithdrawError } from "../withdraw-errors";
import type { WithdrawQuote, WithdrawQuoteRequest } from "../quote";

function memoryStorage() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

const NOW = new Date("2026-12-02T12:00:00Z");
const DEPOSIT = "0x9f3a00000000000000000000000000000000c21e";
const HASH = `0x${"ab".repeat(32)}` as const;
const TOKEN = OWN_WALLET_TOKENS.arb.find((t) => t.symbol === "USDT0")!;
const BALANCE = { network: "arb" as const, token: TOKEN, amount: 20_000_000n };
const REQUEST = { amount: "10000000" } as WithdrawQuoteRequest;
const QUOTE: WithdrawQuote = {
  depositAddress: DEPOSIT,
  amountIn: "10000000",
  amountInFormatted: "10.0",
  amountOut: "9900000",
  amountOutFormatted: "9.9",
  minAmountOut: "9800000",
  timeEstimate: 60,
  deadline: "2026-12-02T12:30:00.000Z",
};

function setup(overrides: Partial<ConversionDeps> = {}) {
  const deps: ConversionDeps = {
    storage: memoryStorage(),
    now: () => NOW,
    readBalance: vi.fn(async () => 20_000_000n),
    transfer: vi.fn(async () => HASH),
    waitForReceipt: vi.fn(async () => ({ status: "success" as const })),
    submitTx: vi.fn(async () => {}),
    ...overrides,
  };
  return deps;
}
const input = (overrides = {}) => ({ balance: BALANCE, quote: QUOTE, request: REQUEST, ...overrides });

describe("executeConversion", () => {
  it("saves in signing before the wallet signs, then moves to awaiting_deposit", async () => {
    const deps = setup();
    deps.transfer = vi.fn(async () => {
      expect(getConversion(deps.storage, DEPOSIT)?.phase).toBe("signing");
      return HASH;
    });
    const result = await executeConversion(input(), deps);
    expect(result).toMatchObject({ phase: "awaiting_deposit", transferTxHash: HASH, symbol: "USDT0", network: "arb", amountFormatted: "10.0", amountOutFormatted: "9.9", timeEstimateSec: 60 });
    expect(deps.transfer).toHaveBeenCalledWith(DEPOSIT, 10_000_000n, expect.any(Function));
    expect(deps.submitTx).toHaveBeenCalledWith(HASH, DEPOSIT);
  });

  it("saves sentAt and reports sent once when the wallet says submitted, then the transfer resolves", async () => {
    const onProgress = vi.fn();
    const deps = setup({ onProgress });
    deps.transfer = vi.fn(async (_to, _amount, onStage) => {
      onStage?.("pricing");
      onStage?.("sending");
      onStage?.("submitted");
      return HASH;
    });
    await executeConversion(input(), deps);
    expect(onProgress.mock.calls.map(([p]) => p.step)).toEqual(["pricing", "sending", "sent"]);
    expect(onProgress.mock.calls[2][0].conversion).toMatchObject({ depositAddress: DEPOSIT, sentAt: NOW });
    expect(getConversion(deps.storage, DEPOSIT)?.sentAt).toEqual(NOW);
  });

  it("reports sent when a plain transfer resolves without stages", async () => {
    const onProgress = vi.fn();
    await executeConversion(input(), setup({ onProgress }));
    expect(onProgress.mock.calls.map(([p]) => p.step)).toEqual(["sent"]);
  });

  it("never reports sent for a transfer refused before broadcast", async () => {
    const onProgress = vi.fn();
    const deps = setup({ onProgress });
    deps.transfer = vi.fn(async (_to, _amount, onStage) => {
      onStage?.("pricing");
      throw Object.assign(new Error("User rejected the request."), { code: 4001 });
    });
    await expect(executeConversion(input(), deps)).rejects.toBeInstanceOf(WithdrawError);
    expect(onProgress.mock.calls.map(([p]) => p.step)).toEqual(["pricing"]);
    expect(getConversion(deps.storage, DEPOSIT)?.sentAt).toBeUndefined();
  });

  it("still records the tx hash when the progress listener throws", async () => {
    const deps = setup({ onProgress: () => { throw new Error("listener broke"); } });
    deps.transfer = vi.fn(async (_to, _amount, onStage) => {
      onStage?.("submitted");
      return HASH;
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(executeConversion(input(), deps)).resolves.toMatchObject({ phase: "awaiting_deposit", transferTxHash: HASH });
    log.mockRestore();
  });

  it("does not fail the conversion when telling Aurora fails", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = setup({ submitTx: vi.fn(async () => { throw new Error("down"); }) });
    await expect(executeConversion(input(), deps)).resolves.toMatchObject({ phase: "awaiting_deposit" });
    await Promise.resolve();
    err.mockRestore();
  });

  it("refuses when the balance no longer covers the quote, saving nothing", async () => {
    const deps = setup({ readBalance: vi.fn(async () => 9_999_999n) });
    await expect(executeConversion(input(), deps)).rejects.toMatchObject({ code: "balance" });
    expect(getConversion(deps.storage, DEPOSIT)).toBeUndefined();
    expect(deps.transfer).not.toHaveBeenCalled();
  });

  it("refuses a quote that differs from the request", async () => {
    const deps = setup();
    await expect(executeConversion(input({ request: { amount: "9000000" } }), deps)).rejects.toMatchObject({ code: "mismatch" });
    expect(deps.transfer).not.toHaveBeenCalled();
  });

  it("refuses a quote about to expire", async () => {
    const deps = setup({ now: () => new Date("2026-12-02T12:27:00Z") });
    await expect(executeConversion(input(), deps)).rejects.toMatchObject({ code: "expired" });
  });

  it("refuses while another conversion of that token is in progress, without signing", async () => {
    const deps = setup();
    saveConversion(deps.storage, {
      depositAddress: "0xother", network: "arb", symbol: "USDT0", amountFormatted: "5", amountOutFormatted: "4.9",
      createdAt: NOW, deadline: new Date("2026-12-02T12:30:00Z"), phase: "processing",
    });
    expect(activeConversionFor(deps.storage, "arb", "USDT0", NOW)).toBeDefined();
    await expect(executeConversion(input(), deps)).rejects.toMatchObject({ code: "busy" });
    expect(deps.transfer).not.toHaveBeenCalled();
    expect(getConversion(deps.storage, DEPOSIT)).toBeUndefined();
  });

  it("lets only one of two concurrent calls sign", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const deps = setup({ readBalance: vi.fn(async () => { await gate; return 20_000_000n; }) });
    const first = executeConversion(input(), deps);
    const second = executeConversion(input(), deps);
    release();
    const results = await Promise.allSettled([first, second]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(deps.transfer).toHaveBeenCalledTimes(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: { code: "busy" } });
  });

  it("marks transfer_failed when the user rejects the signature", async () => {
    const deps = setup({ transfer: vi.fn(async () => { throw Object.assign(new Error("no"), { name: "UserRejectedRequestError" }); }) });
    await expect(executeConversion(input(), deps)).rejects.toMatchObject({ code: "rejected" });
    expect(getConversion(deps.storage, DEPOSIT)?.phase).toBe("transfer_failed");
  });

  it("reports missing gas and keeps an unknown failure as unconfirmed", async () => {
    const noGas = setup({ transfer: vi.fn(async () => { throw Object.assign(new Error("x"), { name: "InsufficientFundsError" }); }) });
    await expect(executeConversion(input(), noGas)).rejects.toMatchObject({ code: "gas" });
    expect(getConversion(noGas.storage, DEPOSIT)?.phase).toBe("transfer_failed");

    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const unknown = setup({ transfer: vi.fn(async () => { throw new Error("timeout"); }) });
    await expect(executeConversion(input(), unknown)).rejects.toMatchObject({ code: "unconfirmed" });
    expect(getConversion(unknown.storage, DEPOSIT)?.phase).toBe("signing");
    err.mockRestore();
  });

  it("leaves a gas shortfall to runConversion to log, which retries it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const short = new Error("wrapped", { cause: new NotEnoughUsdcForGas(833n) });
    const deps = setup({ transfer: vi.fn(async () => { throw short; }) });
    await expect(executeConversion(input(), deps)).rejects.toMatchObject({ code: "reverted", cause: short });
    expect(getConversion(deps.storage, DEPOSIT)?.phase).toBe("transfer_failed");
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("marks a reverted transfer as failed with its hash", async () => {
    const deps = setup({ waitForReceipt: vi.fn(async () => ({ status: "reverted" as const })) });
    const err = await executeConversion(input(), deps).catch((e) => e);
    expect(err).toBeInstanceOf(WithdrawError);
    expect(err).toMatchObject({ code: "reverted", txHash: HASH });
    expect(getConversion(deps.storage, DEPOSIT)?.phase).toBe("transfer_failed");
  });

  it("is unconfirmed when no receipt arrives", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = setup({ waitForReceipt: vi.fn(async () => { throw new Error("rpc"); }) });
    await expect(executeConversion(input(), deps)).rejects.toMatchObject({ code: "unconfirmed" });
    expect(getConversion(deps.storage, DEPOSIT)?.transferTxHash).toBe(HASH);
    err.mockRestore();
  });

  it("keeps and logs the original error of every failure it maps", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const cases: [string, Error, Partial<ConversionDeps>][] = [
      ["reverted", Object.assign(new Error("wrong chain"), { name: "ChainMismatchError" }), {}],
      ["rejected", Object.assign(new Error("no"), { name: "UserRejectedRequestError" }), {}],
      ["gas", Object.assign(new Error("x"), { name: "InsufficientFundsError" }), {}],
      ["unconfirmed", new Error("timeout"), {}],
    ];
    for (const [code, cause] of cases) {
      log.mockClear();
      const deps = setup({ transfer: vi.fn(async () => { throw cause; }) });
      const err = await executeConversion(input(), deps).catch((e) => e);
      expect(err).toMatchObject({ code, cause });
      expect(log).toHaveBeenCalledTimes(1);
      expect(log.mock.calls[0]).toContain(cause);
    }

    log.mockClear();
    const noReceipt = new Error("rpc");
    const deps = setup({ waitForReceipt: vi.fn(async () => { throw noReceipt; }) });
    await expect(executeConversion(input(), deps)).rejects.toMatchObject({ code: "unconfirmed", cause: noReceipt });
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});
