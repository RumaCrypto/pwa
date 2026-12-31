import { describe, expect, it, vi } from "vitest";
import {
  TransactionReceiptNotFoundError,
  encodeAbiParameters,
  encodeEventTopics,
  erc20Abi,
  getAddress,
  parseAbi,
  type Address,
  type Hex,
  type Log,
} from "viem";
import { USDC_ADDRESS_BASE } from "../usdc";
import { baseLinkChain, type LinkChain } from "./chain";
import { linkNonce } from "./fingerprint";
import { LOG_RANGE, checkHash, resolveAttempt, type Expected } from "./verify";

const wallet = (byte: string) => getAddress(`0x${byte.repeat(20)}`);
const ANA = wallet("a1");
const BEA = wallet("be");
const MARIO = wallet("c3");
const OTHER = wallet("d4");
const HASH: Hex = `0x${"ab".repeat(32)}`;
const LINK: Expected = { id: "3yZe7dXkq9mPzRtVwB2nHs", address: MARIO, units: 20_000_000n };
const NONCE = linkNonce(LINK.id);

const USDC_EVENTS = parseAbi([
  "event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)",
  "event AuthorizationCanceled(address indexed authorizer, bytes32 indexed nonce)",
]);

const log = (topics: unknown, data: Hex, address: Address = USDC_ADDRESS_BASE) => ({ address, topics, data }) as Log;
const used = (authorizer: Address, nonce: Hex = NONCE, address?: Address) =>
  log(encodeEventTopics({ abi: USDC_EVENTS, eventName: "AuthorizationUsed", args: { authorizer, nonce } }), "0x", address);
const canceled = (authorizer: Address) =>
  log(encodeEventTopics({ abi: USDC_EVENTS, eventName: "AuthorizationCanceled", args: { authorizer, nonce: NONCE } }), "0x");
const transfer = (from: Address, to: Address = MARIO, units = LINK.units, address?: Address) =>
  log(encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }), encodeAbiParameters([{ type: "uint256" }], [units]), address);

/** Block 1000 is at second 2000, and each block takes 2 seconds. */
const timeOf = (block: bigint) => Number(block) * 2;

interface Scene {
  head?: bigint;
  used?: boolean;
  /** Where USDC logged the authorization. */
  usedAt?: bigint;
  logs?: Log[];
  status?: "success" | "reverted";
  noReceipt?: boolean;
}

function fakeChain({ head = 1100n, used = false, usedAt, logs = [], status = "success", noReceipt = false }: Scene) {
  return {
    head: vi.fn(async () => ({ number: head, timestamp: timeOf(head) })),
    authorizationUsed: vi.fn(async () => used),
    usedLogs: vi.fn(async (_wallet: Address, _nonce: Hex, from: bigint, to: bigint) =>
      usedAt !== undefined && from <= usedAt && usedAt <= to ? [{ txHash: HASH }] : [],
    ),
    receipt: vi.fn(async () => (noReceipt ? null : { status, blockNumber: usedAt ?? 1010n, logs })),
    timestampOf: vi.fn(async (block: bigint) => timeOf(block)),
  } satisfies LinkChain;
}

describe("checkHash", () => {
  const check = (scene: Scene, wallets: Address[] = [ANA]) => checkHash(fakeChain(scene), LINK, wallets, HASH);

  it("accepts the exact transfer, at its block's time", async () => {
    expect(await check({ usedAt: 1010n, logs: [used(ANA), transfer(ANA)] })).toEqual({ kind: "paid", txHash: HASH, paidAt: 2020 });
  });

  it("ignores address case", async () => {
    const lower = (a: Address) => a.toLowerCase() as Address;
    const logs = [used(ANA, NONCE, lower(USDC_ADDRESS_BASE)), transfer(ANA, MARIO, LINK.units, lower(USDC_ADDRESS_BASE))];
    const link = { ...LINK, address: lower(MARIO) };
    expect(await checkHash(fakeChain({ logs }), link, [lower(ANA)], HASH)).toMatchObject({ kind: "paid" });
  });

  it("is unseen without a receipt", async () => {
    expect(await check({ noReceipt: true })).toEqual({ kind: "unseen" });
  });

  it.each<[string, Scene]>([
    ["a larger amount", { logs: [used(ANA), transfer(ANA, MARIO, LINK.units + 1n)] }],
    ["a smaller amount", { logs: [used(ANA), transfer(ANA, MARIO, LINK.units - 1n)] }],
    ["another recipient", { logs: [used(ANA), transfer(ANA, OTHER)] }],
    ["another token's transfer", { logs: [used(ANA), transfer(ANA, MARIO, LINK.units, OTHER)] }],
    ["another contract's authorization", { logs: [used(ANA, NONCE, OTHER), transfer(ANA)] }],
    ["another nonce", { logs: [used(ANA, linkNonce("other")), transfer(ANA)] }],
    ["a wallet without an attempt", { logs: [used(BEA), transfer(BEA)] }],
    ["a reverted transaction", { status: "reverted", logs: [used(ANA), transfer(ANA)] }],
    ["an exact transfer without the link's authorization", { logs: [transfer(ANA)] }],
    ["an authorization without a transfer", { logs: [used(ANA)] }],
    ["a cancelled authorization beside an exact transfer", { logs: [canceled(ANA), transfer(ANA)] }],
    ["no logs", { logs: [] }],
  ])("rejects %s", async (_name, scene) => {
    expect(await check(scene)).toEqual({ kind: "mismatch" });
  });

  it("needs the authorization and the transfer from the same wallet", async () => {
    const crossed = [used(ANA), transfer(ANA, OTHER), used(BEA, linkNonce("other")), transfer(BEA)];
    expect(await check({ logs: crossed }, [ANA, BEA])).toEqual({ kind: "mismatch" });

    const second = [used(BEA, linkNonce("other")), transfer(BEA, OTHER), used(ANA), transfer(ANA)];
    expect(await check({ logs: second }, [BEA, ANA])).toMatchObject({ kind: "paid" });
  });

  it("does not let one transfer count for two links", async () => {
    const logs = [used(ANA, linkNonce("other")), transfer(ANA), used(ANA), transfer(ANA, ANA, 0n)];
    expect(await check({ logs })).toEqual({ kind: "mismatch" });
  });

  it("throws when the network fails", async () => {
    const chain = fakeChain({ logs: [used(ANA), transfer(ANA)] });
    chain.receipt.mockRejectedValueOnce(new Error("rpc"));
    await expect(checkHash(chain, LINK, [ANA], HASH)).rejects.toThrow("rpc");
    chain.timestampOf.mockRejectedValueOnce(new Error("rpc"));
    await expect(checkHash(chain, LINK, [ANA], HASH)).rejects.toThrow("rpc");
  });
});

describe("resolveAttempt", () => {
  // Blocks past 1300 are later than validBefore.
  const ATTEMPT = { wallet: ANA, fromBlock: 1000n, validBefore: 2600 };
  const WRONG = [used(ANA), transfer(ANA, OTHER)];
  const resolve = (chain: LinkChain) => resolveAttempt(chain, LINK, ATTEMPT);

  it("waits while an unused authorization can still run", async () => {
    expect(await resolve(fakeChain({ head: 1299n }))).toEqual({ kind: "pending" });
    expect(await resolve(fakeChain({ head: 1300n }))).toEqual({ kind: "pending" });
  });

  it("gives up on an unused authorization once the chain is past it", async () => {
    expect(await resolve(fakeChain({ head: 1301n }))).toEqual({ kind: "dead" });
  });

  it("reads the use at the block that gave the time", async () => {
    const chain = fakeChain({ head: 1234n });
    await resolve(chain);
    expect(chain.head).toHaveBeenCalledTimes(1);
    expect(chain.authorizationUsed).toHaveBeenCalledExactlyOnceWith(ANA, NONCE, 1234n);
  });

  it.each([1000n, 1009n, 1010n, 1100n, 1299n])("finds the payment by its logs at block %s", async (usedAt) => {
    const scene = { used: true, usedAt, logs: [used(ANA), transfer(ANA)] };
    const paid = { kind: "paid", txHash: HASH, paidAt: timeOf(usedAt) };
    expect(await resolve(fakeChain({ ...scene, head: 1299n }))).toEqual(paid);
    expect(await resolve(fakeChain({ ...scene, head: 90_000n }))).toEqual(paid);
  });

  it("searches every block once, within the range limit, up to the head", async () => {
    const chain = fakeChain({ used: true, head: 1234n });
    expect(await resolve(chain)).toEqual({ kind: "pending" });
    let next = 1000n;
    for (const [, , from, to] of chain.usedLogs.mock.calls) {
      expect(from).toBe(next);
      expect(to - from + 1n).toBeLessThanOrEqual(LOG_RANGE);
      next = to + 1n;
    }
    expect(next).toBe(1235n);
  });

  it("stops searching past validBefore", async () => {
    const chain = fakeChain({ used: true, head: 90_000n });
    expect(await resolve(chain)).toEqual({ kind: "dead" });
    const lastSearched = chain.usedLogs.mock.calls.at(-1)![3];
    expect(lastSearched).toBeGreaterThan(1300n);
    expect(lastSearched).toBeLessThanOrEqual(1300n + LOG_RANGE);
  });

  it.each<[string, Scene]>([
    ["used for something else", { used: true, usedAt: 1010n, logs: WRONG }],
    ["cancelled, or not found yet", { used: true }],
  ])("keeps a nonce %s pending until it expires", async (_name, scene) => {
    expect(await resolve(fakeChain({ ...scene, head: 1300n }))).toEqual({ kind: "pending" });
    expect(await resolve(fakeChain({ ...scene, head: 1301n }))).toEqual({ kind: "dead" });
  });

  it("is never dead while a found transaction has no receipt", async () => {
    expect(await resolve(fakeChain({ used: true, usedAt: 1010n, noReceipt: true, head: 90_000n }))).toEqual({ kind: "pending" });
  });

  it("is pending when the node is behind the attempt", async () => {
    expect(await resolve(fakeChain({ used: true, head: 999n }))).toEqual({ kind: "pending" });
  });

  it.each(["head", "authorizationUsed", "usedLogs", "receipt", "timestampOf"] as const)("throws when %s fails, even after expiry", async (method) => {
    const chain = fakeChain({ used: true, usedAt: 1010n, logs: WRONG, head: 90_000n });
    chain[method].mockRejectedValue(new Error("rpc"));
    await expect(resolve(chain)).rejects.toThrow("rpc");
  });
});

describe("baseLinkChain", () => {
  function setup() {
    const client = { getBlock: vi.fn(), readContract: vi.fn(), getLogs: vi.fn(), getTransactionReceipt: vi.fn() };
    return { client, chain: baseLinkChain(client as unknown as Parameters<typeof baseLinkChain>[0]) };
  }

  it("reads block times as seconds", async () => {
    const { client, chain } = setup();
    client.getBlock.mockResolvedValue({ number: 7n, timestamp: 14n });
    expect(await chain.head()).toEqual({ number: 7n, timestamp: 14 });
    expect(await chain.timestampOf(7n)).toBe(14);
    expect(client.getBlock).toHaveBeenLastCalledWith({ blockNumber: 7n });
  });

  it("reads the authorization at the given block", async () => {
    const { client, chain } = setup();
    client.readContract.mockResolvedValue(true);
    expect(await chain.authorizationUsed(ANA, NONCE, 7n)).toBe(true);
    expect(client.readContract).toHaveBeenCalledWith(
      expect.objectContaining({ address: USDC_ADDRESS_BASE, functionName: "authorizationState", args: [ANA, NONCE], blockNumber: 7n }),
    );
  });

  it("asks only for this wallet's and link's logs", async () => {
    const { client, chain } = setup();
    client.getLogs.mockResolvedValue([{ transactionHash: HASH }]);
    expect(await chain.usedLogs(ANA, NONCE, 5n, 9n)).toEqual([{ txHash: HASH }]);
    expect(client.getLogs).toHaveBeenCalledWith(
      expect.objectContaining({ address: USDC_ADDRESS_BASE, args: { authorizer: ANA, nonce: NONCE }, fromBlock: 5n, toBlock: 9n }),
    );
  });

  it("returns null only for a receipt that was not found", async () => {
    const { client, chain } = setup();
    client.getTransactionReceipt.mockRejectedValueOnce(new TransactionReceiptNotFoundError({ hash: HASH }));
    expect(await chain.receipt(HASH)).toBeNull();
    client.getTransactionReceipt.mockRejectedValueOnce(new Error("rpc"));
    await expect(chain.receipt(HASH)).rejects.toThrow("rpc");
  });
});
