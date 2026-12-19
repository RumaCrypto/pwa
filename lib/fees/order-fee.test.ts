import { describe, expect, it } from "vitest";
import { fromMinor } from "@/lib/money/money";
import { feeOnReceipt, feeWaivedByCancel } from "./order-fee";

const fee = fromMinor(10n, "USD");
const order = (patch: object = {}) => ({ phase: "completed", quote: { fee }, ...patch });
const signed = { auth: {}, registered: true };

describe("feeOnReceipt", () => {
  it("shows the fee while the server is still collecting it, and once collected", () => {
    expect(feeOnReceipt(order({ buyFee: signed }))).toEqual(fee);
    expect(feeOnReceipt(order({ buyFee: signed, rumaFeeCharged: true }))).toEqual(fee);
  });

  it("shows none when nothing will be collected", () => {
    expect(feeOnReceipt(order())).toBeNull();
    expect(feeOnReceipt(order({ buyFee: { ...signed, registered: false } }))).toBeNull();
    expect(feeOnReceipt(order({ buyFee: { ...signed, dropped: true } }))).toBeNull();
  });
});

describe("feeWaivedByCancel", () => {
  const cancelled = { phase: "failed", failureReason: "cancelled" };

  it("is true for a cancelled order whose fee was only signed", () => {
    expect(feeWaivedByCancel(order({ ...cancelled, buyFee: signed }))).toBe(true);
  });

  it("is false when the fee was already charged, when there was none, or when the order is not cancelled", () => {
    expect(feeWaivedByCancel(order({ ...cancelled, buyFee: signed, rumaFeeCharged: true }))).toBe(false);
    expect(feeWaivedByCancel(order(cancelled))).toBe(false);
    expect(feeWaivedByCancel(order({ phase: "failed", failureReason: "timeout", buyFee: signed }))).toBe(false);
  });
});
