import { describe, expect, it } from "vitest";
import { ownsEmbeddedWallet, ownsWallet } from "./wallets";

const accounts = [
  { type: "email", address: "a@b.c" },
  { type: "wallet", chain_type: "ethereum", address: "0xAAA" },
  { type: "wallet", chain_type: "ethereum", address: "0xBbB" },
  { type: "wallet", chain_type: "solana", address: "SoL111" },
];

describe("ownsWallet", () => {
  it("matches any linked Ethereum wallet, not just the first", () => {
    expect(ownsWallet(accounts, "0xbbb")).toBe(true);
  });
  it("is case-insensitive", () => {
    expect(ownsWallet(accounts, "0xaaa")).toBe(true);
    expect(ownsWallet(accounts, "0XAAA")).toBe(true);
  });
  it("ignores Solana and non-wallet accounts", () => {
    expect(ownsWallet(accounts, "SoL111")).toBe(false);
    expect(ownsWallet(accounts, "a@b.c")).toBe(false);
  });
  it("is false when nothing matches", () => {
    expect(ownsWallet(accounts, "0xccc")).toBe(false);
    expect(ownsWallet([], "0xaaa")).toBe(false);
    expect(ownsWallet([null, "x"], "0xaaa")).toBe(false);
  });
});

describe("ownsEmbeddedWallet", () => {
  const embedded = { type: "wallet", chain_type: "ethereum", wallet_client_type: "privy", wallet_index: 0, address: "0xAbC0000000000000000000000000000000000001" };
  const external = { type: "wallet", chain_type: "ethereum", wallet_client_type: "metamask", address: "0xAbC0000000000000000000000000000000000002" };

  it("matches the user's Privy embedded wallet, regardless of case", () => {
    expect(ownsEmbeddedWallet([embedded, external], "0xabc0000000000000000000000000000000000001")).toBe(true);
  });

  it("does not count an external wallet the user linked", () => {
    expect(ownsEmbeddedWallet([embedded, external], external.address)).toBe(false);
  });

  it("does not count an additional embedded wallet, nor one whose index is unknown", () => {
    const additional = { ...embedded, wallet_index: 1, address: "0xAbC0000000000000000000000000000000000003" };
    const unindexed = { ...embedded, wallet_index: undefined, address: "0xAbC0000000000000000000000000000000000004" };
    expect(ownsEmbeddedWallet([embedded, additional, unindexed], additional.address)).toBe(false);
    expect(ownsEmbeddedWallet([embedded, additional, unindexed], unindexed.address)).toBe(false);
  });
});
