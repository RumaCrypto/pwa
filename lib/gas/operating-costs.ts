import type { CurrencyCode } from "@/lib/money/currencies";
import { add, convert, fromNumber, type Money } from "@/lib/money/money";
import { USDC_DECIMALS } from "@/lib/usdc";
import type { GasCharge } from "./pimlico/sender";

/**
 * An order's network cost, shown only on its done screen (never before the
 * user confirms): a free (sponsored) gas charge, a paid one, or "included" when
 * an earlier gas charge (or the user's own ETH) covered it.
 */
export type NetworkCost = { kind: "free" } | { kind: "paid"; usdc: bigint } | { kind: "included" };

/**
 * How the done screen shows costs: bank, send and pay in the local currency at
 * the order's own rate (1 USDC = `rate` local); the advanced wallet flows in USDC.
 */
export type CostDisplay = { kind: "local"; currency: CurrencyCode; rate: number } | { kind: "usdc" };

const INCLUDED: NetworkCost = { kind: "included" };

/** Payments win over a free gas charge, which wins over "included"; payments add up. */
export function mergeNetworkCost(a: NetworkCost | undefined, b: NetworkCost | undefined): NetworkCost {
  const x = a ?? INCLUDED;
  const y = b ?? INCLUDED;
  if (x.kind === "paid" && y.kind === "paid") return { kind: "paid", usdc: x.usdc + y.usdc };
  if (x.kind === "paid") return x;
  if (y.kind === "paid") return y;
  if (x.kind === "free" || y.kind === "free") return { kind: "free" };
  return INCLUDED;
}

/** An own-wallet charge in USDC's 6 decimals, rounded up: BNB Smart Chain's USDT has 18. */
export function chargeInUsdcUnits(charge: GasCharge, decimals: number): GasCharge {
  if (charge.kind !== "paid" || decimals <= USDC_DECIMALS) return charge;
  const unit = 10n ** BigInt(decimals - USDC_DECIMALS);
  return { kind: "paid", usdc: (charge.usdc + unit - 1n) / unit };
}

/** The network cost of an order from the gas charges of its transactions. */
export function networkCostFrom(charges: GasCharge[]): NetworkCost {
  return charges.reduce<NetworkCost>((cost, charge) => mergeNetworkCost(cost, charge), INCLUDED);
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

/**
 * A paid gas charge in the display's currency, converted before rounding (a
 * USDC gas charge is often a fraction of a cent). Below the currency's
 * smallest unit it is that unit, flagged, so the screen can say "< 0.01".
 */
function paidNetworkCost(cost: NetworkCost, display: CostDisplay): { money: Money; belowMinimum: boolean } | null {
  if (cost.kind !== "paid") return null;
  const usdc = Number(cost.usdc) / 10 ** USDC_DECIMALS;
  const currency = displayCurrency(display);
  const money = fromNumber(display.kind === "local" ? usdc * display.rate : usdc, currency);
  if (money.amount === 0n && cost.usdc > 0n) return { money: { amount: 1n, currency }, belowMinimum: true };
  return { money, belowMinimum: false };
}

/** What a paid gas charge cost, in the display's currency; null when nothing was charged. */
export function networkCostMoney(cost: NetworkCost, display: CostDisplay): Money | null {
  return paidNetworkCost(cost, display)?.money ?? null;
}

export interface OperatingCostsSummary {
  fee: Money | null;
  network: Money | null;
  /** The network cost is below the smallest unit: `network` is that unit, to show as "< 0.01". */
  networkBelowMinimum: boolean;
  total: Money;
  /** Same for the total, which only happens when there is no fee. */
  totalBelowMinimum: boolean;
}

/** The service fee and network cost the done screen lists, and their total, all in one currency. */
export function operatingCostsSummary(serviceFee: Money | null, network: NetworkCost, display: CostDisplay): OperatingCostsSummary {
  const fee = serviceFee ? inDisplay(serviceFee, display) : null;
  const paid = paidNetworkCost(network, display);
  const zero = fromNumber(0, displayCurrency(display));
  const belowMinimum = paid?.belowMinimum ?? false;
  // A sub-unit network cost adds nothing a total with a fee could show; alone, it is the total.
  const networkInTotal = paid && !(belowMinimum && fee) ? paid.money : zero;
  return {
    fee,
    network: paid?.money ?? null,
    networkBelowMinimum: belowMinimum,
    total: add(add(zero, fee ?? zero), networkInTotal),
    totalBelowMinimum: belowMinimum && !fee,
  };
}

/** The serialized network cost to store on an order after an action; undefined when the caller did not track gas charges. */
export function networkCostField(charges: (() => GasCharge[]) | undefined): string | undefined {
  return charges ? serializeNetworkCost(networkCostFrom(charges())) : undefined;
}

/** Adds a later action's gas charges (e.g. marking a purchase paid) to the cost the order already stored. */
export function mergeNetworkCostField(stored: string | undefined, charges: (() => GasCharge[]) | undefined): string {
  return serializeNetworkCost(mergeNetworkCost(parseNetworkCost(stored), charges ? networkCostFrom(charges()) : undefined));
}
