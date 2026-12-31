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
import { checkHash, resolveAttempt, type Expected } from "./verify";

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
  /** The block that used the authorization; unused without it. */
  usedAt?: bigint;
  /** That block shows no event for it. */
  noEvent?: boolean;
  logs?: Log[];
  status?: "success" | "reverted";
  noReceipt?: boolean;
}

function fakeChain({ head = 1100n, usedAt, noEvent = false, logs = [], status = "success", noReceipt = false }: Scene) {
  return {
    head: vi.fn(async () => ({ number: head, timestamp: timeOf(head) })),
    authorizationUsed: vi.fn(async (_wallet: Address, _nonce: Hex, atBlock: bigint) => usedAt !== undefined && atBlock >= usedAt),
    usedLogs: vi.fn(async (_wallet: Address, _nonce: Hex, block: bigint) => (block === usedAt && !noEvent ? [{ txHash: HASH }] : [])),
    receipt: vi.fn(async (hash: Hex) => (noReceipt || hash !== HASH ? null : { status, blockNumber: usedAt ?? 1010n, logs })),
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

  it.each([1000n, 1001n, 1010n, 1150n, 1298n, 1299n])("finds the payment at block %s", async (usedAt) => {
    const scene = { usedAt, logs: [used(ANA), transfer(ANA)] };
    const paid = { kind: "paid", txHash: HASH, paidAt: timeOf(usedAt) };
    expect(await resolve(fakeChain({ ...scene, head: 1299n }))).toEqual(paid);
    expect(await resolve(fakeChain({ ...scene, head: 90_000n }))).toEqual(paid);
  });

  it("finds the payment when the first block is also the head", async () => {
    expect(await resolve(fakeChain({ usedAt: 1000n, head: 1000n, logs: [used(ANA), transfer(ANA)] }))).toMatchObject({ kind: "paid" });
  });

  it.each([1000n, 1001n, 2718n, 3999n, 4000n])("searches 3,000 blocks in at most 14 reads (block %s)", async (usedAt) => {
    const chain = fakeChain({ usedAt, head: 4000n, logs: [used(ANA), transfer(ANA)] });
    expect(await resolve(chain)).toMatchObject({ kind: "paid" });
    expect(chain.authorizationUsed.mock.calls.length).toBeLessThanOrEqual(14);
    expect(chain.usedLogs).toHaveBeenCalledExactlyOnceWith(ANA, NONCE, usedAt);
  });

  it.each<[string, Scene]>([
    ["used for something else", { usedAt: 1010n, logs: WRONG }],
    ["cancelled", { usedAt: 1010n, logs: [canceled(ANA)] }],
    ["used for something else before the attempt", { usedAt: 990n, logs: WRONG }],
    ["cancelled before the attempt", { usedAt: 990n, logs: [canceled(ANA)] }],
  ])("keeps a nonce %s pending until it expires", async (_name, scene) => {
    expect(await resolve(fakeChain({ ...scene, head: 1300n }))).toEqual({ kind: "pending" });
    expect(await resolve(fakeChain({ ...scene, head: 1301n }))).toEqual({ kind: "dead" });
  });

  it.each([1n, 990n, 999n])("finds a payment made before the attempt, at block %s", async (usedAt) => {
    const scene = { usedAt, logs: [used(ANA), transfer(ANA)] };
    const paid = { kind: "paid", txHash: HASH, paidAt: timeOf(usedAt) };
    expect(await resolve(fakeChain({ ...scene, head: 1200n }))).toEqual(paid);
    expect(await resolve(fakeChain({ ...scene, head: 90_000n }))).toEqual(paid);
  });

  it.each([990n, 1000n, 1010n])("throws when the block that used it (%s) shows no event", async (usedAt) => {
    await expect(resolve(fakeChain({ usedAt, noEvent: true, head: 1200n }))).rejects.toThrow("event is missing");
    await expect(resolve(fakeChain({ usedAt, noEvent: true, head: 90_000n }))).rejects.toThrow("event is missing");
  });

  it("looks back 10 days, and throws if it was already used by then", async () => {
    const late = { ...ATTEMPT, fromBlock: 5_000_000n };
    const scene = (usedAt: bigint) => fakeChain({ usedAt, head: 5_000_100n, logs: [used(ANA), transfer(ANA)] });
    expect(await resolveAttempt(scene(680_001n), LINK, late)).toMatchObject({ kind: "paid" });
    for (const usedAt of [680_000n, 600_000n]) {
      const chain = scene(usedAt);
      await expect(resolveAttempt(chain, LINK, late)).rejects.toThrow("too long ago");
      expect(chain.authorizationUsed).toHaveBeenLastCalledWith(ANA, NONCE, 680_000n);
    }
  });

  it("never looks before block 0", async () => {
    const chain = fakeChain({ usedAt: 0n, noEvent: true });
    await expect(resolve(chain)).rejects.toThrow("too long ago");
    expect(chain.authorizationUsed).toHaveBeenLastCalledWith(ANA, NONCE, 0n);
  });

  it("is never dead while a found transaction has no receipt", async () => {
    expect(await resolve(fakeChain({ usedAt: 1010n, noReceipt: true, head: 90_000n }))).toEqual({ kind: "pending" });
  });

  it("is pending when the node is behind the attempt", async () => {
    const chain = fakeChain({ usedAt: 990n, head: 999n });
    expect(await resolve(chain)).toEqual({ kind: "pending" });
    expect(chain.usedLogs).not.toHaveBeenCalled();
  });

  it.each(["head", "authorizationUsed", "usedLogs", "receipt"] as const)("throws when %s fails, even after expiry", async (method) => {
    const chain = fakeChain({ usedAt: 1010n, logs: WRONG, head: 90_000n });
    chain[method].mockRejectedValue(new Error("rpc"));
    await expect(resolve(chain)).rejects.toThrow("rpc");
  });

  it("throws when the network fails in the middle of the search", async () => {
    const chain = fakeChain({ usedAt: 1010n, logs: WRONG, head: 90_000n });
    chain.authorizationUsed.mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockRejectedValueOnce(new Error("rpc"));
    await expect(resolve(chain)).rejects.toThrow("rpc");
    expect(chain.authorizationUsed).toHaveBeenCalledTimes(3);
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

  it("finds this wallet's and link's events in one block, used or cancelled", async () => {
    const { client, chain } = setup();
    const event = (transactionHash: string, authorizer: string, nonce: Hex) => ({ transactionHash, args: { authorizer, nonce } });
    client.getLogs.mockResolvedValue([event("0x1", BEA, NONCE), event("0x2", ANA, linkNonce("other")), event(HASH, ANA.toLowerCase(), NONCE)]);
    expect(await chain.usedLogs(ANA, NONCE, 5n)).toEqual([{ txHash: HASH }]);
    const [query] = client.getLogs.mock.calls[0];
    expect(query).toMatchObject({ address: USDC_ADDRESS_BASE, fromBlock: 5n, toBlock: 5n });
    expect(query.events.map((e: { name: string }) => e.name)).toEqual(["AuthorizationUsed", "AuthorizationCanceled"]);
  });

  it("returns null only for a receipt that was not found", async () => {
    const { client, chain } = setup();
    client.getTransactionReceipt.mockRejectedValueOnce(new TransactionReceiptNotFoundError({ hash: HASH }));
    expect(await chain.receipt(HASH)).toBeNull();
    client.getTransactionReceipt.mockRejectedValueOnce(new Error("rpc"));
    await expect(chain.receipt(HASH)).rejects.toThrow("rpc");
  });
});
