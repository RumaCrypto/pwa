import { erc20Abi, hexToBigInt, http, isHex, maxUint256, toHex, type Address, type Chain, type Hex, type PublicClient, type SignedAuthorization, type Transport } from "viem";
import { UserOperationReceiptNotFoundError, createBundlerClient, createPaymasterClient, toSimple7702SmartAccount } from "viem/account-abstraction";
import type { RpcTransaction } from "../client";
import { maxCostInToken, parseTokenQuote, treasuryOf, usdcPaidTo, usdcTransferredBy, withPaymasterApproval, withTransferAmount, type TokenQuote } from "./erc20";
import type { GasMode } from "./gas-mode";
import { DELEGATED_TO_SIMPLE_7702, ENTRY_POINT_08, SIMPLE_7702_IMPLEMENTATION, callGasLimitFor, type AaCall } from "./policy";

export { SIMPLE_7702_IMPLEMENTATION };

const RECEIPT_TIMEOUT_MS = 60_000;
/** Base makes a block every ~2 s; polling faster only spends the proxy's rate limit. */
const RECEIPT_POLL_MS = 2_000;
/** Above the proxy's 20 s forward timeout, so the proxy answers first. */
const RPC_TIMEOUT_MS = 25_000;

/**
 * The user operation was sent but its outcome could not be confirmed in time.
 * It may still land: the caller must not let the user send it again blindly.
 */
export class SponsoredOutcomeUnknown extends Error {
  constructor(public readonly userOperationHash: Hex) {
    super(`The sponsored transaction was sent and may still go through (user operation ${userOperationHash})`);
    this.name = "SponsoredOutcomeUnknown";
  }
}

/**
 * Pimlico would not sponsor the transaction, and nothing was sent: the user's
 * per-user allowance is spent, the policy expired, Ruma's balance ran out, or
 * our proxy refused the call.
 */
export class SponsorshipRefused extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SponsorshipRefused";
  }
}

/** Where a send is: preparing its gas, signing, or accepted by the bundler. */
export type SendStage = "pricing" | "sending" | "submitted";

/** What a sent operation cost the user: nothing (a free operation) or the gas token (USDC on Base) the paymaster kept. */
export type GasCharge = { kind: "free" } | { kind: "paid"; usdc: bigint };

/** Sends calls as one Pimlico user operation and resolves with the on-chain tx hash. */
export type SendBatch = (calls: AaCall[]) => Promise<Hex>;

/** The wallet's USDC, less what the transaction itself moves, cannot cover the gas. Nothing was signed or sent. */
export class NotEnoughUsdcForGas extends Error {
  constructor(public readonly neededUsdc: bigint) {
    super(`Not enough USDC to pay the network fee (needs up to ${neededUsdc} units)`);
    this.name = "NotEnoughUsdcForGas";
  }
}

/**
 * The operation or its 7702 delegation was not signed, so nothing was sent. Keeps the
 * original message and code: viem and the screens read them.
 */
export class SigningFailed extends Error {
  readonly code?: unknown;
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "SigningFailed";
    const code = (cause as { code?: unknown } | null)?.code;
    if (code !== undefined) this.code = code;
  }
}

const signing = <T,>(signature: Promise<T>): Promise<T> =>
  signature.catch((error: unknown) => {
    throw new SigningFailed(error);
  });

type OperationLog = { address: Address; topics: Hex[]; data: Hex };
type ReceiptLike = { success: boolean; receipt: { transactionHash: Hex }; logs: OperationLog[] };
export type SponsoredReceipt = { transactionHash: Hex; logs: OperationLog[] };

/**
 * Polls for a sent user operation's receipt, riding out transient errors (a
 * rate limit, a gateway hiccup) until the timeout. A reverted operation is a
 * failure; no answer in time is SponsoredOutcomeUnknown, never "failed".
 */
export async function waitForSponsoredReceipt(
  getReceipt: () => Promise<ReceiptLike | null>,
  hash: Hex,
  options: { timeoutMs: number; intervalMs: number; now?: () => number; sleep?: (ms: number) => Promise<void> },
): Promise<SponsoredReceipt> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const deadline = now() + options.timeoutMs;
  while (now() < deadline) {
    const receipt = await getReceipt().catch(() => null);
    if (receipt) {
      if (!receipt.success) throw new Error(`Sponsored transaction reverted: ${receipt.receipt.transactionHash}`);
      // The operation's own logs, not the whole bundle transaction's.
      return { transactionHash: receipt.receipt.transactionHash, logs: receipt.logs };
    }
    await sleep(options.intervalMs);
  }
  throw new SponsoredOutcomeUnknown(hash);
}

/** A wallet needs a 7702 authorization unless it already delegates to the Simple7702 account. */
export function needsDelegation(code: Hex | undefined): boolean {
  return code?.toLowerCase() !== DELEGATED_TO_SIMPLE_7702;
}

/**
 * JSON-RPC codes that mean a user operation was refused before it went out:
 * Ruma's proxy (-32001), invalid params (-32602), and ERC-7769's validation
 * errors. Anything else (a gateway error, -32603, the proxy's "outcome
 * unknown", a network failure) may hide an operation that did go out.
 */
const REFUSED_BEFORE_SENDING = new Set([-32001, -32602, -32500, -32501, -32502, -32503, -32504, -32505, -32506, -32507, -32521]);

/** Whether a failed `eth_sendUserOperation` was refused for certain, so sending another way cannot double it. */
export function rejectedByBundler(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== "object" || depth > 6) return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code === "number" && REFUSED_BEFORE_SENDING.has(code)) return true;
  return rejectedByBundler((error as { cause?: unknown }).cause, depth + 1);
}

export type GasEstimate = {
  callGasLimit: bigint;
  verificationGasLimit: bigint;
  preVerificationGas: bigint;
  paymasterVerificationGasLimit?: bigint;
  paymasterPostOpGasLimit?: bigint;
};
/** Explicit gas limits (and fees) for a prepare; none lets the bundler estimate them. */
export type GasLimits = GasEstimate & { maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint };
export type PreparedOp = GasEstimate & { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };

export interface PrepareDeps<Op extends PreparedOp = PreparedOp> {
  diamond: Address | null;
  /** The wallet that sends: a transfer it signed counts as its spending. */
  owner?: Address;
  /** The ERC-20 gas is paid in, in erc20 mode. */
  token: Address;
  /** The token needs its approval reset to 0 first (USDT on Ethereum). */
  resetApproval?: boolean;
  /** The user's gas mode for an operation making `calls`; the proxy always sponsors some calls. */
  getMode(calls: AaCall[]): Promise<GasMode>;
  getQuote(): Promise<TokenQuote | null>;
  estimate(calls: AaCall[]): Promise<GasEstimate>;
  prepare(calls: AaCall[], limits?: GasLimits): Promise<Op>;
  /** The gas token the wallet lets `paymaster` pull. */
  allowance(paymaster: Address): Promise<bigint>;
  /** The wallet's gas token. */
  balance(): Promise<bigint>;
  maxFeePerGas(): Promise<bigint>;
}

/** Call gas for the erc20 lower bound when no estimate is possible: the proxy's call gas ceiling. */
const FALLBACK_CALL_GAS = 3_000_000n;

const refusal = (error: unknown, message: string) =>
  error instanceof SponsorshipRefused ? error : new SponsorshipRefused(error instanceof Error ? error.message : message, { cause: error });

/**
 * Prepares the user operation for the user's gas mode: sponsored while free
 * operations remain, else paid in USDC with an exact approval for the
 * paymaster. Throws SponsorshipRefused (nothing signed) or NotEnoughUsdcForGas.
 * A sponsored refusal retries once: the proxy has then moved the user to erc20.
 */
export async function prepareGasOperation<Op extends PreparedOp>(
  deps: PrepareDeps<Op>,
  calls: AaCall[],
  retried = false,
): Promise<{ prepared: Op; mode: GasMode; quote: TokenQuote | null }> {
  const mode = await deps.getMode(calls).catch((error: unknown) => Promise.reject(refusal(error, "Could not read the gas mode")));
  if (mode === "erc20") return { ...(await prepareErc20(deps, calls)), mode };
  try {
    const gas = await deps.estimate(calls);
    const prepared = await deps.prepare(calls, {
      callGasLimit: callGasLimitFor(gas.callGasLimit, calls, deps.diamond),
      verificationGasLimit: gas.verificationGasLimit,
      preVerificationGas: gas.preVerificationGas,
    });
    return { prepared, mode, quote: null };
  } catch (error) {
    if (retried) throw refusal(error, "Sponsorship failed");
    return prepareGasOperation(deps, calls, true);
  }
}

/** What the wallet's gas token holds besides what `calls` move. */
async function usdcLeft<Op extends PreparedOp>(deps: PrepareDeps<Op>, calls: AaCall[]): Promise<bigint> {
  return (await deps.balance()) - usdcTransferredBy(calls, deps.token, deps.owner);
}

/**
 * The erc20 gas limits for `calls`, fees fixed, and the most they can cost.
 * Throws NotEnoughUsdcForGas when what the wallet keeps can't pay it.
 */
async function erc20Limits<Op extends PreparedOp>(deps: PrepareDeps<Op>, calls: AaCall[], quote: TokenQuote): Promise<{ limits: GasLimits & { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }; cost: bigint }> {
  const token = deps.token;
  // Pimlico will not estimate an erc20 operation, only prepare one; approving the maximum keeps it valid.
  let estimated: Op;
  try {
    estimated = await deps.prepare(withPaymasterApproval(calls, { token, paymaster: quote.paymaster, amount: maxUint256, allowance: 0n, resetFirst: deps.resetApproval }));
  } catch (error) {
    // A wallet that cannot pay fails the simulation itself: price the same send of one unit,
    // which leaves gas as a hold-back would. The upper bound only if that fails too.
    const needed = (await probeCost(deps, calls, quote)) ?? ((FALLBACK_CALL_GAS + quote.postOpGas) * (await deps.maxFeePerGas()) * quote.exchangeRate) / 10n ** 18n;
    if ((await usdcLeft(deps, calls)) < needed) throw new NotEnoughUsdcForGas(needed);
    throw refusal(error, "USDC gas estimate failed");
  }
  const limits = {
    callGasLimit: callGasLimitFor(estimated.callGasLimit, calls, deps.diamond),
    verificationGasLimit: estimated.verificationGasLimit,
    preVerificationGas: estimated.preVerificationGas,
    paymasterVerificationGasLimit: estimated.paymasterVerificationGasLimit,
    paymasterPostOpGasLimit: estimated.paymasterPostOpGasLimit,
    // Fixed fees, so the final operation cannot cost more than the approval.
    maxFeePerGas: estimated.maxFeePerGas,
    maxPriorityFeePerGas: estimated.maxPriorityFeePerGas,
  };
  const cost = maxCostInToken(limits, quote);
  if ((await usdcLeft(deps, calls)) < cost) throw new NotEnoughUsdcForGas(cost);
  return { limits, cost };
}

async function erc20Quote<Op extends PreparedOp>(deps: PrepareDeps<Op>): Promise<TokenQuote> {
  const quote = await deps.getQuote();
  if (!quote) throw new SponsorshipRefused("USDC gas is not available");
  return quote;
}

async function prepareErc20<Op extends PreparedOp>(deps: PrepareDeps<Op>, calls: AaCall[]): Promise<{ prepared: Op; quote: TokenQuote }> {
  try {
    const quote = await erc20Quote(deps);
    const { limits, cost } = await erc20Limits(deps, calls, quote);
    const approved = withPaymasterApproval(calls, {
      token: deps.token,
      paymaster: quote.paymaster,
      amount: cost,
      allowance: await deps.allowance(quote.paymaster),
      resetFirst: deps.resetApproval,
    });
    const prepared = await deps.prepare(approved, limits);
    // The paymaster sets its own gas limits; one above the approval would revert after the user signed.
    if (maxCostInToken(prepared, quote) > cost) throw new SponsorshipRefused("The USDC network fee rose while preparing");
    return { prepared, quote };
  } catch (error) {
    if (error instanceof NotEnoughUsdcForGas) throw error;
    throw refusal(error, "USDC gas failed");
  }
}

/**
 * The most `calls` can cost in the gas token, from one prepare and without
 * signing: 0 when sponsored. Throws as prepareGasOperation does.
 */
export async function priceGasOperation<Op extends PreparedOp>(deps: PrepareDeps<Op>, calls: AaCall[]): Promise<bigint> {
  const mode = await deps.getMode(calls).catch((error: unknown) => Promise.reject(refusal(error, "Could not read the gas mode")));
  if (mode !== "erc20") return 0n;
  try {
    return (await erc20Limits(deps, calls, await erc20Quote(deps))).cost;
  } catch (error) {
    if (error instanceof NotEnoughUsdcForGas) throw error;
    throw refusal(error, "USDC gas failed");
  }
}

/** What `calls` cost in gas when each token transfer sends one unit, or null when that cannot be estimated. */
async function probeCost<Op extends PreparedOp>(deps: PrepareDeps<Op>, calls: AaCall[], quote: TokenQuote): Promise<bigint | null> {
  const probes = calls.map((call) => withTransferAmount(call, deps.token, 1n));
  if (probes.every((probe) => probe === null)) return null;
  const probe = probes.map((p, i) => p ?? calls[i]);
  try {
    const op = await deps.prepare(withPaymasterApproval(probe, { token: deps.token, paymaster: quote.paymaster, amount: maxUint256, allowance: 0n, resetFirst: deps.resetApproval }));
    return maxCostInToken({ ...op, callGasLimit: callGasLimitFor(op.callGasLimit, calls, deps.diamond) }, quote);
  } catch {
    return null;
  }
}

/** Pimlico's "fast" fees from pimlico_getUserOperationGasPrice; throws on anything else. */
function pimlicoFees(answer: unknown): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } {
  const fast = (answer as { fast?: { maxFeePerGas?: unknown; maxPriorityFeePerGas?: unknown } } | null)?.fast;
  const fee = fast?.maxFeePerGas;
  const tip = fast?.maxPriorityFeePerGas;
  if (typeof fee !== "string" || !isHex(fee) || typeof tip !== "string" || !isHex(tip)) throw new Error("Pimlico gave no gas price");
  return { maxFeePerGas: hexToBigInt(fee), maxPriorityFeePerGas: hexToBigInt(tip) };
}

/** The signer of the user's EOA, as viem's Simple7702 account takes it (Privy's `toViemAccount`). */
export type PimlicoOwner = Parameters<typeof toSimple7702SmartAccount>[0]["owner"];

type Authorize = (input: { contractAddress: Address; chainId: number; nonce: number }) => Promise<Omit<SignedAuthorization, "address"> & { address?: Address }>;

/** A wallet transaction as the call a user operation makes. */
export function toAaCall(tx: RpcTransaction): AaCall {
  if (!tx.to) throw new SponsorshipRefused("Contract creation is not sponsored");
  return { to: tx.to, data: tx.data ?? "0x", value: tx.value ? hexToBigInt(tx.value) : 0n };
}

/**
 * Sends calls as one user operation. `price` prepares them the same way without
 * signing or sending: the most it can cost in the gas token, 0 when sponsored.
 */
export type PimlicoSender = ((calls: AaCall[], onStage?: (stage: SendStage) => void) => Promise<{ hash: Hex; charge: GasCharge | null }>) & {
  price: (calls: AaCall[]) => Promise<bigint>;
};

/** Pimlico's quote request for paying gas in `gasToken` on `chain`. */
export function tokenQuoteRequest(chain: Chain, gasToken: Address) {
  return { method: "pimlico_getTokenQuotes", params: [{ tokens: [gasToken] }, ENTRY_POINT_08, toHex(chain.id)] };
}

/**
 * Sends one transaction as a Pimlico user operation from the user's own
 * address (EIP-7702), through Ruma's /api/aa/rpc proxy, with a call gas limit
 * we set: sponsored when the proxy says so, else paid in `gasToken`. Throws
 * SponsorshipRefused when nothing was sent, so the caller can tell the user
 * it did not go out, and NotEnoughUsdcForGas before signing; any later
 * failure as it is.
 */
export function createPimlicoSender<C extends Chain>(deps: {
  owner: PimlicoOwner;
  client: PublicClient<Transport, C>;
  chain: C;
  /** The ERC-20 gas is paid in when not sponsored. */
  gasToken: Address;
  /** Approve 0 before the paymaster approval (USDT on Ethereum). */
  resetApproval?: boolean;
  /** Absolute URL of /api/aa/rpc, with `?network=` off Base. */
  rpcUrl: string;
  getToken: () => Promise<string | null>;
  signAuthorization: Authorize;
  diamond: Address | null;
}): PimlicoSender {
  const { owner, client, chain, gasToken, diamond } = deps;
  const transport = http(deps.rpcUrl, {
    retryCount: 0,
    timeout: RPC_TIMEOUT_MS,
    fetchFn: async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("Authorization", `Bearer ${(await deps.getToken()) ?? ""}`);
      return fetch(input, { ...init, headers });
    },
  });
  const bundler = createBundlerClient({
    client,
    chain,
    transport,
    paymaster: createPaymasterClient({ transport }),
    // Not the node's fees: Arbitrum's priority fee is 0, under Pimlico's minimum, so the send is refused.
    userOperation: { estimateFeesPerGas: async () => pimlicoFees(await request({ method: "pimlico_getUserOperationGasPrice", params: [] })) },
  });
  // Ruma's own methods (and Pimlico's quotes) are outside viem's bundler schema.
  const request = bundler.request as unknown as (args: { method: string; params: unknown[] }) => Promise<unknown>;
  const readToken = (functionName: "balanceOf" | "allowance", args: [Address] | [Address, Address]) =>
    client.readContract({ address: gasToken, abi: erc20Abi, functionName, args } as never) as Promise<bigint>;


  /** Runs `use` on the prepare deps for the user's account. Throws NotEnoughUsdcForGas, or SponsorshipRefused for anything else. */
  type Op = Awaited<ReturnType<typeof bundler.prepareUserOperation>>;
  type Account = Awaited<ReturnType<typeof toSimple7702SmartAccount>>;
  const withAccount = async <T,>(use: (prepareDeps: PrepareDeps<Op>, account: Account) => Promise<T>): Promise<T> => {
    try {
      const account = await toSimple7702SmartAccount({ client, owner });
      const code = await client.getCode({ address: owner.address });
      const authorization = needsDelegation(code)
        ? await signDelegation(deps.signAuthorization, chain.id, await client.getTransactionCount({ address: owner.address }))
        : undefined;
      return await use(
        {
          diamond,
          owner: owner.address,
          token: gasToken,
          resetApproval: deps.resetApproval,
          getMode: async (c) => {
            // The operation's callData, so the proxy can tell an always-sponsored operation.
            const callData = await account.encodeCalls(c);
            // And its nonce: a retry of an operation already counted stays free.
            const nonce = toHex(await account.getNonce());
            const answer = (await request({ method: "ruma_getGasMode", params: [owner.address, callData, nonce] })) as { mode?: unknown } | null;
            if (answer?.mode !== "sponsored" && answer?.mode !== "erc20") throw new Error("Unknown gas mode");
            return answer.mode;
          },
          getQuote: async () => parseTokenQuote({ result: await request(tokenQuoteRequest(chain, gasToken)) }),
          estimate: (calls) => bundler.estimateUserOperationGas({ account, calls, authorization }),
          prepare: (calls, limits) => bundler.prepareUserOperation({ account, calls, authorization, ...limits }),
          allowance: (paymaster) => readToken("allowance", [owner.address, paymaster]),
          balance: () => readToken("balanceOf", [owner.address]),
          maxFeePerGas: async () => (await client.estimateFeesPerGas()).maxFeePerGas,
        },
        account,
      );
    } catch (error) {
      if (error instanceof NotEnoughUsdcForGas) throw error;
      throw new SponsorshipRefused(error instanceof Error ? error.message : "Sponsorship failed", { cause: error });
    }
  };

  const price = async (calls: AaCall[]): Promise<bigint> => {
    if (calls.length === 0) throw new SponsorshipRefused("Nothing to price");
    return withAccount((prepareDeps) => priceGasOperation(prepareDeps, calls));
  };

  const send = async (calls: AaCall[], onStage?: (stage: SendStage) => void) => {
    if (calls.length === 0) throw new SponsorshipRefused("Nothing to send");
    onStage?.("pricing");
    const { prepared, mode, account } = await withAccount(async (prepareDeps, account) => ({ ...(await prepareGasOperation(prepareDeps, calls)), account }));

    // Signing opens Privy's modal; a user who rejects it should see that, not a fallback send.
    onStage?.("sending");
    const signature = await signing(account.signUserOperation(prepared));

    let hash: Hex;
    try {
      const { account: _account, ...operation } = prepared;
      hash = await bundler.sendUserOperation({ ...operation, signature, entryPointAddress: account.entryPoint.address });
    } catch (error) {
      if (rejectedByBundler(error)) {
        throw new SponsorshipRefused(error instanceof Error ? error.message : "Bundler refused the operation", { cause: error });
      }
      throw error;
    }
    onStage?.("submitted");

    const receipt = await waitForSponsoredReceipt(
      () =>
        bundler.getUserOperationReceipt({ hash }).catch((error) => {
          if (error instanceof UserOperationReceiptNotFoundError) return null;
          throw error;
        }),
      hash,
      { timeoutMs: RECEIPT_TIMEOUT_MS, intervalMs: RECEIPT_POLL_MS },
    );
    return { hash: receipt.transactionHash, charge: chargeOf(mode, prepared.paymasterData, receipt.logs, owner.address, gasToken) };
  };
  return Object.assign(send, { price });
}

/**
 * What a sent operation cost: the `token` the user sent the treasury named in
 * the final paymasterData. Null only when a paid operation's charge cannot be read.
 */
export function chargeOf(mode: GasMode, paymasterData: Hex | undefined, logs: OperationLog[] | undefined, from: Address, token: Address): GasCharge | null {
  if (mode === "sponsored") return { kind: "free" };
  const treasury = paymasterData ? treasuryOf(paymasterData) : null;
  if (!treasury || !logs) return null;
  return { kind: "paid", usdc: usdcPaidTo(logs, from, treasury, token) };
}

async function signDelegation(authorize: Authorize, chainIdToSign: number, nonce: number): Promise<SignedAuthorization> {
  const { r, s, v, yParity, chainId } = await signing(authorize({ contractAddress: SIMPLE_7702_IMPLEMENTATION, chainId: chainIdToSign, nonce }));
  // Privy may return only `v` (27/28); 7702 authorizations carry the y parity.
  return { address: SIMPLE_7702_IMPLEMENTATION, chainId, nonce, r, s, yParity: yParity ?? (v === 28n ? 1 : 0) };
}
