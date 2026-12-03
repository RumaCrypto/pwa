import { describe, expect, it, vi } from "vitest";
import { getAddress, parseEther } from "viem";
import type { Address } from "viem";
import type { IntentsToken } from "../networks";
import { ETH_GAS_RESERVE, type OwnWalletBalance } from "./balances";
import { OWN_WALLET_TOKENS } from "./config";
import { checkReturnAddress, executeReturn } from "./return";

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
