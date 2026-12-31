import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeadlineError, within } from "./deadline";

describe("within", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("passes the outcome through and clears its timer", async () => {
    expect(await within(100, Promise.resolve(7))).toBe(7);
    await expect(within(100, Promise.reject(new Error("down")))).rejects.toThrow("down");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up at the deadline, and a later failure goes unnoticed", async () => {
    const work = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("late")), 200));
    const outcome = expect(within(100, work)).rejects.toBeInstanceOf(DeadlineError);
    await vi.advanceTimersByTimeAsync(100);
    await outcome;
    // Vitest fails the run on an unhandled rejection.
    await vi.advanceTimersByTimeAsync(200);
    expect(vi.getTimerCount()).toBe(0);
  });
});
