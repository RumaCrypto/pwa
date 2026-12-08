import { describe, expect, it } from "vitest";
import type { OwnWalletConversion } from "./conversions";
import { historyConversions } from "./history";

const NOW = new Date("2026-12-02T10:10:00Z");
const make = (o: Partial<OwnWalletConversion>): OwnWalletConversion => ({
  depositAddress: "0xaaa",
  network: "arb",
  symbol: "USDT0",
  amountFormatted: "10",
  amountOutFormatted: "9.9",
  createdAt: new Date("2026-12-02T10:00:00Z"),
  deadline: new Date("2026-12-02T10:30:00Z"),
  phase: "signing",
  ...o,
});

describe("historyConversions", () => {
  it("hides failed records where nothing was sent", () => {
    const r = historyConversions([make({ phase: "transfer_failed" })], NOW);
    expect(r).toEqual({ inProgress: [], completed: [] });
  });

  it("keeps the retry that succeeded after a first failed attempt", () => {
    const retry = make({ depositAddress: "0xbbb", phase: "completed", transferTxHash: "0x1" });
    const r = historyConversions([retry, make({ phase: "transfer_failed" })], NOW);
    expect(r.completed).toEqual([retry]);
  });

  it("shows open conversions as in progress and settled ones with a hash as completed", () => {
    const open = make({ depositAddress: "0x1", phase: "processing", transferTxHash: "0xa" });
    const refunded = make({ depositAddress: "0x2", phase: "refunded", transferTxHash: "0xb" });
    const r = historyConversions([open, refunded], NOW);
    expect(r.inProgress).toEqual([open]);
    expect(r.completed).toEqual([refunded]);
  });

  it("keeps a signing record within its deadline and hides it once abandoned", () => {
    const signing = make({});
    expect(historyConversions([signing], NOW).inProgress).toEqual([signing]);
    expect(historyConversions([signing], new Date("2026-12-02T11:00:00Z")).inProgress).toEqual([]);
  });

  it("keeps a signing record with a hash past its deadline", () => {
    const c = make({ transferTxHash: "0xa" });
    expect(historyConversions([c], new Date("2026-12-02T11:00:00Z")).inProgress).toEqual([c]);
  });
});
