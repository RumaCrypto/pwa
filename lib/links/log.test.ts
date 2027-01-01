import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { errorKind, logLink, LoggedError, shortId, watch } from "./log";

const ID = "Uiz76cR6EAYKjFxn1L2UM4";
const SECRET = new Error(`redis://user:s3cret@host ${ID}`);

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => void vi.restoreAllMocks());

describe("logLink", () => {
  it("writes one line of JSON with the start of the id", () => {
    logLink("created", { link: shortId(ID), ms: 12 });
    expect(console.log).toHaveBeenCalledExactlyOnceWith('{"tag":"links","event":"created","link":"Uiz76c","ms":12}');
    expect(console.error).not.toHaveBeenCalled();
  });

  it("marks an altered link as an alert", () => {
    logLink("tampered");
    expect(console.error).toHaveBeenCalledExactlyOnceWith('{"tag":"links","event":"tampered","alert":true}');
    expect(console.log).not.toHaveBeenCalled();
  });

  it("never fails, even if the console does", () => {
    for (const method of ["log", "error"] as const) {
      vi.mocked(console[method]).mockImplementation(() => {
        throw new Error("EPIPE");
      });
    }
    expect(() => logLink("created")).not.toThrow();
    expect(() => logLink("tampered")).not.toThrow();
  });
});

describe("watch", () => {
  it("says nothing when it goes well", async () => {
    const log = vi.fn();
    expect(await watch(log, "redis_error", { op: "get" }, async () => 5)).toBe(5);
    expect(log).not.toHaveBeenCalled();
  });

  it("logs a failure once, with what failed and how long it took, but not its message", async () => {
    vi.useFakeTimers();
    try {
      const slow = () => new Promise<never>((_, reject) => setTimeout(() => reject(SECRET), 1_500));
      const nested = watch(logLink, "chain_error", { op: "cancel" }, () => watch(logLink, "redis_error", { op: "get" }, slow));
      const failed = expect(nested).rejects.toBeInstanceOf(LoggedError);
      await vi.advanceTimersByTimeAsync(1_500);
      await failed;
    } finally {
      vi.useRealTimers();
    }
    expect(console.error).toHaveBeenCalledExactlyOnceWith('{"tag":"links","event":"redis_error","op":"get","error":"Error","ms":1500}');
  });
});

describe("errorKind", () => {
  it("keeps only a plain class name", () => {
    expect(errorKind(SECRET)).toBe("Error");
    expect(errorKind(Object.assign(new Error(), { name: "https://rpc.example/key" }))).toBe("unknown");
    expect(errorKind("text")).toBe("unknown");
  });
});
