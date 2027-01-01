import { hexToBigInt, type Address, type EIP1193Provider, type Hex } from "viem";

/**
 * Headroom over `estimate × eth_gasPrice`. A wallet reserves `gasLimit ×
 * maxFeePerGas` up front, and the fees it fills in run above eth_gasPrice
 * (~2.2× on Base for a 1.5M-gas placeOrder), plus whatever buffer it adds to
 * the limit. ×2 let a wallet just over the line send in ETH and be refused
 * for insufficient funds; ×4 sends such small balances through Pimlico.
 */
const CLIENT_GAS_MARGIN = 4n;

/** What a wallet needs to send one transaction of `gas`, with headroom. */
const requiredBalanceWei = (gas: bigint, maxFeePerGas: bigint) => gas * maxFeePerGas * CLIENT_GAS_MARGIN;

export interface RpcTransaction {
  to?: Hex;
  data?: Hex;
  value?: Hex;
  gas?: Hex;
}

/** The estimate reverted, so the wallet was never asked to send. */
export class WouldRevert extends Error {
  constructor(options: { cause: unknown }) {
    super("This transaction would fail on-chain, so it was not sent", options);
    this.name = "WouldRevert";
  }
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
    if (isExecutionRevert(error)) throw new WouldRevert({ cause: error });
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
 * For flows that check gas before signing (withdraw to wallet): with Pimlico
 * on, gas is paid inside the user operation (sponsored or in USDC), so a "no
 * ETH" verdict here would only block a send that can go through.
 */
export async function gasPrecheck(pimlico: boolean, check: () => Promise<boolean>): Promise<boolean> {
  return pimlico ? true : check();
}
