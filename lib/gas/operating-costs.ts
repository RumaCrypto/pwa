import type { CurrencyCode } from "@/lib/money/currencies";
import { add, convert, fromNumber, type Money } from "@/lib/money/money";
import { USDC_DECIMALS } from "@/lib/usdc";
import type { TopUpCharge } from "./client";

/**
 * An order's network cost, shown only on its done screen (never before the
 * user confirms): the free top-up, a paid one, or "included" when an earlier
 * top-up (or the user's own ETH) covered it.
 */
export type NetworkCost = { kind: "free" } | { kind: "paid"; usdc: bigint } | { kind: "included" };

/**
 * How the done screen shows costs: bank, send and pay in the local currency at
 * the order's own rate (1 USDC = `rate` local); the advanced wallet flows in USDC.
 */
export type CostDisplay = { kind: "local"; currency: CurrencyCode; rate: number } | { kind: "usdc" };

const INCLUDED: NetworkCost = { kind: "included" };

/** Payments win over a free top-up, which wins over "included"; payments add up. */
export function mergeNetworkCost(a: NetworkCost | undefined, b: NetworkCost | undefined): NetworkCost {
  const x = a ?? INCLUDED;
  const y = b ?? INCLUDED;
  if (x.kind === "paid" && y.kind === "paid") return { kind: "paid", usdc: x.usdc + y.usdc };
  if (x.kind === "paid") return x;
  if (y.kind === "paid") return y;
  if (x.kind === "free" || y.kind === "free") return { kind: "free" };
  return INCLUDED;
}

/** The network cost of an order from the top-ups its transactions triggered; a spent credit was paid earlier. */
export function networkCostFrom(charges: TopUpCharge[]): NetworkCost {
  return charges.reduce<NetworkCost>(
    (cost, charge) => mergeNetworkCost(cost, charge.kind === "credit" ? INCLUDED : charge),
    INCLUDED,
  );
}

/** For localStorage: "free", "included" or "paid:<6-decimal USDC>". */
export function serializeNetworkCost(cost: NetworkCost): string {
  return cost.kind === "paid" ? `paid:${cost.usdc}` : cost.kind;
}

export function parseNetworkCost(raw: unknown): NetworkCost {
  if (raw === "free") return { kind: "free" };
  if (typeof raw === "string" && /^paid:\d+$/.test(raw)) return { kind: "paid", usdc: BigInt(raw.slice(5)) };
  return INCLUDED;
}

const displayCurrency = (display: CostDisplay): CurrencyCode => (display.kind === "local" ? display.currency : "USD");

/** USDC-denominated money (the app keeps USDC as "USD") in the display's currency. */
function inDisplay(money: Money, display: CostDisplay): Money {
  const target = displayCurrency(display);
  if (money.currency === target) return money;
  if (display.kind === "local" && money.currency === "USD") return convert(money, display.rate, target);
  throw new Error(`Cannot show ${money.currency} as ${target}`);
}

/** What a paid top-up cost, in the display's currency; null when nothing was charged. */
export function networkCostMoney(cost: NetworkCost, display: CostDisplay): Money | null {
  if (cost.kind !== "paid") return null;
  return inDisplay(fromNumber(Number(cost.usdc) / 10 ** USDC_DECIMALS, "USD"), display);
}

export interface OperatingCostsSummary {
  fee: Money | null;
  network: Money | null;
  total: Money;
}

/** The service fee and network cost the done screen lists, and their total, all in one currency. */
export function operatingCostsSummary(serviceFee: Money | null, network: NetworkCost, display: CostDisplay): OperatingCostsSummary {
  const fee = serviceFee ? inDisplay(serviceFee, display) : null;
  const networkMoney = networkCostMoney(network, display);
  const zero = fromNumber(0, displayCurrency(display));
  return { fee, network: networkMoney, total: add(add(zero, fee ?? zero), networkMoney ?? zero) };
}

/** The serialized network cost to store on an order after an action; undefined when the caller did not track top-ups. */
export function networkCostField(charges: (() => TopUpCharge[]) | undefined): string | undefined {
  return charges ? serializeNetworkCost(networkCostFrom(charges())) : undefined;
}

/** Adds a later action's top-ups (e.g. marking a purchase paid) to the cost the order already stored. */
export function mergeNetworkCostField(stored: string | undefined, charges: (() => TopUpCharge[]) | undefined): string {
  return serializeNetworkCost(mergeNetworkCost(parseNetworkCost(stored), charges ? networkCostFrom(charges()) : undefined));
}
