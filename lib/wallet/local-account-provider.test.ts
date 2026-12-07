import { describe, expect, it, vi } from "vitest";
import { recoverMessageAddress, recoverTypedDataAddress, toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { base } from "viem/chains";
import { localAccountProvider } from "./local-account-provider";

const account = privateKeyToAccount(generatePrivateKey());
const publicRequest = vi.fn(async () => "0x1");
const provider = localAccountProvider({ account, chain: base, publicClient: { request: publicRequest } });
const call = (method: string, params?: unknown[]) => provider.request({ method, params } as never) as Promise<unknown>;

describe("localAccountProvider", () => {
  it("reports the account and chain", async () => {
    expect(await call("eth_accounts")).toEqual([account.address]);
    expect(await call("eth_chainId")).toBe(toHex(base.id));
  });

  it("signs personal messages with the account", async () => {
    const signature = (await call("personal_sign", ["0x68656c6c6f", account.address])) as `0x${string}`;
    expect(await recoverMessageAddress({ message: { raw: "0x68656c6c6f" }, signature })).toBe(account.address);
  });

  it("signs JSON typed data, bigints arriving as decimal strings", async () => {
    const typedData = {
      domain: { name: "Ruma", chainId: base.id },
      types: { Order: [{ name: "amount", type: "uint256" }] },
      primaryType: "Order",
      message: { amount: "1000000" },
    };
    const signature = (await call("eth_signTypedData_v4", [account.address, JSON.stringify(typedData)])) as `0x${string}`;
    const recovered = await recoverTypedDataAddress({ ...typedData, message: { amount: 1_000_000n }, signature } as never);
    expect(recovered).toBe(account.address);
  });

  it("refuses to sign or send for another address", async () => {
    const other = privateKeyToAccount(generatePrivateKey()).address;
    await expect(call("personal_sign", ["0x00", other])).rejects.toThrow();
    await expect(call("eth_sendTransaction", [{ from: other, to: other }])).rejects.toThrow();
  });

  it("refuses to switch away from its chain, and allows staying on it", async () => {
    expect(await call("wallet_switchEthereumChain", [{ chainId: toHex(base.id) }])).toBeNull();
    await expect(call("wallet_switchEthereumChain", [{ chainId: "0x1" }])).rejects.toThrow();
  });

  it("sends reads to the public client", async () => {
    await call("eth_getBalance", [account.address, "latest"]);
    expect(publicRequest).toHaveBeenCalledWith({ method: "eth_getBalance", params: [account.address, "latest"] });
  });
});
