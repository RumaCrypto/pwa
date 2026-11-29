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
   * Server-side gas drip: before a transaction the wallet cannot pay for, the
   * app tops it up with a little ETH from a Privy server wallet (issue #33).
   * Needs GAS_DRIP_WALLET_ID on the server.
   */
  gasDrip: boolean;
  /**
   * Pimlico sponsorship (EIP-7702 + verifying paymaster) for transactions the
   * wallet cannot pay for, through /api/aa/rpc. Needs PIMLICO_API_KEY and
   * PIMLICO_SPONSORSHIP_POLICY_ID on the server; falls back to the drip.
   */
  gasPimlico: boolean;
}

export const FLAGS: Flags = {
  cashPoints: process.env.NEXT_PUBLIC_FEATURE_CASH_POINTS === "true",
  card: process.env.NEXT_PUBLIC_FEATURE_CARD === "true",
  multichainDeposits: process.env.NEXT_PUBLIC_FEATURE_MULTICHAIN_DEPOSITS === "true",
  gasDrip: process.env.NEXT_PUBLIC_FEATURE_GAS_DRIP === "true",
  gasPimlico: process.env.NEXT_PUBLIC_FEATURE_PIMLICO === "true",
};
