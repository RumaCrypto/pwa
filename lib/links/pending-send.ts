import { isAddress, type Address, type Hex } from "viem";

/** A send handed to the wallet whose outcome isn't confirmed. Never holds the signature: nothing resubmits it. */
export interface PendingSend {
  id: string;
  wallet: Address;
  address: Address;
  units: string;
  name: string;
  fromBlock: string;
  /** In seconds, by the network's clock. */
  validBefore: number;
  txHash?: Hex;
  networkCost?: string;
}

export type SendStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type DeviceStorage = SendStorage & Pick<Storage, "key" | "length">;

/** Null when the browser blocks it. */
export function deviceStorage(): DeviceStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const PREFIX = "ruma:link-send:";

/** Per wallet, so another account on this phone doesn't see it. */
export const pendingSendKey = (wallet: Address, id: string) => `${PREFIX}${wallet.toLowerCase()}:${id}`;

const isDecimal = (value: unknown) => typeof value === "string" && /^\d+$/.test(value);

export const isHash = (value: unknown): value is Hex => typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value);
export const isCost = (value: unknown): value is string => typeof value === "string" && /^(free|included|paid:\d+)$/.test(value);

/** Null when there is none or it can't be read; throws when storage is blocked. */
export function readPendingSend(storage: SendStorage, wallet: Address, id: string): PendingSend | null {
  const raw = storage.getItem(pendingSendKey(wallet, id));
  if (raw === null) return null;
  let send: Partial<PendingSend> | null;
  try {
    send = JSON.parse(raw);
  } catch {
    return null;
  }
  const readable =
    send?.id === id &&
    send.wallet?.toLowerCase() === wallet.toLowerCase() &&
    typeof send.address === "string" && isAddress(send.address, { strict: false }) &&
    typeof send.name === "string" &&
    isDecimal(send.units) && isDecimal(send.fromBlock) &&
    Number.isSafeInteger(send.validBefore);
  if (!readable) return null;
  // The transfer can be found without these two.
  const { txHash, networkCost, ...rest } = send as PendingSend;
  return { ...rest, ...(isHash(txHash) && { txHash }), ...(isCost(networkCost) && { networkCost }) };
}

export function savePendingSend(storage: SendStorage, wallet: Address, id: string, send: PendingSend): void {
  storage.setItem(pendingSendKey(wallet, id), JSON.stringify(send));
}

export function clearPendingSend(storage: SendStorage, wallet: Address, id: string): void {
  storage.removeItem(pendingSendKey(wallet, id));
}

/** The first wallet on this device with something under `prefix` for this link. */
function onDevice<T>(storage: DeviceStorage, prefix: string, id: string, read: (wallet: Address) => T | null): T | null {
  for (let i = 0; i < storage.length; i++) {
    const [wallet, linkId] = storage.key(i)?.startsWith(prefix) ? storage.key(i)!.slice(prefix.length).split(":") : [];
    const found = linkId === id ? read(wallet as Address) : null;
    if (found !== null) return found;
  }
  return null;
}

/** Any wallet's send for this link, for when nobody is signed in. */
export const pendingSendOnDevice = (storage: DeviceStorage, id: string): PendingSend | null =>
  onDevice(storage, PREFIX, id, (wallet) => readPendingSend(storage, wallet, id));

const SENT_PREFIX = "ruma:link-sent:";
const sentKey = (wallet: Address, id: string) => `${SENT_PREFIX}${wallet.toLowerCase()}:${id}`;

/** Remembers a confirmed transfer for this link, and when, in seconds. */
export function saveSent(storage: SendStorage, wallet: Address, id: string, paidAt: number): void {
  storage.setItem(sentKey(wallet, id), String(paidAt));
}

/** When this wallet, or any on this device without one, completed the link. Throws when storage is blocked. */
export function readSent(storage: DeviceStorage, wallet: Address | null, id: string): number | null {
  const read = (from: Address) => {
    const raw = storage.getItem(sentKey(from, id));
    return isDecimal(raw) ? Number(raw) : null;
  };
  return wallet ? read(wallet) : onDevice(storage, SENT_PREFIX, id, read);
}
