import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Translate } from "../i18n/i18n-context";
import { translations } from "../i18n/translations";
import { drawReceipt } from "./draw";
import type { ReceiptData } from "./receipt";

const data: ReceiptData = { linkId: "WeAf6ZoWeAf6ZoWeAf6Zo1", txHash: `0x${"ab".repeat(32)}`, units: "20000000", from: "Łukasz", to: "Mario", paidAt: 1_800_000_000 };
const t: Translate = (key) => translations.es[key as keyof typeof translations.es];
const png = new Blob(["png"], { type: "image/png" });
const never = () => new Promise<never>(() => {});

let load: ReturnType<typeof vi.fn<(font: string, text?: string) => Promise<unknown>>>;
let decode: ReturnType<typeof vi.fn<() => Promise<void>>>;
let fonts: string[];
let calls: string[];
let made: Blob | null;

/** A canvas that only notes what it was asked. */
function context() {
  return new Proxy({} as Record<string, unknown>, {
    get: (_, name: string) => (...args: unknown[]) => {
      calls.push(name);
      if (name === "measureText") return { width: String(args[0]).length * 10 };
      if (name === "createRadialGradient") return { addColorStop() {} };
    },
    set: (_, name, value) => {
      if (name === "font") fonts.push(value);
      return true;
    },
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  [fonts, calls, made] = [[], [], png];
  load = vi.fn(async () => []);
  decode = vi.fn(async () => {});
  vi.stubGlobal("Path2D", class {});
  vi.stubGlobal("Image", class { decode = () => decode(); });
  vi.stubGlobal("getComputedStyle", () => ({ fontFamily: "Roboto, sans-serif", getPropertyValue: () => ` "Geist", "Geist Fallback"` }));
  vi.stubGlobal("document", {
    documentElement: {}, body: {},
    fonts: { load, ready: never() },
    createElement: () => ({ getContext: context, toBlob: (done: (blob: Blob | null) => void) => done(made) }),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const draw = async () => {
  const image = drawReceipt(data, { t, language: "es", origin: "https://ruma.example" });
  image.catch(() => {});
  await vi.advanceTimersByTimeAsync(10_000);
  return Promise.race([image, Promise.resolve("still drawing")]);
};

describe("drawReceipt", () => {
  it("loads only the first family, with the letters it needs", async () => {
    expect(await draw()).toBe(png);
    // Next's fallback is local("Arial"), which Android doesn't have: loading it rejects.
    expect(load.mock.calls.map(([font]) => font)).toEqual(['400 40px "Geist"', '600 40px "Geist"', '700 40px "Geist"']);
    for (const [, text] of load.mock.calls) expect(text).toContain("Łukasz");
    expect(new Set(fonts.map((font) => font.replace(/^.*?px /, "")))).toEqual(new Set(['"Geist", Roboto, sans-serif']));
    expect(calls).toContain("drawImage");
  });

  it.each([
    ["rejects", async () => Promise.reject(new DOMException("", "NetworkError"))],
    ["never settles", never],
    ["throws", () => { throw new Error("syntax"); }],
  ])("is still drawn when the font %s", async (_, answer) => {
    load.mockImplementation(answer);
    expect(await draw()).toBe(png);
  });

  it.each([
    ["can't be loaded", async () => Promise.reject(new DOMException("", "EncodingError"))],
    ["never arrives", never],
  ])("is still drawn, without Rumi, when it %s", async (_, answer) => {
    decode.mockImplementation(answer);
    expect(await draw()).toBe(png);
    expect(calls).not.toContain("drawImage");
  });

  it("fails when the browser gives no image", async () => {
    made = null;
    await expect(draw()).rejects.toThrow("No image");
  });
});

it("draws no QR for a send unless asked, and a shorter image", async () => {
  const send = { txHash: data.txHash, units: data.units, from: "Ana", to: "Mario", paidAt: data.paidAt };
  const squares = async (showTx: boolean) => {
    calls = [];
    const image = drawReceipt({ ...send, showTx }, { t, language: "es", origin: "https://ruma.example" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await image).toBe(png);
    return calls.filter((name) => name === "fillRect").length;
  };
  expect(await squares(false)).toBe(1);
  expect(await squares(true)).toBeGreaterThan(300);
});
