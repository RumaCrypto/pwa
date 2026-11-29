import { custom, hexToBigInt, toHex, type Address, type EIP1193Provider, type Hex } from "viem";
import { buildAuthorization, type ChargeTerms, type TransferAuthorization } from "./charge";
import { requiredBalanceWei } from "./policy";

/** How a top-up was paid for, as the client tracks it for the order's network cost. */
export type TopUpCharge = { kind: "free" } | { kind: "credit" } | { kind: "paid"; usdc: bigint };

export type TopUpOutcome = { status: "sent"; hash: Hex; charge: TopUpCharge } | { status: "not_needed" };

export interface TopUpRequestDeps {
  /** Signs the EIP-3009 charge with the user's wallet (opens Privy's modal). */
  signAuthorization(auth: TransferAuthorization): Promise<Hex>;
  fetchImpl?: typeof fetch;
  /** Unix seconds. */
  now?: () => number;
  nonce?: () => Hex;
}

type TopUpResponse =
  | { status: "sent"; hash: Hex; charge: { kind: "free" } | { kind: "credit" } | { kind: "paid"; usdc: string } }
  | { status: "not_needed" }
  | { status: "payment_required"; terms: ChargeTerms };

const randomNonce = (): Hex => toHex(crypto.getRandomValues(new Uint8Array(32)));

/**
 * Asks the server to top up `address` with gas. When the free top-up is used
 * up, the server answers 402 with the charge terms; this signs them and
 * retries once. Throws the server's error message on failure.
 */
export async function requestGasTopUp(address: Address, token: string | null, deps: TopUpRequestDeps): Promise<TopUpOutcome> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const post = async (body: unknown): Promise<TopUpResponse> => {
    const response = await fetchImpl("/api/gas/top-up", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}` },
      body: JSON.stringify(body),
    });
    const json = (await response.json().catch(() => null)) as (TopUpResponse & { error?: string }) | null;
    if (response.status === 402 && json?.status === "payment_required") return json;
    if (!response.ok || !json) throw new Error(json?.error ?? `Gas top-up failed (${response.status})`);
    return json;
  };

  let answer = await post({ address });
  if (answer.status === "payment_required") {
    const nowSeconds = deps.now ? deps.now() : Math.floor(Date.now() / 1000);
    const authorization = buildAuthorization(answer.terms, address, nowSeconds, (deps.nonce ?? randomNonce)());
    const signature = await deps.signAuthorization(authorization);
    answer = await post({
      address,
      signature,
      authorization: {
        ...authorization,
        value: authorization.value.toString(),
        validAfter: authorization.validAfter.toString(),
        validBefore: authorization.validBefore.toString(),
      },
    });
    if (answer.status === "payment_required") throw new Error("Gas top-up payment was not accepted");
  }

  if (answer.status === "not_needed") return { status: "not_needed" };
  const { charge } = answer;
  return { status: "sent", hash: answer.hash, charge: charge.kind === "paid" ? { kind: "paid", usdc: BigInt(charge.usdc) } : charge };
}

export interface RpcTransaction {
  to?: Hex;
  data?: Hex;
  value?: Hex;
  gas?: Hex;
}

/**
 * Wraps the wallet's provider so every `eth_sendTransaction` first checks the
 * wallet can pay for its gas, and if not, gets it topped up and waits for the
 * ETH to land. Everything else goes straight to the provider. Retries are off:
 * viem would otherwise repeat a failed top-up (a plain Error) three times.
 */
export function ensureGasTransport(deps: {
  provider: EIP1193Provider;
  address: Address;
  topUp: () => Promise<TopUpOutcome>;
  waitForReceipt: (hash: Hex) => Promise<void>;
  /** Called once a top-up has landed, before the transaction that needed it is sent. */
  onTopUp?: (charge: TopUpCharge) => void;
}) {
  const { provider, address } = deps;
  return custom(
    {
      async request({ method, params }: { method: string; params?: unknown }) {
        if (method === "eth_sendTransaction" && (await isShortOfGas(provider, address, (params as [RpcTransaction])[0]))) {
          const outcome = await deps.topUp();
          if (outcome.status === "sent") {
            await deps.waitForReceipt(outcome.hash);
            deps.onTopUp?.(outcome.charge);
          }
        }
        return provider.request({ method, params } as never);
      },
    },
    { retryCount: 0 },
  );
}

/**
 * Whether `address` cannot cover `tx`: gas limit × fee (with headroom) plus the
 * value it sends, honoring a limit the caller set above the estimate. When the
 * estimate itself reverts, the transaction would fail on-chain and still burn
 * gas, so this throws instead of letting it be sent. Any other read failure
 * (an RPC hiccup) answers false and leaves the send to surface what is wrong.
 */
export async function isShortOfGas(provider: EIP1193Provider, address: Address, tx: RpcTransaction): Promise<boolean> {
  const rpc = (method: string, params: unknown[]) => provider.request({ method, params } as never) as Promise<Hex>;
  let reads: [bigint, bigint, bigint];
  try {
    reads = await Promise.all([
      rpc("eth_estimateGas", [{ from: address, to: tx.to, data: tx.data, value: tx.value ?? "0x0" }]).then(hexToBigInt),
      rpc("eth_gasPrice", []).then(hexToBigInt),
      rpc("eth_getBalance", [address, "latest"]).then(hexToBigInt),
    ]);
  } catch (error) {
    if (isExecutionRevert(error)) throw new Error("This transaction would fail on-chain, so it was not sent", { cause: error });
    return false;
  }
  const [estimate, gasPrice, balance] = reads;
  const callerLimit = tx.gas ? hexToBigInt(tx.gas) : 0n;
  const limit = callerLimit > estimate ? callerLimit : estimate;
  const value = tx.value ? hexToBigInt(tx.value) : 0n;
  return balance < requiredBalanceWei(limit, gasPrice) + value;
}

/** JSON-RPC's execution error (EIP-1474 code 3) or a node's "execution reverted" message, anywhere in the cause chain. */
function isExecutionRevert(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== "object" || depth > 5) return false;
  const { code, message, cause } = error as { code?: unknown; message?: unknown; cause?: unknown };
  if (code === 3 || (typeof message === "string" && /execution reverted/i.test(message))) return true;
  return isExecutionRevert(cause, depth + 1);
}

/**
 * For flows that check gas before signing (withdraw to wallet): with the drip
 * on, the wallet client tops the wallet up right before the send, so a "no
 * gas" verdict here would only block the top-up from ever happening.
 */
export async function gasPrecheck(gasDrip: boolean, check: () => Promise<boolean>): Promise<boolean> {
  return gasDrip ? true : check();
}

export type TransportKind = "pimlico" | "drip" | "direct";

/** Which transport the wallet client uses; Pimlico falls back to the drip (or a direct send) itself. */
export function transportKind(flags: { pimlico: boolean; gasDrip: boolean }): TransportKind {
  if (flags.pimlico) return "pimlico";
  return flags.gasDrip ? "drip" : "direct";
}
