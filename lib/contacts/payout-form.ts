import type { PaymentIdFieldConfig } from "@p2pdotme/sdk/country";
import type { Language } from "@/lib/i18n/languages";
import { localPayoutFieldLabel } from "./contacts";
import { PAYOUT_CONFIG, fieldConfig } from "./payout-config";

/** Keyboard and autofill hints for one payout field. */
export interface FieldInput {
  inputMode: "text" | "tel" | "numeric" | "email";
  autoComplete?: string;
  autoCapitalize?: "off" | "words";
  autoCorrect?: "off";
}

const NUMERIC_KEYS = new Set(["account", "account-number", "cci", "clabe", "cedula", "till", "paybill", "paybillAccount", "card"]);
const HANDLE_KEYS = new Set(["upi", "pix", "alias", "revolut"]);

function inferInput(key: string): FieldInput {
  if (key === "phone") return { inputMode: "tel", autoComplete: "tel" };
  if (NUMERIC_KEYS.has(key)) return { inputMode: "numeric" };
  if (HANDLE_KEYS.has(key)) return { inputMode: "text", autoCapitalize: "off", autoCorrect: "off" };
  if (key === "account-name") return { inputMode: "text", autoComplete: "name", autoCapitalize: "words" };
  return { inputMode: "text" };
}

/** The keyboard for a field: inferred from its key, then the country's config on top. */
export function fieldInput(country: string, key: string): FieldInput {
  return { ...inferInput(key), ...fieldConfig(country, key).input };
}

/** Fields of which the user fills only one; `keys` in the SDK's order. */
export interface PayoutGroup {
  id: string;
  keys: readonly string[];
}

/**
 * Either-or groups, when every field is optional (one is enough): each field
 * alone, or with those it `requires`. [] when there's nothing to choose.
 */
export function payoutGroups(fields: readonly PaymentIdFieldConfig[]): PayoutGroup[] {
  if (fields.length === 0 || !fields.every((field) => field.optional)) return [];
  const root = new Map(fields.map((field) => [field.key, field.key]));
  const find = (key: string): string => (root.get(key) === key ? key : find(root.get(key)!));
  for (const field of fields) {
    for (const other of field.requires ?? []) if (root.has(other)) root.set(find(other), find(field.key));
  }
  const groups = new Map<string, string[]>();
  for (const field of fields) groups.set(find(field.key), [...(groups.get(find(field.key)) ?? []), field.key]);
  const result = [...groups.values()].map((keys) => ({ id: keys.join("+"), keys }));
  return result.length < 2 ? [] : result;
}

/** The selector's label: the country's own, else its fields' labels. */
export function groupLabel(country: string, group: PayoutGroup, fields: readonly PaymentIdFieldConfig[], language: Language): string {
  const configured = PAYOUT_CONFIG[country]?.groups?.[group.id]?.[language];
  if (configured) return configured;
  return group.keys
    .map((key) => fields.find((field) => field.key === key))
    .filter((field): field is PaymentIdFieldConfig => field !== undefined)
    .map((field) => localPayoutFieldLabel(country, field, language))
    .join(" + ");
}

/** The group to show first: the first with a saved value, else the first. */
export function initialGroup(groups: readonly PayoutGroup[], values: Record<string, string>): string | null {
  if (groups.length === 0) return null;
  return (groups.find((group) => group.keys.some((key) => values[key]?.trim())) ?? groups[0]).id;
}

/** Removes the spaces a block format adds; text without a format is left as is. */
export function stripFormat(display: string, blocks?: readonly number[]): string {
  return blocks?.length ? display.replace(/\s+/g, "") : display;
}

/** What goes to p2p.me: trimmed, unformatted, and only the chosen group's fields filled. */
export function valuesToSend(
  country: string,
  fields: readonly PaymentIdFieldConfig[],
  values: Record<string, string>,
  groupId: string | null,
): Record<string, string> {
  const chosen = groupId === null ? null : new Set(groupId.split("+"));
  return Object.fromEntries(
    fields.map((field) => {
      if (chosen && !chosen.has(field.key)) return [field.key, ""];
      return [field.key, stripFormat(values[field.key] ?? "", fieldConfig(country, field.key).format).trim()];
    }),
  );
}
