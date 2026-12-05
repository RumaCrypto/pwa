import { describe, expect, it } from "vitest";
import { pendingSummary } from "./pending-summary";

const item = (network: string, kind: string) => ({ balance: { network }, status: { kind } });

describe("pendingSummary", () => {
  it("leaves zero or one balance to be listed on its own", () => {
    expect(pendingSummary([])).toBeNull();
    expect(pendingSummary([item("arb", "convertible")])).toBeNull();
  });

  it("collapses several into one row, each network once, counting those ready to convert", () => {
    expect(pendingSummary([item("arb", "convertible"), item("arb", "belowMin"), item("op", "review"), item("eth", "convertible")])).toEqual({
      count: 4,
      networks: ["arb", "op", "eth"],
      ready: 2,
    });
  });
});
