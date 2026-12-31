import { TransactionReceiptNotFoundError, isAddressEqual, parseAbiItem, type Address, type Hex, type Log } from "viem";
import { USDC_ADDRESS_BASE } from "../usdc";
import type { baseClient } from "../viem";

const AUTHORIZATION_STATE = parseAbiItem("function authorizationState(address authorizer, bytes32 nonce) view returns (bool)");
export const AUTHORIZATION_USED = parseAbiItem("event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)");
const AUTHORIZATION_CANCELED = parseAbiItem("event AuthorizationCanceled(address indexed authorizer, bytes32 indexed nonce)");

/** What a link needs to read from Base. Times are in seconds; a network failure always throws. */
export interface LinkChain {
  head(): Promise<{ number: bigint; timestamp: number }>;
  /** Also true when the authorization was cancelled. */
  authorizationUsed(wallet: Address, nonce: Hex, atBlock: bigint): Promise<boolean>;
  /** The transactions that used or cancelled the authorization in that block. */
  usedLogs(wallet: Address, nonce: Hex, block: bigint): Promise<{ txHash: Hex }[]>;
  /** Null only when the network doesn't know the transaction. */
  receipt(hash: Hex): Promise<{ status: "success" | "reverted"; blockNumber: bigint; logs: Log[] } | null>;
  timestampOf(block: bigint): Promise<number>;
}

/** The same chain for `max` reads in all. Past them it fails, and a failure means "we don't know". */
export function limitReads(chain: LinkChain, max: number): LinkChain {
  let left = max;
  const limited =
    <A extends unknown[], R>(read: (...args: A) => Promise<R>) =>
    async (...args: A) => {
      if (left-- <= 0) throw new Error("Too many reads");
      return read(...args);
    };
  return {
    head: limited(chain.head),
    authorizationUsed: limited(chain.authorizationUsed),
    usedLogs: limited(chain.usedLogs),
    receipt: limited(chain.receipt),
    timestampOf: limited(chain.timestampOf),
  };
}

export function baseLinkChain(client: Pick<typeof baseClient, "getBlock" | "readContract" | "getLogs" | "getTransactionReceipt">): LinkChain {
  return {
    async head() {
      const { number, timestamp } = await client.getBlock();
      return { number, timestamp: Number(timestamp) };
    },
    authorizationUsed: (wallet, nonce, atBlock) =>
      client.readContract({
        address: USDC_ADDRESS_BASE,
        abi: [AUTHORIZATION_STATE],
        functionName: "authorizationState",
        args: [wallet, nonce],
        blockNumber: atBlock,
      }),
    async usedLogs(wallet, nonce, block) {
      const logs = await client.getLogs({
        address: USDC_ADDRESS_BASE,
        events: [AUTHORIZATION_USED, AUTHORIZATION_CANCELED],
        fromBlock: block,
        toBlock: block,
        strict: true,
      });
      return logs
        .filter(({ args }) => isAddressEqual(args.authorizer, wallet) && args.nonce === nonce)
        .map(({ transactionHash }) => ({ txHash: transactionHash }));
    },
    async receipt(hash) {
      try {
        const { status, blockNumber, logs } = await client.getTransactionReceipt({ hash });
        return { status, blockNumber, logs };
      } catch (error) {
        if (error instanceof TransactionReceiptNotFoundError) return null;
        throw error;
      }
    },
    timestampOf: async (block) => Number((await client.getBlock({ blockNumber: block })).timestamp),
  };
}
