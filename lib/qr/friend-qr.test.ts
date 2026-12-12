import { describe, expect, it } from "vitest";
import { fromNumber } from "@/lib/money/money";
import { USDC_ADDRESS_BASE } from "@/lib/usdc";
import { encodeFriendQr, parseFriendQr } from "./friend-qr";

const TO = "0x8F3A00000000000000000000000000000000c21D";
const uri = (query: string) => `ethereum:${USDC_ADDRESS_BASE}@8453/transfer?${query}`;

describe("encodeFriendQr", () => {
  it("encodes USDC on Base with and without an amount", () => {
    expect(encodeFriendQr(TO)).toBe(uri(`address=${TO}`));
    expect(encodeFriendQr(TO.toLowerCase(), fromNumber(20, "USD"))).toBe(uri(`address=${TO}&uint256=20000000`));
  });
});

describe("parseFriendQr", () => {
  it("round-trips", () => {
    expect(parseFriendQr(encodeFriendQr(TO, fromNumber(1.5, "USD")))).toEqual({ ok: true, address: TO, amount: fromNumber(1.5, "USD") });
  });

  it("reads a bare address, any case", () => {
    expect(parseFriendQr(` ${TO.toLowerCase()} `)).toEqual({ ok: true, address: TO, amount: null });
  });

  it("reads the scheme in any case", () => {
    expect(parseFriendQr(`ETHEREUM:${USDC_ADDRESS_BASE.toLowerCase()}@8453/transfer?address=${TO}`)).toMatchObject({ ok: true, address: TO });
  });

  it("reads MetaMask's scientific notation", () => {
    expect(parseFriendQr(uri(`address=${TO}&uint256=2e7`))).toMatchObject({ ok: true, amount: fromNumber(20, "USD") });
  });

  it("treats zero and sub-cent amounts as none", () => {
    expect(parseFriendQr(uri(`address=${TO}&uint256=0`))).toMatchObject({ ok: true, amount: null });
    expect(parseFriendQr(uri(`address=${TO}&uint256=5000`))).toMatchObject({ ok: true, amount: null });
  });

  it.each([
    ["another chain", `ethereum:${USDC_ADDRESS_BASE}@1/transfer?address=${TO}`],
    ["no chain", `ethereum:${USDC_ADDRESS_BASE}/transfer?address=${TO}`],
    ["another token", `ethereum:0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb@8453/transfer?address=${TO}`],
    ["an ETH send", `ethereum:${TO}@8453?value=1e18`],
    ["a bad checksum", TO.slice(0, -1) + "d"],
    ["a bad recipient", uri("address=0x123")],
    ["a fractional amount", uri(`address=${TO}&uint256=1.5`)],
    ["junk", "hello"],
  ])("refuses %s", (_, raw) => {
    expect(parseFriendQr(raw)).toEqual({ ok: false });
  });
});
