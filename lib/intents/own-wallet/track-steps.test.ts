import { describe, expect, it } from "vitest";
import { elapsedSince, formatElapsed, trackSteps } from "./track-steps";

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

describe("formatElapsed", () => {
  it("shows minutes and seconds", () => {
    expect(formatElapsed(7_000)).toBe("0:07");
    expect(formatElapsed(125_000)).toBe("2:05");
    expect(formatElapsed(720_000)).toBe("12:00");
    expect(formatElapsed(-500)).toBe("0:00");
  });
});
