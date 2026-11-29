import { describe, expect, it } from "vitest";
import { RpcRequestError } from "viem";
import { SIMPLE_7702_IMPLEMENTATION, needsDelegation, rejectedByBundler } from "./sender";

describe("needsDelegation", () => {
  it("asks for a 7702 authorization when the wallet has no code", () => {
    expect(needsDelegation(undefined)).toBe(true);
    expect(needsDelegation("0x")).toBe(true);
  });

  it("re-delegates a wallet pointing at another implementation, such as Privy's Kernel", () => {
    expect(needsDelegation("0xef0100d6cedde84be40893d153be9d467cd6ad37875b28")).toBe(true);
  });

  it("does not ask again once the wallet points at the Simple7702 account", () => {
    expect(needsDelegation(`0xef0100${SIMPLE_7702_IMPLEMENTATION.slice(2).toLowerCase()}`)).toBe(false);
  });
});

describe("rejectedByBundler", () => {
  it("is true when the bundler answered with a JSON-RPC error, so nothing was sent", () => {
    const error = new Error("send failed", { cause: new RpcRequestError({ body: {}, error: { code: -32500, message: "AA21 didn't pay prefund" }, url: "x" }) });
    expect(rejectedByBundler(error)).toBe(true);
  });

  it("is false for a network failure, where the operation may have gone out", () => {
    expect(rejectedByBundler(new Error("fetch failed", { cause: new TypeError("network error") }))).toBe(false);
  });
});
