import { describe, expect, it } from "vitest";
import { balancesAfter, reliableFromOf } from "./running-balance";

const move = (id: string, block: number, logIndex: number, units: number) => ({ id, block: BigInt(block), logIndex, units: BigInt(units) });

describe("balancesAfter", () => {
  it("walks back from the current balance, newest first", () => {
    const moves = [move("a", 10, 0, 5_000_000), move("c", 30, 0, 2_000_000), move("b", 20, 0, -1_000_000)];
    const result = balancesAfter(moves, 6_000_000n);
    expect(result.map((m) => [m.id, m.balanceAfter])).toEqual([
      ["c", 6_000_000n],
      ["b", 4_000_000n],
      ["a", 5_000_000n],
    ]);
  });

  it("orders moves in the same block by log index", () => {
    const result = balancesAfter([move("first", 5, 1, -1_000_000), move("second", 5, 7, -2_000_000)], 1_000_000n);
    expect(result.map((m) => [m.id, m.balanceAfter])).toEqual([
      ["second", 1_000_000n],
      ["first", 3_000_000n],
    ]);
  });

  it("gives no balance to moves older than the reliable limit", () => {
    const result = balancesAfter([move("new", 9, 0, 1), move("edge", 5, 2, 1), move("old", 4, 0, 1)], 10n, { block: 5n, logIndex: 2 });
    expect(result.map((m) => m.balanceAfter)).toEqual([10n, 9n, undefined]);
  });

  it("stops once the walk goes negative, since a transfer is missing", () => {
    const result = balancesAfter([move("a", 3, 0, 5), move("b", 2, 0, -1), move("c", 1, 0, 1)], 3n);
    expect(result.map((m) => m.balanceAfter)).toEqual([3n, undefined, undefined]);
  });
});

describe("reliableFromOf", () => {
  const at = (block: number, logIndex = 0) => ({ block: BigInt(block), logIndex });

  it("is null when no list hit its cap", () => {
    expect(reliableFromOf([{ positions: [at(1)], capped: false }])).toBeNull();
  });

  it("is the newest of the capped lists' oldest positions", () => {
    expect(
      reliableFromOf([
        { positions: [at(9), at(3)], capped: true },
        { positions: [at(8), at(6)], capped: true },
        { positions: [at(1)], capped: false },
      ]),
    ).toEqual(at(6));
  });
});
