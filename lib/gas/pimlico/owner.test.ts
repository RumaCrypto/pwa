import { describe, expect, it, vi } from "vitest";
import { recoverTypedDataAddress, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { serializableOwner } from "./owner";

const ADDRESS = "0x30524C75b667b341efca15E043286cff621D6237" as Address;

/** Like Privy's toViemAccount: hands the typed data to a provider that JSON-serializes it. */
function privyLikeOwner() {
  const received: unknown[] = [];
  return {
    received,
    owner: {
      address: ADDRESS,
      type: "local" as const,
      signMessage: vi.fn(async (_args: unknown) => "0xmessage" as Hex),
      signTypedData: vi.fn(async (typedData: unknown) => {
        received.push(JSON.parse(JSON.stringify(typedData)));
        return "0xtyped" as Hex;
      }),
    },
  };
}

const userOperationTypedData = {
  domain: { name: "ERC4337", version: "1", chainId: 8453, verifyingContract: "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108" as Address },
  types: { PackedUserOperation: [{ name: "nonce", type: "uint256" }, { name: "preVerificationGas", type: "uint256" }] },
  primaryType: "PackedUserOperation" as const,
  message: { nonce: 0n, preVerificationGas: 83_722n },
};

describe("serializableOwner", () => {
  it("reproduces the failure: Privy's owner cannot sign typed data that carries bigints", async () => {
    const { owner } = privyLikeOwner();
    await expect(owner.signTypedData(userOperationTypedData)).rejects.toThrow(/serialize a BigInt/);
  });

  it("signs typed data with bigints, passing them as decimal strings", async () => {
    const { owner, received } = privyLikeOwner();
    const signature = await serializableOwner(owner).signTypedData(userOperationTypedData as never);
    expect(signature).toBe("0xtyped");
    expect((received[0] as { message: unknown }).message).toEqual({ nonce: "0", preVerificationGas: "83722" });
    expect((received[0] as { domain: { chainId: unknown } }).domain.chainId).toBe(8453);
  });

  it("produces a signature that recovers to the owner over the original bigint typed data", async () => {
    const signer = privateKeyToAccount(generatePrivateKey());
    // A JSON-RPC-style signer: it only ever sees the serialized form, as Privy's provider does.
    const jsonSigner = { ...signer, signTypedData: (typedData: never) => signer.signTypedData(typedData) };
    const signature = await serializableOwner(jsonSigner).signTypedData(userOperationTypedData as never);
    expect(await recoverTypedDataAddress({ ...userOperationTypedData, signature })).toBe(signer.address);
  });

  it("keeps the owner's address and its other signers", async () => {
    const { owner } = privyLikeOwner();
    const wrapped = serializableOwner(owner);
    expect(wrapped.address).toBe(ADDRESS);
    expect(await wrapped.signMessage({ message: "hi" } as never)).toBe("0xmessage");
  });
});
