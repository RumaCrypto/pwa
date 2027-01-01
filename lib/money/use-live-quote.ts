"use client";

import { useEffect, useRef, useState } from "react";
import type { Money } from "./money";
import { isPriceRejection, PriceUnavailable } from "./live-quote";
import { clearP2pRateCache } from "./p2p-prices";
import { PRICE_REFRESH_MS } from "./rates";

interface LiveQuoteInput<Q> {
  quote: Q | null;
  setQuote: (quote: Q) => void;
  /** The same order at p2p.me's current price. */
  requote: (quote: Q) => Promise<Q>;
  worsens: (next: Q, shown: Q) => boolean;
  /** Stops refreshing, e.g. while the order is being placed. */
  paused: boolean;
}

/** Reads the price past the cache; throws PriceUnavailable when it can't. */
export async function freshQuote<Q>(requote: (quote: Q) => Promise<Q>, shown: Q): Promise<Q> {
  clearP2pRateCache();
  return requote(shown).catch((error) => {
    throw new PriceUnavailable(error);
  });
}

/**
 * Keeps a review screen's quote at p2p.me's current price. `confirm` rereads
 * it on tap: it returns the quote to place, or null after putting a worse one
 * on screen, so no order goes out for less than what the user saw.
 */
export function useLiveQuote<Q extends { rate: number; fee: Money }>(input: LiveQuoteInput<Q>) {
  const [moved, setMoved] = useState(false);
  const latest = useRef(input);
  useEffect(() => {
    latest.current = input;
  });

  const active = input.quote !== null && !input.paused;
  useEffect(() => {
    if (!active) return;
    let live = true;
    const timer = setInterval(async () => {
      const { quote, requote, setQuote } = latest.current;
      if (!quote) return;
      // A failed read keeps the price shown; `confirm` reads it again.
      const next = await requote(quote).catch(() => null);
      if (live && next && (next.rate !== quote.rate || next.fee.amount !== quote.fee.amount)) setQuote(next);
    }, PRICE_REFRESH_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [active]);

  async function confirm(shown: Q): Promise<Q | null> {
    setMoved(false);
    const next = await freshQuote(input.requote, shown);
    if (!input.worsens(next, shown)) return next;
    input.setQuote(next);
    setMoved(true);
    return null;
  }

  /** After a failed order: true, with the new price on screen, when p2p.me refused it over the price. */
  async function refusedOverPrice(error: unknown, shown: Q): Promise<boolean> {
    if (!isPriceRejection(error)) return false;
    const next = await freshQuote(input.requote, shown).catch(() => null);
    if (!next) return false;
    input.setQuote(next);
    setMoved(true);
    return true;
  }

  return { moved, confirm, refusedOverPrice };
}
