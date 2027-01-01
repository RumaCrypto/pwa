import { describe, expect, it } from "vitest";
import { LINK_TTL_MS } from "./keys";
import { clearOpenRequests, markOpenRequests, mayHaveOpenRequests } from "./open-requests";

const MARIO = "0x1111111111111111111111111111111111111111";
const ANA = "0x2222222222222222222222222222222222222222";

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  } as Storage;
}

describe("open requests on this device", () => {
  it("lasts as long as a link, for that wallet only", () => {
    const storage = memory();
    expect(mayHaveOpenRequests(storage, MARIO, 1_000)).toBe(false);
    markOpenRequests(storage, MARIO, 1_000);
    expect(mayHaveOpenRequests(storage, MARIO, 999 + LINK_TTL_MS)).toBe(true);
    expect(mayHaveOpenRequests(storage, MARIO, 1_000 + LINK_TTL_MS)).toBe(false);
    expect(mayHaveOpenRequests(storage, ANA, 1_000)).toBe(false);
  });

  it("can be cleared, and works without storage", () => {
    const storage = memory();
    markOpenRequests(storage, MARIO, 1_000);
    clearOpenRequests(storage, MARIO);
    expect(mayHaveOpenRequests(storage, MARIO, 1_000)).toBe(false);
    expect(() => markOpenRequests(null, MARIO, 1_000)).not.toThrow();
    expect(mayHaveOpenRequests(null, MARIO, 1_000)).toBe(false);
  });
});
