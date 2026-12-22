import type { Contact } from "@/lib/contacts/contacts";
import { findRumaContact } from "@/lib/contacts/contacts";
import { isNetworkCostRecipient } from "./network-cost";

/** Addresses that are Ruma's own plumbing, not a person. */
export type Service = "localCurrency" | "rumaFee" | "networkCost" | "otherNetwork";

export type Counterparty =
  | { type: "contact"; contact: Contact; address: string }
  | { type: "service"; service: Service }
  | { type: "address"; address: string }
  /** The user's own wallet. */
  | { type: "self" }
  /** A plain name, as the mock provider gives. */
  | { type: "name"; name: string };

export interface KnownAddresses {
  /** p2p.me's contract: bank purchases, local-currency sends and QR payments. */
  diamond?: string;
  treasury?: string;
  /** The user's own wallet. */
  own?: string;
  /** Aurora deposit addresses and transfer hashes of transfers to or from other networks. */
  isOtherNetwork(address: string, hash: string | undefined): boolean;
}

/**
 * Wallets that deliver deposits from other networks on Base, whichever device
 * started them (the local record only exists on that one).
 */
export const OTHER_NETWORK_SENDERS = ["0x2cff890f0378a11913b6129b2e97417a2c302680"];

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
  if (isNetworkCostRecipient(counterparty)) return { type: "service", service: "networkCost" };
  if (same(known.own, counterparty)) return { type: "self" };
  if (OTHER_NETWORK_SENDERS.some((a) => same(a, counterparty)) || known.isOtherNetwork(counterparty, hash)) return { type: "service", service: "otherNetwork" };
  const contact = findRumaContact(contacts, counterparty);
  return contact ? { type: "contact", contact, address: counterparty } : { type: "address", address: counterparty };
}

/** More sent transactions than a person makes: an exchange, bridge or solver. */
export const SERVICE_TX_COUNT = 5_000;

/**
 * A person's wallet: no code or an EIP-7702 delegation (a contract has other
 * code), and not so busy that it must be a service.
 */
export function isPersonWallet(code: string | undefined, txCount: number): boolean {
  const personCode = !code || code === "0x" || code.toLowerCase().startsWith("0xef0100");
  return personCode && txCount < SERVICE_TX_COUNT;
}
