import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  erc20Abi,
  parseAbi,
  recoverTypedDataAddress,
  type Address,
  type Hex,
  type Log,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { WouldRevert } from "../gas/client";
import { NotEnoughUsdcForGas, SigningFailed, SponsoredOutcomeUnknown, SponsorshipRefused } from "../gas/pimlico/sender";
import { InsufficientFundsForGas } from "../gas/pimlico/transport";
import { USDC_ADDRESS_BASE } from "../usdc";
import type { LinkChain } from "./chain";
import { LinkApiError } from "./client";
import { linkIdFor, linkNonce, type LinkFields } from "./fingerprint";
import { readPendingSend, savePendingSend, type PendingSend } from "./pending-send";
import { forgetTabSend, LinkSendError, sendLink, settlePendingSend, tabSend, type SendDeps } from "./send-link";

/** Throwaway key, made for each run. */
const account = privateKeyToAccount(generatePrivateKey());
const ANA = account.address;
const MARIO = "0x1111111111111111111111111111111111111111" as Address;
const OTHER = "0x2222222222222222222222222222222222222222" as Address;
const HASH: Hex = `0x${"ab".repeat(32)}`;

const fields: LinkFields = { address: MARIO, units: 20_050_000n, name: "José", salt: `0x${"cd".repeat(32)}` };
const link = { id: linkIdFor(fields), ...fields };
const NONCE = linkNonce(link.id);

const NOW = 2_000;
const TRANSFER_ABI = parseAbi([
  "function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)",
]);
const USED = parseAbi(["event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)"]);
const log = (topics: unknown, data: Hex) => ({ address: USDC_ADDRESS_BASE, topics, data }) as unknown as Log;
const paidLogs = (units = link.units, to: Address = MARIO) => [
  log(encodeEventTopics({ abi: USED, eventName: "AuthorizationUsed", args: { authorizer: ANA, nonce: NONCE } }), "0x"),
  log(encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from: ANA, to } }), encodeAbiParameters([{ type: "uint256" }], [units])),
];

function setup(overrides: Partial<SendDeps> = {}) {
  const steps: string[] = [];
  const data = new Map<string, string>();
  const step = <A extends unknown[], R>(name: string, run: (...args: A) => R) =>
    vi.fn((...args: A) => {
      steps.push(name);
      return run(...args);
    });
  const storage = {
    getItem: vi.fn((key: string) => data.get(key) ?? null),
    setItem: step("save", (key: string, value: string) => void data.set(key, value)),
    removeItem: step("clear", (key: string) => void data.delete(key)),
  };
  const chain = {
    head: vi.fn(async () => ({ number: 1_000n, timestamp: NOW })),
    authorizationUsed: vi.fn(async () => false),
    usedLogs: vi.fn(async (): Promise<{ txHash: Hex }[]> => []),
    receipt: vi.fn<LinkChain["receipt"]>(async () => ({ status: "success", blockNumber: 1_001n, logs: paidLogs() })),
    timestampOf: vi.fn(async () => 2_002),
  };
  const fakes = {
    attempt: step("attempt", async () => ({ validBefore: NOW + 600, fromBlock: 990n })),
    chain,
    sign: step("sign", (typedData: Parameters<SendDeps["sign"]>[0]) => account.signTypedData(typedData)),
    submit: step("submit", async (_data: Hex) => HASH),
    waitReceipt: step("receipt", async (_hash: Hex): Promise<unknown> => undefined),
    networkCost: vi.fn((): string | undefined => "free"),
    storage,
  };
  const deps = { ...fakes, ...overrides } as typeof fakes;
  return { deps, chain, steps, data, saved: () => readPendingSend({ ...storage, getItem: (key) => data.get(key) ?? null }, ANA, link.id) };
}

const failure = async (run: Promise<unknown>) => {
  const error = await run.then(() => "resolved", (e: unknown) => e);
  expect(error).toBeInstanceOf(LinkSendError);
  return error as LinkSendError;
};
const codeOf = async (run: Promise<unknown>) => (await failure(run)).code;
const never = () => new Promise<never>(() => {});
const rejection = () => Object.assign(new Error("The user rejected the request."), { code: 4001 });

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  // Each test is another tab.
  forgetTabSend(ANA, link.id);
});
afterEach(() => void vi.restoreAllMocks());

describe("a send that works", () => {
  it("goes in order and ends paid, at the block's time", async () => {
    const { deps, steps, saved } = setup();
    expect(await sendLink(link, ANA, deps)).toEqual({ kind: "paid", txHash: HASH, paidAt: 2_002 });
    expect(steps).toEqual(["attempt", "sign", "save", "submit", "save", "receipt", "clear"]);
    expect(deps.attempt).toHaveBeenCalledWith(link.id, ANA);
    expect(saved()).toBeNull();
  });

  it("sends to a link with a note, and not if the note was changed", async () => {
    const noted = { ...fields, note: "Cena" };
    const id = linkIdFor(noted);
    forgetTabSend(ANA, id);
    const altered = setup();
    expect(await codeOf(sendLink({ id, ...noted, note: "Renta" }, ANA, altered.deps))).toBe("changed");
    expect(altered.deps.sign).not.toHaveBeenCalled();

    const { deps } = setup();
    await sendLink({ id, ...noted }, ANA, deps);
    expect(deps.submit).toHaveBeenCalledOnce();
  });

  it("signs and sends the link's own address and amount, whatever the server says", async () => {
    const { deps } = setup({ attempt: async () => ({ validBefore: NOW + 600, fromBlock: 990n, address: OTHER, units: "500000000" }) });
    await sendLink(link, ANA, deps);

    const { args } = decodeFunctionData({ abi: TRANSFER_ABI, data: deps.submit.mock.calls[0][0] });
    expect(args.slice(0, 6)).toEqual([ANA, MARIO, 20_050_000n, 0n, 2_600n, NONCE]);
    // Built by hand, so it checks what USDC on Base will.
    const signer = await recoverTypedDataAddress({
      domain: { name: "USD Coin", version: "2", chainId: 8453, verifyingContract: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
      types: {
        TransferWithAuthorization: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "validAfter", type: "uint256" },
          { name: "validBefore", type: "uint256" },
          { name: "nonce", type: "bytes32" },
        ],
      },
      primaryType: "TransferWithAuthorization",
      message: { from: ANA, to: MARIO, value: 20_050_000n, validAfter: 0n, validBefore: 2_600n, nonce: NONCE },
      signature: args[6],
    });
    expect(signer).toBe(ANA);
  });

  it("saves what it takes to find the transfer, without the signature", async () => {
    const { deps, data, saved } = setup({ waitReceipt: vi.fn(async () => Promise.reject(new Error("timeout"))) });
    let before: PendingSend | null = null;
    deps.submit.mockImplementation(async () => {
      before = saved();
      return HASH;
    });
    await sendLink(link, ANA, deps);

    const pending = { id: link.id, wallet: ANA, address: MARIO, units: "20050000", name: "José", fromBlock: "990", validBefore: 2_600 };
    expect(before).toEqual(pending);
    expect(saved()).toEqual({ ...pending, txHash: HASH, networkCost: "free" });
    const { args } = decodeFunctionData({ abi: TRANSFER_ABI, data: deps.submit.mock.calls[0][0] });
    expect([...data.values()].join()).not.toContain(args[6].slice(2));
  });

  it("stays paid when the hash can't be saved or the saved send can't be cleared", async () => {
    const { deps } = setup();
    let saves = 0;
    const setItem = deps.storage.setItem.getMockImplementation()!;
    deps.storage.setItem.mockImplementation((key, value) => {
      if (++saves === 2) throw new Error("full");
      setItem(key, value);
    });
    deps.storage.removeItem.mockImplementation(() => { throw new Error("blocked"); });
    expect(await sendLink(link, ANA, deps)).toMatchObject({ kind: "paid" });
    expect(saves).toBe(2);
  });
});

describe("nothing was sent", () => {
  const stops = async (code: string, overrides: Partial<SendDeps>, { signed = false, to = link, from = ANA as Address } = {}) => {
    const { deps, data } = setup(overrides);
    expect(await codeOf(sendLink(to, from, deps))).toBe(code);
    if (!signed) expect(deps.sign).not.toHaveBeenCalled();
    expect(deps.submit).not.toHaveBeenCalled();
    expect(data.size).toBe(0);
    return deps;
  };

  it.each([
    ["closed", "closed"],
    ["own-link", "own-link"],
    ["tampered", "changed"],
    ["network", "not-started"],
    ["rate-limited", "not-started"],
    ["unavailable", "not-started"],
    ["blocked", "not-started"],
  ])("when the attempt answers %s: %s", async (answer, code) => {
    await stops(code, { attempt: async () => Promise.reject(new LinkApiError(answer)) });
  });

  it("when the attempt fails in another way, keeping the cause", async () => {
    const cause = new Error("boom");
    const { deps } = setup({ attempt: async () => Promise.reject(cause) });
    expect(await failure(sendLink(link, ANA, deps))).toMatchObject({ code: "not-started", cause });
  });

  it.each([
    ["address", { address: OTHER }],
    ["amount", { units: 500_000_000n }],
    ["name", { name: "Ana" }],
  ])("when the %s doesn't match the id", async (_, changed) => {
    await stops("changed", {}, { to: { ...link, ...changed } });
  });

  it("when the link is the wallet's own, without asking the server", async () => {
    const deps = await stops("own-link", {}, { from: MARIO.toLowerCase() as Address });
    expect(deps.attempt).not.toHaveBeenCalled();
  });

  it.each([
    ["over 15 minutes away", NOW + 901],
    ["already past", NOW],
    ["not a whole number", NOW + 0.5],
  ])("when the expiry is %s", async (_, validBefore) => {
    await stops("not-started", { attempt: async () => ({ validBefore, fromBlock: 990n }) });
  });

  it("takes an expiry 15 minutes away by the network's clock, not the phone's", async () => {
    const { deps } = setup({ attempt: async () => ({ validBefore: NOW + 900, fromBlock: 990n }) });
    expect(await sendLink(link, ANA, deps)).toMatchObject({ kind: "paid" });
  });

  it("when the network's time can't be read", async () => {
    const { chain } = setup();
    await stops("not-started", { chain: { ...chain, head: async () => Promise.reject(new Error("offline")) } });
  });

  it("when the person rejects the signature", async () => {
    await stops("rejected", { sign: vi.fn(async () => Promise.reject(rejection())) }, { signed: true });
  });

  it("when the wallet can't sign", async () => {
    await stops("not-started", { sign: vi.fn(async () => Promise.reject(new Error("Disconnected"))) }, { signed: true });
  });

  it("when the expiry passed while signing", async () => {
    const { deps, chain } = setup();
    chain.head.mockResolvedValueOnce({ number: 1_000n, timestamp: NOW }).mockResolvedValueOnce({ number: 1_300n, timestamp: NOW + 600 });
    await stops("not-started", { chain }, { signed: true });
    expect(deps.submit).not.toHaveBeenCalled();
  });

  it("when the network's time can't be read after signing", async () => {
    const { chain } = setup();
    chain.head.mockResolvedValueOnce({ number: 1_000n, timestamp: NOW }).mockRejectedValueOnce(new Error("offline"));
    await stops("not-started", { chain }, { signed: true });
  });

  it("when storage is full", async () => {
    const { deps } = setup();
    deps.storage.setItem.mockImplementation(() => { throw new Error("QuotaExceededError"); });
    await stops("not-started", { storage: deps.storage }, { signed: true });
  });

  it("when storage is blocked", async () => {
    const { deps } = setup();
    deps.storage.getItem.mockImplementation(() => { throw new Error("SecurityError"); });
    await stops("not-started", { storage: deps.storage });
  });
});

describe("after handing it to the wallet", () => {
  const refusals: [string, () => Error][] = [
    ["not enough USDC", () => new InsufficientFundsForGas({ cause: new NotEnoughUsdcForGas(9n) })],
    ["a refused sponsorship", () => new Error("wrapped", { cause: new InsufficientFundsForGas({ cause: new SponsorshipRefused("no") }) })],
  ];

  it.each(refusals)("says the gas isn't covered after %s, and forgets the send", async (_, error) => {
    const { deps, saved } = setup({ submit: vi.fn(async () => Promise.reject(error())) });
    expect(await codeOf(sendLink(link, ANA, deps))).toBe("uncovered");
    expect(saved()).toBeNull();
  });

  /** As viem and the transport wrap them. */
  const wrapped = (cause: unknown) => new Error("wrapped", { cause });
  const refusedDelegation = (cause: unknown) => wrapped(new InsufficientFundsForGas({ cause: new SponsorshipRefused("x", { cause: new SigningFailed(cause) }) }));
  const unsent: [string, string, () => Error][] = [
    ["rejected", "the operation's signature is rejected", () => wrapped(new SigningFailed(rejection()))],
    ["rejected", "the delegation is rejected", () => refusedDelegation(rejection())],
    ["not-started", "the operation can't be signed", () => wrapped(new SigningFailed(new Error("Disconnected")))],
    ["not-started", "the delegation can't be signed", () => refusedDelegation(new Error("Disconnected"))],
    ["not-started", "the transfer would revert", () => wrapped(new WouldRevert({ cause: new Error("execution reverted") }))],
  ];

  it.each(unsent)("is %s when %s, and forgets the send", async (code, _, error) => {
    const { deps, saved } = setup({ submit: vi.fn(async () => Promise.reject(error())) });
    expect(await codeOf(sendLink(link, ANA, deps))).toBe(code);
    expect(saved()).toBeNull();
  });

  it.each(unsent)("isn't %s but unknown when %s and the authorization was used", async (_, __, error) => {
    const { deps, chain, saved } = setup({ submit: vi.fn(async () => Promise.reject(error())) });
    chain.authorizationUsed.mockResolvedValue(true);
    expect(await sendLink(link, ANA, deps)).toEqual({ kind: "unknown" });
    expect(saved()).not.toBeNull();
  });

  it("logs the innermost error's class, never its message", async () => {
    class Timeout extends Error { override name = "TimeoutError"; }
    const { deps } = setup({ submit: async () => Promise.reject(wrapped(wrapped(new Timeout(`failed for ${ANA}`)))) });
    await sendLink(link, ANA, deps);
    expect(vi.mocked(console.error).mock.calls).toEqual([[JSON.stringify({ tag: "links", event: "send_unknown", link: link.id.slice(0, 6), error: "TimeoutError" })]]);
  });

  it("keeps the hash when the network cost can't be read", async () => {
    const { deps, saved } = setup({ networkCost: () => { throw new Error("boom"); }, waitReceipt: async () => Promise.reject(new Error("timeout")) });
    expect(await sendLink(link, ANA, deps)).toEqual({ kind: "unknown" });
    expect(saved()).toMatchObject({ txHash: HASH });
  });

  it("keeps the cause of uncovered gas, for its message", async () => {
    const cause = new InsufficientFundsForGas({ cause: new NotEnoughUsdcForGas(9n) });
    const { deps } = setup({ submit: async () => Promise.reject(cause) });
    expect((await failure(sendLink(link, ANA, deps))).cause).toBe(cause);
  });

  it.each([
    ["was already used, as from another device", async () => true],
    ["can't be checked", async () => Promise.reject(new Error("offline"))],
  ])("doesn't know if gas was refused but the authorization %s", async (_, authorizationUsed) => {
    const { deps, chain, saved } = setup({ submit: async () => Promise.reject(refusals[1][1]()) });
    expect(await sendLink(link, ANA, { ...deps, chain: { ...chain, authorizationUsed } })).toEqual({ kind: "unknown" });
    expect(saved()).not.toBeNull();
  });

  it.each([
    ["the operation's outcome is unknown", () => new SponsoredOutcomeUnknown(HASH)],
    // Privy's modal can retry after a broadcast that timed out, and then report either of these.
    ["the wallet's own ETH send says rejected", () => new Error("wrapped", { cause: rejection() })],
    ["the wallet's own ETH falls short", () => new InsufficientFundsForGas({ cause: new Error("insufficient funds for gas * price + value") })],
    ["anything else fails", () => new Error("fetch failed")],
  ])("doesn't know when %s, and keeps the send", async (_, error) => {
    const { deps, saved } = setup({ submit: vi.fn(async () => Promise.reject(error())) });
    expect(await sendLink(link, ANA, deps)).toEqual({ kind: "unknown" });
    expect(saved()).toMatchObject({ id: link.id });
  });

  const receipt = (value: Awaited<ReturnType<LinkChain["receipt"]>>) => async () => value;
  it.each<[string, Partial<LinkChain>]>([
    ["reverted", { receipt: receipt({ status: "reverted", blockNumber: 1n, logs: [] }) }],
    ["has another amount", { receipt: receipt({ status: "success", blockNumber: 1n, logs: paidLogs(1n) }) }],
    ["has another recipient", { receipt: receipt({ status: "success", blockNumber: 1n, logs: paidLogs(link.units, OTHER) }) }],
    ["isn't seen", { receipt: receipt(null) }],
    ["can't be read", { receipt: async () => Promise.reject(new Error("offline")) }],
    ["has no block time", { timestampOf: async () => Promise.reject(new Error("offline")) }],
  ])("doesn't know when the receipt %s, and keeps the send", async (_, broken) => {
    const { deps, chain, saved } = setup();
    expect(await sendLink(link, ANA, { ...deps, chain: { ...chain, ...broken } })).toEqual({ kind: "unknown" });
    expect(saved()).toMatchObject({ txHash: HASH });
  });
});

describe("never twice", () => {
  const pending: PendingSend = { id: link.id, wallet: ANA, address: MARIO, units: "20050000", name: "José", fromBlock: "990", validBefore: 2_600 };

  it("stops at a saved send, before asking the server", async () => {
    const { deps, saved } = setup();
    savePendingSend(deps.storage, ANA, link.id, pending);
    expect(await codeOf(sendLink(link, ANA.toLowerCase() as Address, deps))).toBe("already-sending");
    expect(deps.attempt).not.toHaveBeenCalled();
    expect(deps.sign).not.toHaveBeenCalled();
    expect(saved()).toEqual(pending);
  });

  it("doesn't stop another wallet", async () => {
    const { deps } = setup();
    savePendingSend(deps.storage, OTHER, link.id, { ...pending, wallet: OTHER });
    expect(await sendLink(link, ANA, deps)).toMatchObject({ kind: "paid" });
  });

  it("runs a double tap once", async () => {
    const { deps } = setup();
    const first = sendLink(link, ANA, deps);
    expect(await codeOf(sendLink(link, ANA.toLowerCase() as Address, deps))).toBe("already-sending");
    expect(await first).toMatchObject({ kind: "paid" });
    for (const call of [deps.attempt, deps.sign, deps.submit]) expect(call).toHaveBeenCalledTimes(1);
  });

  it("stops when another tab saved a send while this one was signing", async () => {
    const { deps, saved } = setup();
    deps.sign.mockImplementation(async (typedData) => {
      savePendingSend(deps.storage, ANA, link.id, { ...pending, txHash: HASH });
      return account.signTypedData(typedData);
    });
    expect(await codeOf(sendLink(link, ANA, deps))).toBe("already-sending");
    expect(deps.submit).not.toHaveBeenCalled();
    expect(saved()).toEqual({ ...pending, txHash: HASH });
  });

  it("can start again after a failure", async () => {
    const { deps } = setup();
    deps.attempt.mockRejectedValueOnce(new LinkApiError("network"));
    expect(await codeOf(sendLink(link, ANA, deps))).toBe("not-started");
    expect(await sendLink(link, ANA, deps)).toMatchObject({ kind: "paid" });
  });
});

describe("what the tab remembers, without storage", () => {
  const unknown = { waitReceipt: async () => Promise.reject(new Error("timeout")) };

  it("the paid result", async () => {
    const { deps } = setup();
    const result = await sendLink(link, ANA, deps);
    expect(tabSend(ANA, link.id)).toMatchObject({ result, send: { txHash: HASH, networkCost: "free" } });
  });

  it("that it moved nothing, before or after the wallet", async () => {
    const before = setup({ attempt: async () => Promise.reject(new LinkApiError("network")) });
    await codeOf(sendLink(link, ANA, before.deps));
    expect(tabSend(ANA, link.id)).toEqual({ send: null, result: "unsent" });
    const after = setup({ submit: vi.fn(async () => Promise.reject(new SigningFailed(rejection()))) });
    await codeOf(sendLink(link, ANA, after.deps));
    expect(tabSend(ANA, link.id)).toMatchObject({ send: { id: link.id }, result: "unsent" });
  });

  it("a send without a result, and doesn't repeat it when its saved copy is gone", async () => {
    const { deps, data, chain } = setup(unknown);
    await sendLink(link, ANA, deps);
    data.clear();
    const error = await failure(sendLink(link, ANA, setup().deps));
    expect(error).toMatchObject({ code: "already-sending", saved: { txHash: HASH } });
    forgetTabSend(ANA, link.id);
    expect(await sendLink(link, ANA, { ...setup().deps, chain })).toMatchObject({ kind: "paid" });
  });

  it("nothing about a send another tab saved, but hands it over", async () => {
    const { deps } = setup();
    const other: PendingSend = { id: link.id, wallet: ANA, address: MARIO, units: "20050000", name: "José", fromBlock: "990", validBefore: 2_600 };
    savePendingSend(deps.storage, ANA, link.id, other);
    expect((await failure(sendLink(link, ANA, deps))).saved).toEqual(other);
    expect(tabSend(ANA, link.id)).toBeNull();
  });

  it("isn't forgotten while it runs", async () => {
    const { deps } = setup();
    const run = sendLink(link, ANA, deps);
    forgetTabSend(ANA, link.id);
    expect(tabSend(ANA, link.id)).not.toBeNull();
    await run;
  });
});

describe("settlePendingSend", () => {
  const pending: PendingSend = { id: link.id, wallet: ANA, address: MARIO, units: "20050000", name: "José", fromBlock: "990", validBefore: 2_600 };

  it("finds the transfer without its hash", async () => {
    const { chain } = setup();
    chain.authorizationUsed.mockImplementation((async (_w: Address, _n: Hex, block: bigint) => block >= 995n) as never);
    chain.usedLogs.mockResolvedValue([{ txHash: HASH }]);
    expect(await settlePendingSend(pending, chain)).toEqual({ kind: "paid", txHash: HASH, paidAt: 2_002 });
    expect(chain.usedLogs).toHaveBeenCalledWith(ANA, NONCE, 995n);
  });

  it("looks at its hash first, with no search", async () => {
    const { chain } = setup();
    expect(await settlePendingSend({ ...pending, txHash: HASH }, chain)).toEqual({ kind: "paid", txHash: HASH, paidAt: 2_002 });
    expect(chain.authorizationUsed).not.toHaveBeenCalled();
  });

  it.each<[string, LinkChain["receipt"]]>([
    ["isn't known yet", async () => null],
    ["reverted", async () => ({ status: "reverted", blockNumber: 1_001n, logs: [] })],
    ["moved something else", async () => ({ status: "success", blockNumber: 1_001n, logs: paidLogs(1n) })],
    ["can't be read", async () => Promise.reject(new Error("offline"))],
  ])("goes on as without a hash when it %s: that never means it wasn't sent", async (_, receipt) => {
    const { chain } = setup();
    chain.receipt.mockImplementation(receipt);
    expect(await settlePendingSend({ ...pending, txHash: HASH }, chain)).toEqual({ kind: "pending" });
    expect(chain.authorizationUsed).toHaveBeenCalledTimes(1);
  });

  it("waits until the network's time passes the expiry", async () => {
    const { chain } = setup();
    expect(await settlePendingSend(pending, chain)).toEqual({ kind: "pending" });
    chain.head.mockResolvedValue({ number: 2_000n, timestamp: 2_601 });
    expect(await settlePendingSend(pending, chain)).toEqual({ kind: "dead" });
  });

  it("throws when the network can't be read: we don't know", async () => {
    const { chain } = setup();
    chain.head.mockRejectedValue(new Error("offline"));
    await expect(settlePendingSend(pending, chain)).rejects.toThrow("offline");
  });
});
