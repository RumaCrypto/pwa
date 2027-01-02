import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import en from "./dictionaries/en.json";
import es from "./dictionaries/es.json";
import pt from "./dictionaries/pt.json";

/** Opened from Send as well as from Withdraw, so its texts must fit someone paying another person. */
const FILES = [
  ...readdirSync("app/withdraw/wallet", { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .map((file) => `app/withdraw/wallet/${file}`),
  "components/cashflow/send-usdc-on-base.tsx",
  "lib/intents/errors.ts",
];
const used = new Set(FILES.flatMap((file) => [...readFileSync(file, "utf8").matchAll(/"((?:cashflow|withdrawFlow)\.[\w.]+)"/g)].map(([, key]) => key)));

describe("sending to a wallet", () => {
  it.each([
    ["es", es, /retir|\bsac[ao]/i],
    ["en", en, /withdraw/i],
    ["pt", pt, /retir|\bsa(c|qu)/i],
  ])("never says withdraw in %s", (_language, dictionary, withdraw) => {
    const texts = Object.entries(dictionary as Record<string, string>).filter(([key]) => used.has(key) || key.startsWith("withdrawFlow.review.step."));
    expect(texts.length).toBeGreaterThan(50);
    expect(texts.filter(([, text]) => withdraw.test(text))).toEqual([]);
  });
});
