import { describe, expect, it } from "vitest";
import { ownsEmbeddedWallet, ownsWallet, walletChecks, walletsFromClaims } from "./wallets";

const PARA = "0xAbC0000000000000000000000000000000000001";
const EXTERNAL = "0xAbC0000000000000000000000000000000000002";

// The shape of a Para session token's `data` claim.
const claims = {
  userId: "u1",
  wallets: [
    { id: "w1", type: "EVM", address: PARA, publicKey: "0x04" },
    { id: "w2", type: "SOLANA", address: "SoL111", publicKey: "" },
  ],
  connectedWallets: [
    { id: "w1", type: "EVM", address: PARA, publicKey: "0x04" },
    { id: "w3", type: "EVM", address: EXTERNAL, publicKey: "" },
  ],
};

describe("walletsFromClaims", () => {
  it("lists EVM wallets once, marking those Para provisioned for the app", () => {
    expect(walletsFromClaims(claims)).toEqual([
      { address: PARA.toLowerCase(), embedded: true },
      { address: EXTERNAL.toLowerCase(), embedded: false },
    ]);
  });

  it("is empty for a token without wallets or with junk in them", () => {
    expect(walletsFromClaims(undefined)).toEqual([]);
    expect(walletsFromClaims({ wallets: "x", connectedWallets: [null, 1, { type: "EVM" }] })).toEqual([]);
  });
});

describe("ownsWallet", () => {
  const wallets = walletsFromClaims(claims);

  it("matches any of the caller's EVM wallets, regardless of case", () => {
    expect(ownsWallet(wallets, PARA.toUpperCase().replace("0X", "0x"))).toBe(true);
    expect(ownsWallet(wallets, EXTERNAL)).toBe(true);
  });

  it("ignores other chains and unknown addresses", () => {
    expect(ownsWallet(wallets, "SoL111")).toBe(false);
    expect(ownsWallet(wallets, "0xccc")).toBe(false);
    expect(ownsWallet([], PARA)).toBe(false);
  });
});

describe("ownsEmbeddedWallet", () => {
  const wallets = walletsFromClaims(claims);

  it("matches the user's Para wallet", () => {
    expect(ownsEmbeddedWallet(wallets, PARA.toLowerCase())).toBe(true);
  });

  it("does not count an external wallet the user connected", () => {
    expect(ownsEmbeddedWallet(wallets, EXTERNAL)).toBe(false);
  });
});

describe("walletChecks", () => {
  it("answers the handlers' (userId, address) lookups from the token", async () => {
    const checks = walletChecks(walletsFromClaims(claims));
    expect(await checks.ownsWallet("u1", EXTERNAL)).toBe(true);
    expect(await checks.ownsEmbeddedWallet("u1", EXTERNAL)).toBe(false);
  });
});
