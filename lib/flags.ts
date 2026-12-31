/**
 * Build-time feature switches. A flag here means the feature is written but the
 * thing behind it does not exist yet, so offering it would be a dead end.
 */
export interface Flags {
  /** No Ruma cash points exist, so cash pickup and payout stay hidden. */
  cashPoints: boolean;
  /** No card issuer is connected, so the card stays a teaser and /card is closed. */
  card: boolean;
  /** Aurora Intents needs an API key from Intents Studio; without one, deposits from other networks would fail at the quote. */
  multichainDeposits: boolean;
  /**
   * Pimlico gas (EIP-7702 user operations through /api/aa/rpc) for transactions
   * the wallet cannot pay for: sponsored for the first few, then paid in USDC.
   * Needs PIMLICO_API_KEY and PIMLICO_SPONSORSHIP_POLICY_ID on the server, and
   * REDIS_URL in production for the free-operation counter.
   */
  gasPimlico: boolean;
  /**
   * Deposits from Ethereum, Arbitrum and Optimism into the user's own wallet, converted
   * to USDC on Base. Their gas goes through Pimlico, so it is off without gasPimlico.
   */
  ownWalletDeposits: boolean;
  /** Links that ask someone for an exact amount. In production they need REDIS_URL. */
  requestLinks: boolean;
  /** Residency countries where paying a QR is hidden, e.g. ["EC"]. */
  payQrBlockedCountries: string[];
}

export const FLAGS: Flags = {
  cashPoints: process.env.NEXT_PUBLIC_FEATURE_CASH_POINTS === "true",
  card: process.env.NEXT_PUBLIC_FEATURE_CARD === "true",
  multichainDeposits: process.env.NEXT_PUBLIC_FEATURE_MULTICHAIN_DEPOSITS === "true",
  gasPimlico: process.env.NEXT_PUBLIC_FEATURE_PIMLICO === "true",
  ownWalletDeposits: process.env.NEXT_PUBLIC_FEATURE_OWN_WALLET_DEPOSITS === "true" && process.env.NEXT_PUBLIC_FEATURE_PIMLICO === "true",
  requestLinks: process.env.NEXT_PUBLIC_FEATURE_REQUEST_LINKS === "true",
  payQrBlockedCountries: parseCountries(process.env.NEXT_PUBLIC_PAY_QR_BLOCKED_COUNTRIES),
};

/** "ec, PE" → ["EC", "PE"]. */
export function parseCountries(raw: string | undefined): string[] {
  return (raw ?? "").split(",").map((c) => c.trim().toUpperCase()).filter(Boolean);
}

/** Whether paying a QR is offered to someone living in `country`. */
export function payQrAvailable(country: string | null | undefined, blocked: string[] = FLAGS.payQrBlockedCountries): boolean {
  return !country || !blocked.includes(country.toUpperCase());
}
