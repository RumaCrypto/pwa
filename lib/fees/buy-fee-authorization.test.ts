import { describe, expect, it } from "vitest";
import { decodeFunctionData, parseAbi, type Hex } from "viem";
import {
  BUY_FEE_VALIDITY_S,
  buildBuyFeeAuthorization,
  buyFeeProblem,
  buyFeeTypedData,
  parseSignedAuthorization,
  serializeSignedAuthorization,
  transferWithAuthorizationData,
  USDC_EIP712_DOMAIN,
} from "./buy-fee-authorization";

const FROM = "0xb84639552171E6F30c7a1f0F0E337dE57B31422C" as const;
const T = "0x7777777777777777777777777777777777777777" as const;
const NONCE = `0x${"ab".repeat(32)}` as Hex;
const SIG = `0x${"cd".repeat(65)}` as Hex;
const NOW = 1_800_000_000;

const auth = buildBuyFeeAuthorization({ from: FROM, treasury: T, value: 500_000n, nowSeconds: NOW, nonce: NONCE });
const expected = { from: FROM, treasury: T, value: 500_000n, nowSeconds: NOW };

describe("buildBuyFeeAuthorization", () => {
  it("pays the exact fee to the treasury, valid now and for a day", () => {
    expect(auth).toEqual({ from: FROM, to: T, value: 500_000n, validAfter: 0n, validBefore: BigInt(NOW + BUY_FEE_VALIDITY_S), nonce: NONCE });
  });

  it("is signed against Base's USDC domain", () => {
    expect(buyFeeTypedData(auth)).toMatchObject({ domain: USDC_EIP712_DOMAIN, primaryType: "TransferWithAuthorization", message: auth });
  });
});

describe("buyFeeProblem", () => {
  it("accepts the authorization it expects", () => {
    expect(buyFeeProblem(auth, expected)).toBeNull();
  });

  it("names what does not match", () => {
    expect(buyFeeProblem({ ...auth, from: T }, expected)).toBe("wrong from");
    expect(buyFeeProblem({ ...auth, to: FROM }, expected)).toBe("wrong to");
    expect(buyFeeProblem({ ...auth, value: 500_001n }, expected)).toBe("wrong amount");
    expect(buyFeeProblem({ ...auth, validAfter: BigInt(NOW + 60) }, expected)).toBe("not valid yet");
    expect(buyFeeProblem({ ...auth, validBefore: BigInt(NOW + 3600) }, expected)).toBe("expires too soon");
  });

  it("ignores address case", () => {
    expect(buyFeeProblem({ ...auth, from: FROM.toLowerCase() as never }, expected)).toBeNull();
  });
});

describe("parseSignedAuthorization", () => {
  const signed = { ...auth, signature: SIG };

  it("reads back what it serializes", () => {
    expect(parseSignedAuthorization(JSON.parse(JSON.stringify(serializeSignedAuthorization(signed))))).toEqual(signed);
  });

  it("rejects anything malformed", () => {
    const json = serializeSignedAuthorization(signed);
    expect(parseSignedAuthorization(null)).toBeNull();
    expect(parseSignedAuthorization({ ...json, from: "nope" })).toBeNull();
    expect(parseSignedAuthorization({ ...json, value: "-1" })).toBeNull();
    expect(parseSignedAuthorization({ ...json, value: 500000 })).toBeNull();
    expect(parseSignedAuthorization({ ...json, nonce: "0x1234" })).toBeNull();
    expect(parseSignedAuthorization({ ...json, signature: "0x12" })).toBeNull();
    const { signature: _signature, ...unsigned } = json;
    expect(parseSignedAuthorization(unsigned)).toBeNull();
  });
});

describe("transferWithAuthorizationData", () => {
  it("encodes the USDC call with every field and the signature", () => {
    const abi = parseAbi(["function transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,bytes)"]);
    const { args } = decodeFunctionData({ abi, data: transferWithAuthorizationData({ ...auth, signature: SIG }) });
    expect(args).toEqual([FROM, T, 500_000n, 0n, BigInt(NOW + BUY_FEE_VALIDITY_S), NONCE, SIG]);
  });
});
