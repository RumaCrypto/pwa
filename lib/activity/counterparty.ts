import type { Contact } from "@/lib/contacts/contacts";
import { findRumaContact } from "@/lib/contacts/contacts";

/** Addresses that are Ruma's own plumbing, not a person. */
export type Service = "localCurrency" | "rumaFee" | "networkCost" | "otherNetwork";

export type Counterparty =
  | { type: "contact"; contact: Contact; address: string }
  | { type: "service"; service: Service }
  | { type: "address"; address: string }
  /** A plain name, as the mock provider gives. */
  | { type: "name"; name: string };

export interface KnownAddresses {
  /** p2p.me's contract: bank purchases, local-currency sends and QR payments. */
  diamond?: string;
  treasury?: string;
  paymaster?: string;
  /** Aurora deposit addresses and transfer hashes of transfers to or from other networks. */
  isOtherNetwork(address: string, hash: string | undefined): boolean;
}

const same = (a: string | undefined, b: string) => Boolean(a) && a!.toLowerCase() === b.toLowerCase();

export function classifyCounterparty(
  counterparty: string,
  hash: string | undefined,
  contacts: Contact[],
  known: KnownAddresses,
): Counterparty {
  if (!counterparty.startsWith("0x")) return { type: "name", name: counterparty };
  if (same(known.diamond, counterparty)) return { type: "service", service: "localCurrency" };
  if (same(known.treasury, counterparty)) return { type: "service", service: "rumaFee" };
  if (same(known.paymaster, counterparty)) return { type: "service", service: "networkCost" };
  if (known.isOtherNetwork(counterparty, hash)) return { type: "service", service: "otherNetwork" };
  const contact = findRumaContact(contacts, counterparty);
  return contact ? { type: "contact", contact, address: counterparty } : { type: "address", address: counterparty };
}

/** Code at an address: none, or an EIP-7702 delegation, is a person's wallet; anything else is a contract. */
export function isPersonWalletCode(code: string | undefined): boolean {
  return !code || code === "0x" || code.toLowerCase().startsWith("0xef0100");
}
