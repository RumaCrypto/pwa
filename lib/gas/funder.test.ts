import { describe, expect, it, vi } from "vitest";
import type { Address, Hex } from "viem";
import { createFunder, readEthUsdPrice } from "./funder";

const NOW = 1_800_000_000;
const priceClient = (answer: bigint, updatedAt: number) => ({
  readContract: vi.fn(async () => [1n, answer, 0n, BigInt(updatedAt), 1n] as const),
});

describe("readEthUsdPrice", () => {
  it("returns Chainlink's answer when it is fresh", async () => {
    expect(await readEthUsdPrice(priceClient(166765000000n, NOW - 900) as never, NOW)).toBe(166765000000n);
  });

  it("refuses a price more than an hour old", async () => {
    await expect(readEthUsdPrice(priceClient(166765000000n, NOW - 3601) as never, NOW)).rejects.toThrow();
  });

  it("refuses a zero price", async () => {
    await expect(readEthUsdPrice(priceClient(0n, NOW - 10) as never, NOW)).rejects.toThrow();
  });
});

describe("createFunder", () => {
  const TO = "0x65a1501669943F82A8FFf66AE419CBfF03934ba5" as Address;
  const make = (status: "success" | "reverted" = "success") => {
    const privy = {
      getAddress: vi.fn(async () => "0x0000000000000000000000000000000000000001" as Address),
      sendTransaction: vi.fn(async () => "0xfeed" as Hex),
    };
    const client = {
      getBalance: vi.fn(async () => 5n),
      waitForTransactionReceipt: vi.fn(async () => ({ status })),
    };
    return { privy, client, funder: createFunder({ walletId: "w1", privy, client: client as never }) };
  };

  it("sends from the server wallet and waits for that transaction's receipt", async () => {
    const { privy, client, funder } = make();
    expect(await funder.send(TO, 5n)).toBe("0xfeed");
    expect(privy.sendTransaction).toHaveBeenCalledWith("w1", { to: TO, value: 5n });
    expect(client.waitForTransactionReceipt).toHaveBeenCalledWith(expect.objectContaining({ hash: "0xfeed" }));
  });

  it("throws when the top-up reverts", async () => {
    const { funder } = make("reverted");
    await expect(funder.send(TO, 5n)).rejects.toThrow();
  });

  it("looks up the server wallet's address once", async () => {
    const { privy, funder } = make();
    await funder.address();
    await funder.balance();
    expect(privy.getAddress).toHaveBeenCalledTimes(1);
  });
});
