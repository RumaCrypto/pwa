import { describe, expect, it } from "vitest";
import { DEPOSIT_PAUSED, checkDepositAsset } from "./deposit-check";
import type { IntentsToken } from "./networks";

const token = (blockchain: string, symbol: string, assetId: string): IntentsToken => ({
  assetId,
  blockchain,
  symbol,
  decimals: 6,
  price: 1,
  contractAddress: null,
});
const TOKENS = [token("eth", "USDT", "nep141:eth-usdt"), token("op", "USDT", "nep141:op-usdt")];
const tokens = async () => TOKENS;

describe("checkDepositAsset", () => {
  it("lets an asset of an open network through", async () => {
    expect(await checkDepositAsset("nep141:eth-usdt", tokens)).toBeNull();
  });

  it("refuses an asset of a paused network or one we don't list", async () => {
    expect(await checkDepositAsset("nep141:op-usdt", tokens)).toEqual({ status: 400, error: DEPOSIT_PAUSED });
    expect(await checkDepositAsset("nep245:v2_1.omni.hot.tg:10_2R1RXDBxCyJTeMEsdXydh7xsHmz", tokens)).toEqual({
      status: 400,
      error: DEPOSIT_PAUSED,
    });
  });

  it("fails closed when the token list can't be read", async () => {
    const failing = async () => {
      throw new Error("down");
    };
    expect(await checkDepositAsset("nep141:eth-usdt", failing)).toEqual({ status: 502, error: "Could not verify the deposit asset" });
  });
});
