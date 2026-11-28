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
   * Privy native gas sponsorship (EIP-7702 + paymaster) for every wallet-client
   * transaction. Needs TEE wallets, "Sponsor gas fees" with Base enabled and
   * client-side sponsorship allowed in the Privy dashboard (issue #33).
   */
  gasSponsorship: boolean;
  /**
   * Server-side gas drip: before a transaction the wallet cannot pay for, the
   * app tops it up with a little ETH from a Privy server wallet (issue #33).
   * Needs GAS_DRIP_WALLET_ID on the server. Sponsorship wins if both are on.
   */
  gasDrip: boolean;
}

export const FLAGS: Flags = {
  cashPoints: process.env.NEXT_PUBLIC_FEATURE_CASH_POINTS === "true",
  card: process.env.NEXT_PUBLIC_FEATURE_CARD === "true",
  multichainDeposits: process.env.NEXT_PUBLIC_FEATURE_MULTICHAIN_DEPOSITS === "true",
  gasSponsorship: process.env.NEXT_PUBLIC_FEATURE_GAS_SPONSORSHIP === "true",
  gasDrip: process.env.NEXT_PUBLIC_FEATURE_GAS_DRIP === "true",
};
