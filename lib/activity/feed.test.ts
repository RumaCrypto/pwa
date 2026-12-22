import { describe, expect, it, vi } from "vitest";
import { fromMinor } from "@/lib/money/money";
import { ActivityFeed, type FeedMove, type PageLoader } from "./feed";

const GAS = "0x4337ff05c84b9a80ea0a78dbe7b8e102f66d4c08";
const ROSA = "0x5555555555555555555555555555555555555555";

function move(id: string, block: number, units: number, opts: { logIndex?: number; hash?: string; to?: string } = {}): FeedMove {
  const u = BigInt(units);
  return {
    block: BigInt(block),
    logIndex: opts.logIndex ?? 0,
    units: u,
    entry: {
      id,
      hash: opts.hash ?? id,
      kind: u < 0n ? "sent" : "received",
      counterparty: opts.to ?? ROSA,
      amount: fromMinor(u / 10_000n, "USD"),
      status: "delivered",
      occurredAt: new Date(0),
      units: u,
    },
  };
}

/** Serves `moves` (newest first) `size` at a time, counting calls. */
function pages(moves: FeedMove[], size: number) {
  const load = vi.fn<PageLoader>(async (cursor) => {
    const start = cursor ? Number(cursor) : 0;
    const end = start + size;
    return { moves: moves.slice(start, end), next: end < moves.length ? String(end) : undefined };
  });
  return load;
}

describe("ActivityFeed", () => {
  it("merges both directions newest first, with the balance after each", async () => {
    const sent = pages([move("s2", 40, -1_000_000), move("s1", 10, -2_000_000)], 1);
    const received = pages([move("r2", 30, 5_000_000), move("r1", 20, 1_000_000)], 1);
    const feed = new ActivityFeed([sent, received], 6_000_000n);

    const rows = await feed.next(10);
    expect(rows.map((r) => [r.id, r.balanceAfter])).toEqual([
      ["s2", 6_000_000n],
      ["r2", 7_000_000n],
      ["r1", 2_000_000n],
      ["s1", 1_000_000n],
    ]);
    expect(feed.hasMore()).toBe(false);
  });

  it("returns a page at a time and continues the balance on the next", async () => {
    const received = pages(Array.from({ length: 12 }, (_, i) => move(`r${12 - i}`, 100 - i, 1_000_000)), 5);
    const feed = new ActivityFeed([received, pages([], 5)], 12_000_000n);

    const first = await feed.next(10);
    expect(first).toHaveLength(10);
    expect(first.at(-1)!.balanceAfter).toBe(3_000_000n);
    expect(feed.hasMore()).toBe(true);

    const second = await feed.next(10);
    expect(second.map((r) => r.balanceAfter)).toEqual([2_000_000n, 1_000_000n]);
    expect(feed.hasMore()).toBe(false);
  });

  it("loads only the pages it needs for the first rows", async () => {
    const received = pages(Array.from({ length: 50 }, (_, i) => move(`r${i}`, 1000 - i, 1)), 10);
    const sent = pages(Array.from({ length: 50 }, (_, i) => move(`s${i}`, 500 - i, -1)), 10);
    await new ActivityFeed([sent, received], 100n).next(10);
    expect(received).toHaveBeenCalledTimes(2);
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("does not count gas as a row and keeps it with its send across a page edge", async () => {
    const sent = pages(
      [move("gas", 50, -2_000, { hash: "0xa", to: GAS, logIndex: 9 }), move("send", 50, -150_000, { hash: "0xa", logIndex: 3 }), move("old", 40, -10_000)],
      1,
    );
    const feed = new ActivityFeed([sent, pages([], 1)], 1_000_000n);

    const rows = await feed.next(1);
    expect(rows.map((r) => [r.id, r.networkCost, r.balanceAfter])).toEqual([["send", 2_000n, 1_000_000n]]);
    expect((await feed.next(1)).map((r) => [r.id, r.balanceAfter])).toEqual([["old", 1_152_000n]]);
  });

  it("stops giving balances once the walk goes negative", async () => {
    const feed = new ActivityFeed([pages([move("a", 3, 5), move("b", 2, -1), move("c", 1, 1)], 5), pages([], 5)], 3n);
    expect((await feed.next(5)).map((r) => r.balanceAfter)).toEqual([3n, undefined, undefined]);
  });
});
