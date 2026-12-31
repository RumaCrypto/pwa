import { describe, expect, it, vi } from "vitest";
import { createBriefMemory } from "./brief-memory";

describe("createBriefMemory", () => {
  it("makes a value once per key until its time is up", () => {
    let now = 0;
    const make = vi.fn(() => ({}));
    const remember = createBriefMemory<object>(5_000, 10, () => now);
    const first = remember("a", make);
    now = 4_999;
    expect(remember("a", make)).toBe(first);
    expect(remember("b", make)).not.toBe(first);
    now = 5_000;
    expect(remember("a", make)).not.toBe(first);
    expect(make).toHaveBeenCalledTimes(3);
  });

  it("forgets the oldest when full", () => {
    const make = vi.fn(() => 1);
    const remember = createBriefMemory<number>(5_000, 2, () => 0);
    for (const key of ["a", "b", "c", "b", "c"]) remember(key, make);
    expect(make).toHaveBeenCalledTimes(3);
    remember("a", make);
    expect(make).toHaveBeenCalledTimes(4);
  });
});
