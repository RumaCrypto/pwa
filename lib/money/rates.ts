"use client";

import { useEffect, useState } from "react";
import { CURRENCY_CODES, type CurrencyCode } from "./currencies";
import { coingeckoRateProvider, coingeckoSupports } from "./coingecko";
import { exchangeRateProvider } from "./exchangerate";
import { p2pRateProvider, p2pSupports, p2pCountryOverrideRate } from "./p2p-prices";
import { routeByCoverage } from "./compose-rates";

export interface RateProvider {
  getRate(from: CurrencyCode, to: CurrencyCode): Promise<number>;
}

/** Units of each currency per 1 USD. */
const USD_RATES: Record<CurrencyCode, number> = {
  USD: 1,
  BRL: 5.4,
  COP: 3950,
  MXN: 17.2,
  ARS: 1035,
  PEN: 3.75,
  VES: 190,
  BOB: 6.9,
};

export const mockRateProvider: RateProvider = {
  async getRate(from, to) {
    // A real provider is a network call; the delay keeps consumers honest about
    // rendering their loading state.
    await new Promise((resolve) => setTimeout(resolve, 120));
    return USD_RATES[to] / USD_RATES[from];
  },
};

/** How often an open screen rereads p2p.me's price. */
export const PRICE_REFRESH_MS = 10_000;

export type RateState = { rate: number | null; loading: boolean; error: Error | null };

/**
 * p2p.me's own sell price is preferred wherever it quotes, since that is the
 * rate a withdraw actually pays out at. CoinGecko quotes USDC directly for
 * what's left; COP and PEN would fall here too but p2p.me already covers
 * them. Neither needs a key. A failure surfaces through `useRate` and callers
 * keep showing the USD amount, rather than substituting a rate that would be
 * quietly wrong.
 */
export const defaultRateProvider: RateProvider = routeByCoverage(
  p2pRateProvider,
  routeByCoverage(coingeckoRateProvider, exchangeRateProvider, coingeckoSupports),
  p2pSupports
);

/** One read of `useRate`'s rate; see it for `country` and `countryOverride`. */
export async function readRate(
  from: CurrencyCode,
  to: CurrencyCode,
  country?: string,
  provider: RateProvider = defaultRateProvider,
  countryOverride: (country: string) => Promise<number | null> = p2pCountryOverrideRate
): Promise<number> {
  if (country && from === "USD" && to === "USD") {
    const override = await countryOverride(country);
    if (override !== null) return override;
  }
  return provider.getRate(from, to);
}

/**
 * `country`, when given, is checked against p2p.me's country-level overrides
 * before `from`/`to` ever reach `provider` — currency codes alone can't tell
 * an Ecuador payout from a US-dollar balance, both "USD", but p2p.me prices
 * them differently. See `p2pCountryOverrideRate`. `countryOverride` defaults
 * to the sell-side override so every existing caller is unaffected; a caller
 * quoting the buy side (add money) passes `p2pBuyCountryOverrideRate` instead
 * so an Ecuador quote doesn't pick up the withdraw-side rate. With `refreshMs`
 * it rereads in the background, keeping the last rate if a reread fails.
 */
export function useRate(
  from: CurrencyCode,
  to: CurrencyCode,
  country?: string,
  provider: RateProvider = defaultRateProvider,
  countryOverride: (country: string) => Promise<number | null> = p2pCountryOverrideRate,
  refreshMs?: number
): RateState {
  const [state, setState] = useState<RateState>({ rate: null, loading: true, error: null });

  useEffect(() => {
    let active = true;
    setState({ rate: null, loading: true, error: null });

    const load = () =>
      readRate(from, to, country, provider, countryOverride).then(
        (rate) => active && setState((prev) => (prev.rate === rate ? prev : { rate, loading: false, error: null })),
        (error: Error) => active && setState((prev) => (prev.rate !== null ? prev : { rate: null, loading: false, error }))
      );
    load();
    const timer = refreshMs ? setInterval(load, refreshMs) : undefined;

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [from, to, country, provider, countryOverride, refreshMs]);

  return state;
}

export { CURRENCY_CODES };
