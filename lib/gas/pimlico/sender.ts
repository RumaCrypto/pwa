import { hexToBigInt, http, type Address, type Hex, type PublicClient, type SignedAuthorization, type Transport } from "viem";
import { createBundlerClient, createPaymasterClient, toSimple7702SmartAccount } from "viem/account-abstraction";
import { DEFAULT_SETTLEMENT_NETWORK } from "@/constants/blockchain";
import type { RpcTransaction } from "../client";
import { callGasLimitFor } from "./policy";
import { SponsorshipRefused } from "./transport";

/** viem's Simple7702 account (EntryPoint 0.8) that a user's EOA delegates to. */
export const SIMPLE_7702_IMPLEMENTATION: Address = "0xe6Cae83BdE06E4c305530e199D7217f42808555B";
const DELEGATED_TO_SIMPLE_7702 = `0xef0100${SIMPLE_7702_IMPLEMENTATION.slice(2).toLowerCase()}`;
const RECEIPT_TIMEOUT_MS = 60_000;

/** A wallet needs a 7702 authorization unless it already delegates to the Simple7702 account. */
export function needsDelegation(code: Hex | undefined): boolean {
  return code?.toLowerCase() !== DELEGATED_TO_SIMPLE_7702;
}

/**
 * Whether a failed `eth_sendUserOperation` came back as a JSON-RPC error: the
 * bundler refused it, so nothing went out. A network failure has no such
 * answer, and the operation may have been sent.
 */
export function rejectedByBundler(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== "object" || depth > 6) return false;
  if (typeof (error as { code?: unknown }).code === "number") return true;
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

    const receipt = await bundler.waitForUserOperationReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS });
    if (!receipt.success) throw new Error(`Sponsored transaction reverted: ${receipt.receipt.transactionHash}`);
    return receipt.receipt.transactionHash;
  };
}

async function signDelegation(authorize: Authorize, nonce: number): Promise<SignedAuthorization> {
  const { r, s, v, yParity, chainId } = await authorize({ contractAddress: SIMPLE_7702_IMPLEMENTATION, chainId: DEFAULT_SETTLEMENT_NETWORK.id, nonce });
  // Privy may return only `v` (27/28); 7702 authorizations carry the y parity.
  return { address: SIMPLE_7702_IMPLEMENTATION, chainId, nonce, r, s, yParity: yParity ?? (v === 28n ? 1 : 0) };
}
