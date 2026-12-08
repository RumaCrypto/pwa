import { describe, expect, it } from "vitest";
import { elapsedSince, estimateParts, formatElapsed, trackSteps } from "./track-steps";

const states = (phase: Parameters<typeof trackSteps>[0]["phase"]) => trackSteps({ phase }).map((s) => `${s.key}:${s.state}`);

describe("trackSteps", () => {
  it("confirms on the network while still signing", () => {
    expect(states("signing")).toEqual(["sent:done", "confirming:active", "receiving:todo", "converting:todo", "available:todo"]);
  });

  it("waits for the deposit, then converts", () => {
    expect(states("awaiting_deposit")).toEqual(["sent:done", "confirming:done", "receiving:active", "converting:todo", "available:todo"]);
    expect(states("incomplete")).toEqual(states("awaiting_deposit"));
    expect(states("processing")).toEqual(["sent:done", "confirming:done", "receiving:done", "converting:active", "available:todo"]);
  });
});

describe("elapsedSince", () => {
  const createdAt = new Date("2026-12-07T20:00:00Z");
  const sentAt = new Date("2026-12-07T20:00:10Z");

  it("counts from sentAt, or createdAt for older records", () => {
    expect(elapsedSince({ createdAt, sentAt }, new Date("2026-12-07T20:00:17Z")).ms).toBe(7_000);
    expect(elapsedSince({ createdAt }, new Date("2026-12-07T20:00:17Z")).ms).toBe(17_000);
  });

  it("is slow only past two minutes", () => {
    expect(elapsedSince({ createdAt, sentAt }, new Date(sentAt.getTime() + 120_000)).slow).toBe(false);
    expect(elapsedSince({ createdAt, sentAt }, new Date(sentAt.getTime() + 120_001)).slow).toBe(true);
  });
});

describe("elapsedSince with Aurora's estimate", () => {
  const createdAt = new Date("2026-12-07T20:00:00Z");
  const sentAt = new Date("2026-12-07T20:00:10Z");

  it("is slow past the estimate when it is longer than two minutes", () => {
    const c = { createdAt, sentAt, timeEstimateSec: 300 };
    expect(elapsedSince(c, new Date(sentAt.getTime() + 300_000)).slow).toBe(false);
    expect(elapsedSince(c, new Date(sentAt.getTime() + 300_001)).slow).toBe(true);
  });

  it("never calls it slow before two minutes, however short the estimate", () => {
    expect(elapsedSince({ createdAt, sentAt, timeEstimateSec: 20 }, new Date(sentAt.getTime() + 60_000)).slow).toBe(false);
  });
});

describe("estimateParts", () => {
  it("gives seconds under a minute and whole minutes, rounded up, above it", () => {
    expect(estimateParts(undefined)).toBeNull();
    expect(estimateParts(0)).toBeNull();
    expect(estimateParts(45)).toEqual({ unit: "seconds", value: 45 });
    expect(estimateParts(60)).toEqual({ unit: "minutes", value: 1 });
    expect(estimateParts(95)).toEqual({ unit: "minutes", value: 2 });
  });
});

describe("formatElapsed", () => {
  it("shows minutes and seconds", () => {
    expect(formatElapsed(7_000)).toBe("0:07");
    expect(formatElapsed(125_000)).toBe("2:05");
    expect(formatElapsed(720_000)).toBe("12:00");
    expect(formatElapsed(-500)).toBe("0:00");
  });
});
