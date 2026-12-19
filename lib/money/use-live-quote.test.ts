import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildQuote } from "@/lib/send/quote";
import { PriceUnavailable, repriceSell, worsens } from "./live-quote";
import { fromNumber } from "./money";
import { p2pPrices } from "./p2p-prices";
import { freshQuote, useLiveQuote } from "./use-live-quote";
import { readRate } from "./rates";

const ok = (value: unknown) => ({ isErr: () => false, value });

describe("freshQuote", () => {
  it("reads the chain again even within the cache's window", async () => {
    const read = vi
      .spyOn(p2pPrices, "getPriceConfig")
      .mockResolvedValueOnce(ok({ sellPrice: 5_730_000n, buyPrice: 5_880_000n }) as never)
      .mockResolvedValueOnce(ok({ sellPrice: 5_700_000n, buyPrice: 5_880_000n }) as never);
    expect(await readRate("USD", "BRL", "BR")).toBe(5.73);
    expect(await freshQuote(() => readRate("USD", "BRL", "BR"), 5.73)).toBe(5.7);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("reports an unreadable price as such", async () => {
    await expect(freshQuote(() => Promise.reject(new Error("rpc down")), 1)).rejects.toBeInstanceOf(PriceUnavailable);
  });
});

describe("confirm", () => {
  const shown = buildQuote(fromNumber(200, "USD"), 5.4, "BRL");
  const setup = (rate: () => Promise<number>) => {
    const setQuote = vi.fn();
    let live: ReturnType<typeof useLiveQuote<typeof shown>> | undefined;
    const Probe = () => {
      live = useLiveQuote({ quote: shown, setQuote, requote: async (q) => repriceSell(q, await rate()), worsens: worsens.sell, paused: false });
      return null;
    };
    renderToStaticMarkup(createElement(Probe));
    return { live: live!, setQuote };
  };

  it("places at the current price when it is equal or better", async () => {
    expect(await setup(async () => 5.4).live.confirm(shown)).toEqual(shown);
    expect((await setup(async () => 5.5).live.confirm(shown))?.receive).toEqual(fromNumber(1100, "BRL"));
  });

  it("places nothing and shows the new amount when it is worse", async () => {
    const { live, setQuote } = setup(async () => 5.3);
    expect(await live.confirm(shown)).toBeNull();
    expect(setQuote).toHaveBeenCalledWith(expect.objectContaining({ rate: 5.3, receive: fromNumber(1060, "BRL") }));
  });

  it("stops when the price cannot be read", async () => {
    await expect(setup(() => Promise.reject(new Error("rpc"))).live.confirm(shown)).rejects.toBeInstanceOf(PriceUnavailable);
  });

  it("only blames the price for p2p.me's own rejection", async () => {
    const { live, setQuote } = setup(async () => 5.3);
    expect(await live.refusedOverPrice(new Error("User rejected"), shown)).toBe(false);
    expect(setQuote).not.toHaveBeenCalled();
    expect(await live.refusedOverPrice(new Error("Slippage exceeded"), shown)).toBe(true);
    expect(setQuote).toHaveBeenCalledOnce();
  });
});
