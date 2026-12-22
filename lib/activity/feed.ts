import type { ActivityEntry } from "./activity";
import { compareNewestFirst, type BalanceMove } from "./running-balance";
import { foldNetworkCosts, isNetworkCostRecipient } from "./network-cost";

/** A transfer as the feed needs it; `entry` is what the screen shows. */
export interface FeedMove extends BalanceMove {
  entry: ActivityEntry;
}

export interface Page {
  moves: FeedMove[];
  /** Absent when this direction has nothing older. */
  next?: string;
}

/** Loads one page of one direction (sent or received), newest first. */
export type PageLoader = (cursor: string | undefined) => Promise<Page>;

interface Stream {
  load: PageLoader;
  moves: FeedMove[];
  cursor?: string;
  started: boolean;
  done: boolean;
}

const isNetworkCost = (m: FeedMove) => m.entry.kind === "sent" && isNetworkCostRecipient(m.entry.counterparty);

/**
 * Merges sent and received transfers newest first, loading pages only as
 * needed, and gives each one the balance after it, walking back from
 * `balance` (read at the same block as the first pages).
 */
export class ActivityFeed {
  private streams: Stream[];
  private running: bigint | null;

  constructor(loaders: PageLoader[], balance: bigint) {
    this.streams = loaders.map((load) => ({ load, moves: [], started: false, done: false }));
    this.running = balance;
  }

  hasMore(): boolean {
    return this.streams.some((s) => !s.done || s.moves.length > 0);
  }

  /** The next `count` rows (fewer at the end), gas folded into its move. */
  async next(count: number): Promise<ActivityEntry[]> {
    const taken: FeedMove[] = [];
    let visible = 0;
    while (visible < count) {
      const move = await this.take();
      if (!move) break;
      taken.push(move);
      if (!isNetworkCost(move)) visible++;
    }
    // Keep the rest of the last transaction together, so its gas folds in.
    const lastHash = taken.at(-1)?.entry.hash;
    while (lastHash) {
      const peek = await this.peek();
      if (!peek || peek.entry.hash !== lastHash) break;
      taken.push((await this.take())!);
    }

    const entries = taken.map((m) => {
      const balanceAfter = this.running !== null && this.running >= 0n ? this.running : undefined;
      this.running = balanceAfter === undefined ? null : this.running! - m.units;
      return { ...m.entry, balanceAfter };
    });
    return foldNetworkCosts(entries);
  }

  /** The newest move not yet shown, loading pages until it is certain. */
  private async peek(): Promise<FeedMove | null> {
    for (;;) {
      // A stream with older pages must show a move older than the candidate,
      // or a newer one may still be on its next page.
      const pending = this.streams.filter((s) => !s.done || s.moves.length > 0);
      const candidates = pending.filter((s) => s.moves.length > 0);
      const best = candidates.map((s) => s.moves[0]).sort(compareNewestFirst)[0];
      const blocking = pending.find((s) => !s.done && (s.moves.length === 0 || !best || compareNewestFirst(s.moves.at(-1)!, best) <= 0));
      if (!blocking) return best ?? null;
      await this.loadPage(blocking);
    }
  }

  private async take(): Promise<FeedMove | null> {
    const best = await this.peek();
    if (!best) return null;
    const stream = this.streams.find((s) => s.moves[0] === best)!;
    stream.moves.shift();
    return best;
  }

  private async loadPage(stream: Stream) {
    const page = await stream.load(stream.started ? stream.cursor : undefined);
    stream.started = true;
    stream.moves.push(...page.moves);
    stream.cursor = page.next;
    stream.done = !page.next;
  }
}
