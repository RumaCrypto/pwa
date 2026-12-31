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

/** Per wallet, so another account on this phone doesn't see it. */
export const pendingSendKey = (wallet: Address, id: string) => `ruma:link-send:${wallet.toLowerCase()}:${id}`;

const isDecimal = (value: unknown) => typeof value === "string" && /^\d+$/.test(value);

const isHash = (value: unknown) => typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value);
const isCost = (value: unknown) => typeof value === "string" && /^(free|included|paid:\d+)$/.test(value);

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
