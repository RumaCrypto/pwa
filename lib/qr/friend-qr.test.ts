import { describe, expect, it } from "vitest";
import { fromNumber } from "@/lib/money/money";
import { USDC_ADDRESS_BASE } from "@/lib/usdc";
import { linkUrl } from "@/lib/links/client";
import { encodeFriendQr, parseFriendQr, parseLinkQr } from "./friend-qr";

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

describe("parseLinkQr", () => {
  const ORIGIN = "https://app.ruma.example";
  const ID = "PAiAdp5ECEXNukSdbWqhue";
  const URL = linkUrl(ORIGIN, ID);

  it.each([
    ["the link", URL],
    ["spaces around", ` ${URL}\n`],
    ["a trailing slash", `${URL}/`],
    ["the domain in capitals", URL.replace(ORIGIN, ORIGIN.toUpperCase())],
    ["what other apps add", `${URL}?utm_source=chat#top`],
  ])("reads %s", (_, raw) => {
    expect(parseLinkQr(raw, ORIGIN)).toBe(ID);
  });

  it("keeps the port", () => {
    expect(parseLinkQr(linkUrl("http://localhost:3000", ID), "http://localhost:3000")).toBe(ID);
    expect(parseLinkQr(linkUrl("http://localhost:3001", ID), "http://localhost:3000")).toBeNull();
  });

  it.each([
    ["a domain that starts alike", `https://app.ruma.example.evil.co/p/${ID}`],
    ["a domain that ends alike", `https://evil-app.ruma.example/p/${ID}`],
    ["ours as the user of another", `https://app.ruma.example@evil.co/p/${ID}`],
    ["ours as a parameter", `https://evil.co/?to=${URL}`],
    ["another scheme", URL.replace("https", "http")],
    ["a blob", `blob:${URL}`],
    ["a script", `javascript:location="${URL}"`],
    ["more path", `${URL}/x`],
    ["another page", `${ORIGIN}/send/${ID}`],
    ["a path before", `${ORIGIN}/x/p/${ID}`],
    ["no id", `${ORIGIN}/p/`],
    ["a short id", URL.slice(0, -1)],
    ["a letter ids don't use", `${URL.slice(0, -1)}0`],
    ["an encoded id", URL.replace("PA", "%50A")],
    ["only the path", `/p/${ID}`],
    ["only the id", ID],
    ["a friend's code", encodeFriendQr(TO)],
    ["an address", TO],
    ["nothing", ""],
  ])("refuses %s", (_, raw) => {
    expect(parseLinkQr(raw, ORIGIN)).toBeNull();
  });

  it("is not a friend's code", () => {
    expect(parseFriendQr(URL)).toEqual({ ok: false });
  });
});
