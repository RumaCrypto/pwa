import { describe, expect, it } from "vitest";
import { compareNewestFirst } from "./running-balance";

const at = (block: number, logIndex = 0) => ({ block: BigInt(block), logIndex });

describe("compareNewestFirst", () => {
  it("puts the later block first, then the later log", () => {
    expect([at(1), at(3), at(3, 5), at(2)].sort(compareNewestFirst)).toEqual([at(3, 5), at(3), at(2), at(1)]);
  });
});
