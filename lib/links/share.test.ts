import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createShare } from "./share";

const URL = "https://ruma.example/p/x";
const failing = (error: unknown) => createShare(() => async () => Promise.reject(error));

describe("createShare", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("opens the menu at once, inside the tap", async () => {
    const menu = vi.fn(async (_url: string) => {});
    const outcome = createShare(() => menu)(URL);
    expect(menu).toHaveBeenCalledWith(URL);
    expect(await outcome).toBe("shared");
  });

  it("offers another way when there is no menu", async () => {
    expect(await createShare(() => undefined)(URL)).toBe("blocked");
  });

  it.each([
    ["AbortError", "cancelled"],
    ["InvalidStateError", "busy"],
    ["NotAllowedError", "blocked"],
    ["DataError", "blocked"],
  ])("reads %s as %s", async (name, outcome) => {
    expect(await failing(new DOMException("", name))(URL)).toBe(outcome);
  });

  it("treats anything unknown as blocked", async () => {
    expect(await failing("odd")(URL)).toBe("blocked");
  });

  it("ignores a second tap while the menu opens", async () => {
    const menu = vi.fn(() => new Promise<void>(() => {}));
    const share = createShare(() => menu);
    void share(URL);
    expect(await share(URL)).toBe("busy");
    expect(menu).toHaveBeenCalledTimes(1);
  });

  it("does not stay locked if the browser never answers", async () => {
    const menu = vi.fn(() => new Promise<void>(() => {}));
    const share = createShare(() => menu);
    void share(URL);
    await vi.advanceTimersByTimeAsync(2_000);
    void share(URL);
    expect(menu).toHaveBeenCalledTimes(2);
  });

  it("can open again as soon as the menu closes", async () => {
    const menu = vi.fn(async () => {});
    const share = createShare(() => menu);
    await share(URL);
    await share(URL);
    expect(menu).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});
