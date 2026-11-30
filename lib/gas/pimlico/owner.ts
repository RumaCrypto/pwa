import { getTypesForEIP712Domain, serializeTypedData, type TypedDataDefinition } from "viem";

type TypedDataSigner = { signTypedData: (typedData: never) => Promise<`0x${string}`> };

/**
 * Privy's `toViemAccount` hands typed data to its provider, which serializes it
 * with plain JSON and throws on bigints, and a user operation's typed data is
 * all bigints (nonce, gas limits, fees). This passes them as decimal strings,
 * which EIP-712 signers read as the same uint256 values. The domain's types are
 * added as viem does for JSON-RPC accounts; without them the domain is dropped.
 */
export function serializableOwner<T extends TypedDataSigner>(owner: T): T {
  return {
    ...owner,
    signTypedData: (typedData: TypedDataDefinition) => {
      const types = { EIP712Domain: getTypesForEIP712Domain({ domain: typedData.domain }), ...typedData.types };
      return owner.signTypedData(JSON.parse(serializeTypedData({ ...typedData, types } as never)) as never);
    },
  };
}
