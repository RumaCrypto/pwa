import { bytesToHex, type Address, type Hex } from "viem";
import type { Money } from "@/lib/money/money";
import {
  buildBuyFeeAuthorization,
  buyFeeTypedData,
  serializeSignedAuthorization,
  type SignedAuthorization,
} from "./buy-fee-authorization";
import { feeCharge, RAMP_FEE, type RampFee } from "./ramp-fee";

export type SignBuyFee = (typedData: ReturnType<typeof buyFeeTypedData>) => Promise<Hex>;
export type GetToken = () => Promise<string | null>;
type Fetch = typeof fetch;

/** A buy order's signed fee, kept on the order until the server has it. */
export interface StoredBuyFee {
  auth: Record<string, string>;
  registered: boolean;
  /** The server will never collect it. */
  dropped?: boolean;
}

function randomNonce(): Hex {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
}

/**
 * Signs the fee authorization first, so a rejected signature places no order;
 * then places the order and hands the authorization to the server. A failed
 * hand-off leaves `registered: false` for the tracking screen to retry.
 */
export async function placeWithBuyFee<T extends { orderId: bigint }>(input: {
  fee: Money;
  from: Address;
  sign: SignBuyFee | null;
  place: () => Promise<T>;
  register: (orderId: bigint, auth: Record<string, string>) => Promise<boolean>;
  config?: RampFee;
  nowSeconds?: number;
  nonce?: Hex;
}): Promise<{ placed: T; buyFee?: StoredBuyFee }> {
  const charge = feeCharge(input.fee, input.config ?? RAMP_FEE);
  if (!charge) return { placed: await input.place() };
  if (!input.sign) throw new Error("This wallet cannot sign Ruma's fee");

  const auth = buildBuyFeeAuthorization({
    from: input.from,
    treasury: charge.treasury,
    value: charge.amount,
    nowSeconds: input.nowSeconds ?? Math.floor(Date.now() / 1000),
    nonce: input.nonce ?? randomNonce(),
  });
  const signed: SignedAuthorization = { ...auth, signature: await input.sign(buyFeeTypedData(auth)) };
  const serialized = serializeSignedAuthorization(signed);

  const placed = await input.place();
  const registered = await input.register(placed.orderId, serialized).catch(() => false);
  return { placed, buyFee: { auth: serialized, registered } };
}

async function post(path: string, body: unknown, getToken: GetToken, fetcher: Fetch): Promise<Response> {
  const token = await getToken();
  return fetcher(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
}

/** True once the server holds the authorization, including from an earlier try. */
export async function registerBuyFeeAuth(
  orderId: bigint,
  auth: Record<string, string>,
  getToken: GetToken,
  fetcher: Fetch = fetch
): Promise<boolean> {
  const response = await post("/api/fees/buy", { orderId: orderId.toString(), auth }, getToken, fetcher);
  return response.ok || response.status === 409;
}

/** The server's outcome for a completed order's fee, or null when the call failed. */
export async function collectBuyFeeNow(orderId: bigint, getToken: GetToken, fetcher: Fetch = fetch): Promise<string | null> {
  const response = await post("/api/fees/buy/collect", { orderId: orderId.toString() }, getToken, fetcher);
  if (!response.ok) return null;
  const body = (await response.json().catch(() => null)) as { outcome?: unknown } | null;
  return typeof body?.outcome === "string" ? body.outcome : null;
}
