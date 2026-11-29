import { hexToBigInt, http, type Address, type Hex, type PublicClient, type SignedAuthorization, type Transport } from "viem";
import { UserOperationReceiptNotFoundError, createBundlerClient, createPaymasterClient, toSimple7702SmartAccount } from "viem/account-abstraction";
import { DEFAULT_SETTLEMENT_NETWORK } from "@/constants/blockchain";
import type { RpcTransaction } from "../client";
import { DELEGATED_TO_SIMPLE_7702, SIMPLE_7702_IMPLEMENTATION, callGasLimitFor } from "./policy";

export { SIMPLE_7702_IMPLEMENTATION };
import { SponsorshipRefused } from "./transport";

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

type ReceiptLike = { success: boolean; receipt: { transactionHash: Hex } };

/**
 * Polls for a sent user operation's receipt, riding out transient errors (a
 * rate limit, a gateway hiccup) until the timeout. A reverted operation is a
 * failure; no answer in time is SponsoredOutcomeUnknown, never "failed".
 */
export async function waitForSponsoredReceipt(
  getReceipt: () => Promise<ReceiptLike | null>,
  hash: Hex,
  options: { timeoutMs: number; intervalMs: number; now?: () => number; sleep?: (ms: number) => Promise<void> },
): Promise<Hex> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const deadline = now() + options.timeoutMs;
  while (now() < deadline) {
    const receipt = await getReceipt().catch(() => null);
    if (receipt) {
      if (!receipt.success) throw new Error(`Sponsored transaction reverted: ${receipt.receipt.transactionHash}`);
      return receipt.receipt.transactionHash;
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

/** The signer of the user's EOA, as viem's Simple7702 account takes it (Privy's `toViemAccount`). */
export type PimlicoOwner = Parameters<typeof toSimple7702SmartAccount>[0]["owner"];

type Authorize = (input: { contractAddress: Address; chainId: number; nonce: number }) => Promise<Omit<SignedAuthorization, "address"> & { address?: Address }>;

/**
 * Sends one transaction as a Pimlico-sponsored user operation from the user's
 * own address (EIP-7702), through Ruma's /api/aa/rpc proxy, with a call gas
 * limit we set. Throws SponsorshipRefused when nothing was sent, so the caller
 * may send it another way; any later failure is thrown as it is.
 */
export function createPimlicoSender(deps: {
  owner: PimlicoOwner;
  client: PublicClient<Transport, typeof DEFAULT_SETTLEMENT_NETWORK>;
  /** Absolute URL of /api/aa/rpc. */
  rpcUrl: string;
  getToken: () => Promise<string | null>;
  signAuthorization: Authorize;
  diamond: Address | null;
}): (tx: RpcTransaction) => Promise<Hex> {
  const { owner, client, diamond } = deps;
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
    chain: DEFAULT_SETTLEMENT_NETWORK,
    transport,
    paymaster: createPaymasterClient({ transport }),
  });

  return async (tx) => {
    if (!tx.to) throw new SponsorshipRefused("Contract creation is not sponsored");
    const call = { to: tx.to, data: tx.data ?? "0x", value: tx.value ? hexToBigInt(tx.value) : 0n };

    let prepared;
    let account;
    try {
      account = await toSimple7702SmartAccount({ client, owner });
      const code = await client.getCode({ address: owner.address });
      const authorization = needsDelegation(code)
        ? await signDelegation(deps.signAuthorization, await client.getTransactionCount({ address: owner.address }))
        : undefined;
      const gas = await bundler.estimateUserOperationGas({ account, calls: [call], authorization });
      prepared = await bundler.prepareUserOperation({
        account,
        calls: [call],
        authorization,
        callGasLimit: callGasLimitFor(gas.callGasLimit, [call], diamond),
        verificationGasLimit: gas.verificationGasLimit,
        preVerificationGas: gas.preVerificationGas,
      });
    } catch (error) {
      throw new SponsorshipRefused(error instanceof Error ? error.message : "Sponsorship failed", { cause: error });
    }

    // Signing opens Privy's modal; a user who rejects it should see that, not a fallback send.
    const signature = await account.signUserOperation(prepared);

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

    return waitForSponsoredReceipt(
      () =>
        bundler.getUserOperationReceipt({ hash }).catch((error) => {
          if (error instanceof UserOperationReceiptNotFoundError) return null;
          throw error;
        }),
      hash,
      { timeoutMs: RECEIPT_TIMEOUT_MS, intervalMs: RECEIPT_POLL_MS },
    );
  };
}

async function signDelegation(authorize: Authorize, nonce: number): Promise<SignedAuthorization> {
  const { r, s, v, yParity, chainId } = await authorize({ contractAddress: SIMPLE_7702_IMPLEMENTATION, chainId: DEFAULT_SETTLEMENT_NETWORK.id, nonce });
  // Privy may return only `v` (27/28); 7702 authorizations carry the y parity.
  return { address: SIMPLE_7702_IMPLEMENTATION, chainId, nonce, r, s, yParity: yParity ?? (v === 28n ? 1 : 0) };
}
