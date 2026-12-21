import { describe, expect, it } from "vitest";
import { withdrawalSteps } from "./withdrawal-steps";

const states = (w: Parameters<typeof withdrawalSteps>[0]) => withdrawalSteps(w).map((s) => `${s.key}:${s.state}`);

describe("withdrawalSteps", () => {
  it("waits on the transfer while it is unconfirmed", () => {
    expect(states({ phase: "awaiting_transfer" })).toEqual(["sent:active", "converting:todo", "sending:todo", "delivered:todo"]);
  });

  it("converts until Aurora reports the amount", () => {
    const converting = ["sent:done", "converting:active", "sending:todo", "delivered:todo"];
    expect(states({ phase: "awaiting_deposit" })).toEqual(converting);
    expect(states({ phase: "incomplete" })).toEqual(converting);
    expect(states({ phase: "processing" })).toEqual(converting);
  });

  it("is sending to the network once the amount is known", () => {
    expect(states({ phase: "processing", receivedFormatted: "0.1395" })).toEqual(["sent:done", "converting:done", "sending:active", "delivered:todo"]);
  });

  it("ignores an amount reported before processing", () => {
    expect(states({ phase: "awaiting_deposit", receivedFormatted: "0.1395" })[1]).toBe("converting:active");
  });
});
