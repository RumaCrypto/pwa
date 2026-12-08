/**
 * Whether `address` is one of the Ethereum wallets linked to a Privy user.
 * A user can link several, and the client's `user.wallet` (the recipient) may
 * not be the first, so any match counts. Pure, so it is testable without the SDK.
 */
export function ownsWallet(linkedAccounts: readonly unknown[], address: string): boolean {
  const target = address.toLowerCase();
  return linkedAccounts.some((account) => {
    if (typeof account !== "object" || account === null) return false;
    const a = account as { type?: unknown; chain_type?: unknown; address?: unknown };
    return (
      a.type === "wallet" &&
      a.chain_type === "ethereum" &&
      typeof a.address === "string" &&
      a.address.toLowerCase() === target
    );
  });
}

/**
 * Whether `address` is the user's first Privy embedded wallet (index 0), not an
 * external one they linked nor an additional embedded one. Gas sponsorship is
 * limited to it: free operations are counted per user, so each extra wallet
 * would start over at nonce 0 and get free operations again.
 */
export function ownsEmbeddedWallet(linkedAccounts: readonly unknown[], address: string): boolean {
  const embedded = linkedAccounts.filter((account) => {
    if (typeof account !== "object" || account === null) return false;
    const a = account as { wallet_client_type?: unknown; wallet_index?: unknown };
    return a.wallet_client_type === "privy" && a.wallet_index === 0;
  });
  return ownsWallet(embedded, address);
}
