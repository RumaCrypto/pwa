import { describe, expect, it } from "vitest";
import { shouldRefetchActivity } from "./refresh";

describe("shouldRefetchActivity", () => {
  it("skips the list when nothing moved and it agrees", () => {
    expect(shouldRefetchActivity({ previous: 5n, current: 5n, listBalance: 5n })).toBe(false);
  });

  it("refetches when the balance moved", () => {
    expect(shouldRefetchActivity({ previous: 5n, current: 7n, listBalance: 5n })).toBe(true);
  });

  it("refetches while the list still trails the balance", () => {
    expect(shouldRefetchActivity({ previous: 7n, current: 7n, listBalance: 5n })).toBe(true);
  });

  it("does nothing without a balance read", () => {
    expect(shouldRefetchActivity({ previous: 5n, current: null, listBalance: 1n })).toBe(false);
  });

  it("does not loop on a list with no balance to compare", () => {
    expect(shouldRefetchActivity({ previous: 5n, current: 5n, listBalance: undefined })).toBe(false);
  });
});
