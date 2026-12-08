import { describe, expect, it, vi } from "vitest";
import { getAddress, parseEther } from "viem";
import type { Address } from "viem";
import type { IntentsToken } from "../networks";
import { ethGasReserve, type OwnWalletBalance } from "./balances";
import { OWN_WALLET_TOKENS } from "./config";
import { checkReturnAddress, executeReturn, runReturn, type RunReturnDeps } from "./return";
import { isLeftover } from "./conversions";
import { NotEnoughUsdcForGas } from "@/lib/gas/pimlico/sender";

const ETH_GAS_RESERVE = ethGasReserve("arb");

const owner = getAddress("0x1111111111111111111111111111111111111111");
const eoa = "0x2222222222222222222222222222222222222222";
const usdcArb = OWN_WALLET_TOKENS.arb[0].address!;
const listed: IntentsToken = {
  assetId: "x",
  decimals: 6,
  blockchain: "arb",
  symbol: "FOO",
  price: 1,
  contractAddress: "0x3333333333333333333333333333333333333333",
};

describe("checkReturnAddress", () => {
  it("refuses empty and invalid input", () => {
    expect(checkReturnAddress("  ", "arb", owner, [])).toEqual({ ok: false, reason: "empty" });
    expect(checkReturnAddress("0x123", "arb", owner, [])).toEqual({ ok: false, reason: "invalid" });
  });

  it("refuses the owner in any capitalization", () => {
    expect(checkReturnAddress(owner.toLowerCase(), "arb", owner, [])).toEqual({ ok: false, reason: "own" });
  });

  it("refuses the network's USDC contract even with an empty Aurora list", () => {
    expect(checkReturnAddress(usdcArb, "arb", owner, [])).toEqual({ ok: false, reason: "token_contract" });
    expect(checkReturnAddress(usdcArb.toLowerCase(), "arb", owner, [])).toEqual({ ok: false, reason: "token_contract" });
  });

  it("refuses a contract listed by Aurora", () => {
    expect(checkReturnAddress(listed.contractAddress!, "arb", owner, [listed])).toEqual({ ok: false, reason: "token_contract" });
  });

  it("accepts an EOA and returns it checksummed", () => {
    expect(checkReturnAddress(` ${eoa.toLowerCase()} `, "arb", owner, [listed])).toEqual({ ok: true, to: getAddress(eoa) });
  });
});

describe("executeReturn", () => {
  const to = getAddress(eoa) as Address;
  const usdc: OwnWalletBalance = { network: "arb", token: OWN_WALLET_TOKENS.arb[0], amount: 5_000_000n };
  const eth: OwnWalletBalance = { network: "arb", token: OWN_WALLET_TOKENS.arb[2], amount: parseEther("0.001") };

  it("sends the whole token balance and waits for the receipt", async () => {
    const transfer = vi.fn(async () => "0xabc" as const);
    const waitForReceipt = vi.fn(async () => ({ status: "success" as const }));
    await expect(executeReturn(usdc, to, { transfer, waitForReceipt })).resolves.toEqual({ hash: "0xabc" });
    expect(transfer).toHaveBeenCalledWith(to, 5_000_000n);
    expect(waitForReceipt).toHaveBeenCalledWith({ hash: "0xabc" });
  });

  it("keeps the gas reserve when sending ETH", async () => {
    const transfer = vi.fn(async () => "0xabc" as const);
    await executeReturn(eth, to, { transfer, waitForReceipt: async () => ({ status: "success" }) });
    expect(transfer).toHaveBeenCalledWith(to, eth.amount - ETH_GAS_RESERVE);
  });

  it("keeps Ethereum's larger reserve there", async () => {
    const transfer = vi.fn(async () => "0xabc" as const);
    const mainnetEth: OwnWalletBalance = { network: "eth", token: OWN_WALLET_TOKENS.eth[2], amount: parseEther("0.01") };
    await executeReturn(mainnetEth, to, { transfer, waitForReceipt: async () => ({ status: "success" }) });
    expect(transfer).toHaveBeenCalledWith(to, parseEther("0.008"));
  });

  it("refuses ETH that doesn't cover the reserve", async () => {
    const transfer = vi.fn();
    await expect(
      executeReturn({ ...eth, amount: ETH_GAS_RESERVE }, to, { transfer, waitForReceipt: vi.fn() }),
    ).rejects.toThrow();
    expect(transfer).not.toHaveBeenCalled();
  });

  it("throws on a reverted receipt", async () => {
    await expect(
      executeReturn(usdc, to, { transfer: async () => "0xabc", waitForReceipt: async () => ({ status: "reverted" }) }),
    ).rejects.toThrow();
  });
});

describe("runReturn", () => {
  const usdc = OWN_WALLET_TOKENS.arb[0];
  const HASH = `0x${"cd".repeat(32)}` as const;
  const fresh: OwnWalletBalance = { network: "arb", token: usdc, amount: 10_000_000n };

  function setup(overrides: Partial<RunReturnDeps> = {}, transfer = vi.fn(async () => HASH)) {
    const deps: RunReturnDeps = {
      input: eoa,
      network: "arb",
      token: usdc,
      owner,
      tokens: [],
      signer: vi.fn(async () => ({
        transfer,
        waitForReceipt: async () => ({ status: "success" as const }),
        readBalance: async () => fresh,
      })),
      ...overrides,
    };
    return { deps, transfer };
  }
  const short = () => new Error("wrapped", { cause: new NotEnoughUsdcForGas(100_000n) });

  it("records the balance left after the return, capped against a stale read", async () => {
    const memory = () => {
      const data = new Map<string, string>();
      return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    };
    // Held back 120_000 for gas, which took 20_000: 100_000 stayed.
    const storage = memory();
    let amount = 10_000_000n;
    let calls = 0;
    const transfer = vi.fn(async () => {
      if (calls++ === 0) throw short();
      amount = 100_000n;
      return HASH;
    });
    const { deps } = setup({
      storage,
      signer: vi.fn(async () => ({ transfer, waitForReceipt: async () => ({ status: "success" as const }), readBalance: async () => ({ ...fresh, amount }) })),
    });
    await runReturn(deps);
    expect(isLeftover(storage, owner, { ...fresh, amount: 100_000n })).toBe(true);
    expect(isLeftover(storage, owner, { ...fresh, amount: 100_001n })).toBe(false);

    // The whole balance left, but the read after still shows it: nothing is recorded as ours.
    const staleStorage = memory();
    await runReturn(setup({ storage: staleStorage }).deps);
    expect(isLeftover(staleStorage, owner, { ...fresh, amount: 1n })).toBe(false);
  });

  it("sends the whole fresh balance to the validated address", async () => {
    const { deps, transfer } = setup();
    await expect(runReturn(deps)).resolves.toEqual({ ok: true, hash: HASH, to: getAddress(eoa), amount: 10_000_000n });
    expect(transfer).toHaveBeenCalledWith(getAddress(eoa), 10_000_000n);
  });

  it("never reaches the wallet with an invalid destination", async () => {
    for (const input of ["", "0x123", owner, usdcArb]) {
      const { deps, transfer } = setup({ input });
      await expect(runReturn(deps)).resolves.toMatchObject({ ok: false });
      expect(deps.signer).not.toHaveBeenCalled();
      expect(transfer).not.toHaveBeenCalled();
    }
  });

  it("retries once holding back the gas the token pays", async () => {
    const transfer = vi.fn().mockRejectedValueOnce(short()).mockResolvedValueOnce(HASH);
    const { deps } = setup({}, transfer);
    // The 100_000 asked for, plus the 10% margin.
    await expect(runReturn(deps)).resolves.toMatchObject({ ok: true, amount: 10_000_000n - 110_000n });
    expect(transfer).toHaveBeenCalledTimes(2);
    expect(transfer).toHaveBeenLastCalledWith(getAddress(eoa), 10_000_000n - 110_000n);
  });

  it("holds back the higher gas the real operation asks for on the retry", async () => {
    const higher = new Error("wrapped", { cause: new NotEnoughUsdcForGas(120_000n) });
    const transfer = vi.fn().mockRejectedValueOnce(short()).mockRejectedValueOnce(higher).mockResolvedValueOnce(HASH);
    const { deps } = setup({}, transfer);
    await expect(runReturn(deps)).resolves.toMatchObject({ ok: true, amount: 10_000_000n - 132_000n });
    expect(transfer).toHaveBeenCalledTimes(3);
  });

  it("gives up when the gas asked for stops growing", async () => {

    const err = short();
    const transfer = vi.fn().mockRejectedValue(err);
    const { deps } = setup({}, transfer);
    await expect(runReturn(deps)).rejects.toBe(err);
    expect(transfer).toHaveBeenCalledTimes(2);
  });

  it("does not retry other failures", async () => {
    const transfer = vi.fn().mockRejectedValue(new Error("user rejected"));
    const { deps } = setup({}, transfer);
    await expect(runReturn(deps)).rejects.toThrow("user rejected");
    expect(transfer).toHaveBeenCalledTimes(1);
  });

  it("refuses when nothing would be left to send", async () => {
    const empty = setup({
      signer: async () => ({ transfer: vi.fn(), waitForReceipt: vi.fn(), readBalance: async () => undefined }),
    });
    await expect(runReturn(empty.deps)).rejects.toMatchObject({ code: "balance" });

    // The gas to hold back eats the whole balance: the shortfall is reported, not a zero send.
    const err = new Error("wrapped", { cause: new NotEnoughUsdcForGas(10_000_000n) });
    const transfer = vi.fn().mockRejectedValue(err);
    const { deps } = setup({}, transfer);
    await expect(runReturn(deps)).rejects.toBe(err);
    expect(transfer).toHaveBeenCalledTimes(1);
  });
});
