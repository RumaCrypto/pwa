/** An EVM wallet named in the caller's verified Para session token. */
export interface SessionWallet {
  address: string;
  /** Created by Para for this app (the user's own MPC wallet), not an external wallet they connected. */
  embedded: boolean;
}

/**
 * The EVM wallets in a Para session token's `data` claim. `wallets` are the
 * ones Para provisioned through this app; `connectedWallets` repeats those and
 * adds any external wallet connected in the session. Pure, so it is testable.
 */
export function walletsFromClaims(data: unknown): SessionWallet[] {
  const read = (list: unknown) =>
    (Array.isArray(list) ? list : []).flatMap((entry) => {
      const w = entry as { type?: unknown; address?: unknown } | null;
      return w && w.type === "EVM" && typeof w.address === "string" ? [w.address.toLowerCase()] : [];
    });
  const claims = (data ?? {}) as { wallets?: unknown; connectedWallets?: unknown };
  const embedded = new Set(read(claims.wallets));
  const all = new Set([...embedded, ...read(claims.connectedWallets)]);
  return [...all].map((address) => ({ address, embedded: embedded.has(address) }));
}

/**
 * Whether `address` is one of the caller's wallets. A user can have several,
 * and the client's wallet (the recipient) may not be the first, so any match counts.
 */
export function ownsWallet(wallets: readonly SessionWallet[], address: string): boolean {
  const target = address.toLowerCase();
  return wallets.some((w) => w.address.toLowerCase() === target);
}

/**
 * Whether `address` is the caller's Para wallet, not an external one they
 * connected. Gas sponsorship is limited to it: otherwise one account could
 * connect many wallets and multiply its per-wallet sponsorship allowance.
 */
export function ownsEmbeddedWallet(wallets: readonly SessionWallet[], address: string): boolean {
  return ownsWallet(
    wallets.filter((w) => w.embedded),
    address,
  );
}

/** The `ownsWallet(userId, address)` lookups the handlers take, answered from the caller's verified token. */
export function walletChecks(wallets: readonly SessionWallet[]) {
  return {
    ownsWallet: async (_userId: string, address: string) => ownsWallet(wallets, address),
    ownsEmbeddedWallet: async (_userId: string, address: string) => ownsEmbeddedWallet(wallets, address),
  };
}
