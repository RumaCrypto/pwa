import { describe, expect, it, vi } from "vitest";
import { WaitForTransactionReceiptTimeoutError, decodeFunctionData, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { TRANSFER_WITH_AUTHORIZATION_TYPES, USDC_EIP712_DOMAIN, buildAuthorization, type TransferAuthorization } from "./charge";
import { createFunder, readEthUsdPrice } from "./funder";
import { USDC_ADDRESS_BASE } from "@/lib/usdc";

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
  const make = (status: "success" | "reverted" | "timeout" = "success") => {
    const privy = {
      getAddress: vi.fn(async () => "0x0000000000000000000000000000000000000001" as Address),
      sendTransaction: vi.fn(async () => "0xfeed" as Hex),
    };
    const client = {
      getBalance: vi.fn(async () => 5n),
      readContract: vi.fn(async () => 0n as unknown),
      call: vi.fn(async () => ({ data: "0x" })),
      waitForTransactionReceipt: vi.fn(async () => {
        if (status === "timeout") throw new WaitForTransactionReceiptTimeoutError({ hash: "0xfeed" });
        return { status };
      }),
    };
    return { privy, client, funder: createFunder({ walletId: "w1", privy, client: client as never }) };
  };

  it("broadcasts from the server wallet without waiting for the receipt", async () => {
    const { privy, client, funder } = make();
    expect(await funder.broadcast(TO, 5n)).toBe("0xfeed");
    expect(privy.sendTransaction).toHaveBeenCalledWith("w1", { to: TO, value: 5n });
    expect(client.waitForTransactionReceipt).not.toHaveBeenCalled();
  });

  it("confirms a mined top-up", async () => {
    const { client, funder } = make();
    expect(await funder.confirm("0xfeed")).toBe("success");
    expect(client.waitForTransactionReceipt).toHaveBeenCalledWith(expect.objectContaining({ hash: "0xfeed" }));
  });

  it("reports a reverted top-up", async () => {
    expect(await make("reverted").funder.confirm("0xfeed")).toBe("reverted");
  });

  it("reports a receipt that did not arrive in time", async () => {
    expect(await make("timeout").funder.confirm("0xfeed")).toBe("timeout");
  });

  it("looks up the server wallet's address once", async () => {
    const { privy, funder } = make();
    await funder.address();
    await funder.balance();
    expect(privy.getAddress).toHaveBeenCalledTimes(1);
  });

  describe("charging with an EIP-3009 authorization", () => {
    // Anvil's first test key: never holds real funds.
    const payer = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
    const TREASURY = "0x1111111111111111111111111111111111111111" as Address;
    const auth: TransferAuthorization = buildAuthorization({ to: TREASURY, value: "100000", validForSeconds: 600 }, payer.address, 1_800_000_000, `0x${"ab".repeat(32)}`);
    const sign = (account = payer) =>
      account.signTypedData({ domain: USDC_EIP712_DOMAIN, types: TRANSFER_WITH_AUTHORIZATION_TYPES, primaryType: "TransferWithAuthorization", message: auth });
    const chain = (state: { used?: boolean; balance?: bigint; simulationReverts?: boolean }) => {
      const m = make();
      m.client.readContract.mockImplementation((async ({ functionName }: { functionName: string }) =>
        functionName === "authorizationState" ? (state.used ?? false) : (state.balance ?? 1_000_000n)) as never);
      m.client.call.mockImplementation((async () => {
        if (state.simulationReverts) throw new Error("execution reverted: FiatTokenV2: invalid signature");
        return { data: "0x" };
      }) as never);
      return m;
    };

    it("accepts a correct, unused authorization the wallet can pay", async () => {
      expect(await chain({}).funder.checkAuthorization(auth, await sign())).toBe("ok");
    });

    it("rejects a signature from another wallet", async () => {
      const other = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
      expect(await chain({}).funder.checkAuthorization(auth, await sign(other))).toBe("bad_signature");
    });

    it("rejects an authorization already used", async () => {
      expect(await chain({ used: true }).funder.checkAuthorization(auth, await sign())).toBe("used");
    });

    it("rejects a wallet without enough USDC", async () => {
      expect(await chain({ balance: 99_999n }).funder.checkAuthorization(auth, await sign())).toBe("insufficient_usdc");
    });

    it("rejects what USDC itself would refuse, found by simulating instead of paying gas", async () => {
      const m = chain({ simulationReverts: true });
      expect(await m.funder.checkAuthorization(auth, await sign())).toBe("rejected");
      expect(m.privy.sendTransaction).not.toHaveBeenCalled();
    });

    it("collects by calling transferWithAuthorization on USDC with no ETH value", async () => {
      const m = chain({});
      expect(await m.funder.collect(auth, await sign())).toBe("0xfeed");
      const [walletId, tx] = m.privy.sendTransaction.mock.calls[0] as unknown as [string, { to: Address; value: bigint; data: Hex }];
      expect(walletId).toBe("w1");
      expect(tx.to).toBe(USDC_ADDRESS_BASE);
      expect(tx.value).toBe(0n);
      const decoded = decodeFunctionData({
        abi: parseAbi(["function transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)"]),
        data: tx.data,
      });
      expect(decoded.args.slice(0, 6)).toEqual([auth.from, auth.to, auth.value, auth.validAfter, auth.validBefore, auth.nonce]);
    });
  });
});
