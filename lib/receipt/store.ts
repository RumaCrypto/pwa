import type { Address } from "viem";
import { isLinkId } from "../links/fingerprint";
import { isCost, isHash, type SendStorage } from "../links/pending-send";
import { linkName, linkUnits } from "../links/rules";
import type { ReceiptData } from "./receipt";

export const MAX_RECEIPTS = 50;

/** Per wallet, so another account on this phone doesn't see them. */
const keyOf = (wallet: Address) => `ruma:receipts:${wallet.toLowerCase()}`;

const isName = (value: unknown): value is string => typeof value === "string" && linkName(value).ok;
const isSeconds = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) > 0 && !Number.isNaN(new Date((value as number) * 1_000).getTime());

/** Only the receipt's own fields, or null when one can't be trusted. */
function parseReceipt(raw: unknown): ReceiptData | null {
  const { linkId, txHash, units, from, to, paidAt, networkCost } = (raw ?? {}) as Partial<ReceiptData>;
  if (!isLinkId(linkId) || !isHash(txHash) || linkUnits(units) === null || !isName(to) || !isSeconds(paidAt)) return null;
  if (from !== null && !isName(from)) return null;
  return { linkId, txHash, units: units!, from, to, paidAt, ...(isCost(networkCost) && { networkCost }) };
}

/** Newest first. */
function readAll(storage: SendStorage, wallet: Address): ReceiptData[] {
  try {
    const list: unknown = JSON.parse(storage.getItem(keyOf(wallet)) ?? "[]");
    return Array.isArray(list) ? list.map(parseReceipt).filter((receipt) => receipt !== null) : [];
  } catch {
    return [];
  }
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The data, not the image. Never throws: the money already moved. */
export function saveReceipt(storage: SendStorage | null, wallet: Address, data: ReceiptData): void {
  const receipt = parseReceipt(data);
  if (!storage || !receipt) return;
  const others = readAll(storage, wallet).filter(({ txHash }) => !same(txHash, receipt.txHash));
  try {
    storage.setItem(keyOf(wallet), JSON.stringify([receipt, ...others].slice(0, MAX_RECEIPTS)));
  } catch {
    // Blocked or full: the done screen still shares it.
  }
}

export function readReceipt(storage: SendStorage | null, wallet: Address, txHash: string): ReceiptData | null {
  return (storage && readAll(storage, wallet).find((receipt) => same(receipt.txHash, txHash))) ?? null;
}
