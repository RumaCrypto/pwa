import { describeCauses, isUncoveredGas } from "@/lib/gas/gas-error";
import type { Address } from "viem";
import type { SendStage } from "@/lib/gas/pimlico/sender";
import type { DepositStorage } from "../deposits";
import { SIGN_MARGIN_MS, type WithdrawQuote, type WithdrawQuoteRequest } from "../quote";
import { failedBeforeBroadcast, isMissingGas, isUserRejection } from "../withdraw-execution";
import { WithdrawError } from "../withdraw-errors";
import { gasShortfall } from "./gas-hold-back";
import { activeConversionFor, saveConversion, updateConversion, type OwnWalletConversion } from "./conversions";
import type { OwnWalletBalance } from "./balances";

type Hex = `0x${string}`;

/** Where a conversion is, for the screen: before the send, then sent (the network accepted it). */
export type ConversionProgress =
  | { step: "quoting" }
  | { step: "pricing" }
  | { step: "sending" }
  | { step: "sent"; conversion: OwnWalletConversion };

export interface ConversionDeps {
  storage: DepositStorage;
  now: () => Date;
  /** The token's balance, read on-chain right before signing. */
  readBalance: () => Promise<bigint>;
  /** Sends the token (native value for ETH) to Aurora's deposit address; resolves to the tx hash. */
  transfer: (to: Address, amount: bigint, onStage?: (stage: SendStage) => void) => Promise<Hex>;
  waitForReceipt: (params: { hash: Hex }) => Promise<{ status: "success" | "reverted" }>;
  submitTx: (hash: string, depositAddress: string) => Promise<void>;
  onProgress?: (progress: ConversionProgress) => void;
}

/**
 * Sends an own-wallet balance to Aurora. Same order as `executeWithdrawal`:
 * every check runs before the signature and the record is saved before it, so
 * the tracker can find out from Aurora whether the funds left. Only failures
 * known to happen before broadcast are "not sent"; anything else is "unconfirmed".
 */
export async function executeConversion(
  input: { balance: OwnWalletBalance; quote: WithdrawQuote; request: WithdrawQuoteRequest },
  deps: ConversionDeps,
): Promise<OwnWalletConversion> {
  const { balance, quote, request } = input;
  const now = deps.now();
  const amount = BigInt(quote.amountIn);

  if (request.amount !== quote.amountIn) throw new WithdrawError("mismatch");
  if (Date.parse(quote.deadline) - now.getTime() < SIGN_MARGIN_MS) throw new WithdrawError("expired");
  if ((await deps.readBalance()) < amount) throw new WithdrawError("balance");
  // No await between this check and the save below, so concurrent calls can't both pass.
  if (activeConversionFor(deps.storage, balance.network, balance.token.symbol, now)) throw new WithdrawError("busy");

  const address = quote.depositAddress;
  saveConversion(deps.storage, {
    depositAddress: address,
    network: balance.network,
    symbol: balance.token.symbol,
    amountFormatted: quote.amountInFormatted,
    amountOutFormatted: quote.amountOutFormatted,
    createdAt: now,
    deadline: new Date(quote.deadline),
    phase: "signing",
    timeEstimateSec: quote.timeEstimate,
  });

  // Progress is for the screen: it must never fail a send whose funds may have left.
  const report = (progress: ConversionProgress) => {
    try {
      deps.onProgress?.(progress);
    } catch (err) {
      console.error("Could not report the conversion's progress", err);
    }
  };
  let sent = false;
  const markSent = () => {
    if (sent) return;
    sent = true;
    try {
      const conversion = updateConversion(deps.storage, address, { sentAt: deps.now() });
      if (conversion) report({ step: "sent", conversion });
    } catch (err) {
      console.error("Could not record that the conversion was sent", err);
    }
  };

  let hash: Hex;
  try {
    hash = await deps.transfer(address as Address, amount, (stage) =>
      stage === "submitted" ? markSent() : report({ step: stage }),
    );
  } catch (err) {
    if (isUncoveredGas(err) || isUserRejection(err) || failedBeforeBroadcast(err)) {
      const code = isUncoveredGas(err) ? "reverted" : isUserRejection(err) ? "rejected" : isMissingGas(err) ? "gas" : "reverted";
      // A gas shortfall is logged by runConversion, which retries it with the gas held back.
      if (gasShortfall(err) === null) console.error(`Conversion transfer not sent (${code})\n${describeCauses(err)}`, err);
      updateConversion(deps.storage, address, { phase: "transfer_failed" });
      throw new WithdrawError(code, undefined, { cause: err });
    }
    console.error(`Conversion transfer failed in an unknown state\n${describeCauses(err)}`, err);
    throw new WithdrawError("unconfirmed", undefined, { cause: err });
  }

  // From here the funds may have left: anything but a confirmed revert is "unconfirmed".
  let status: "success" | "reverted";
  try {
    updateConversion(deps.storage, address, { transferTxHash: hash });
    markSent();
    ({ status } = await deps.waitForReceipt({ hash }));
  } catch (err) {
    console.error(`No receipt for the conversion transfer\n${describeCauses(err)}`, err);
    throw new WithdrawError("unconfirmed", undefined, { cause: err });
  }
  if (status !== "success") {
    try {
      updateConversion(deps.storage, address, { phase: "transfer_failed" });
    } catch (err) {
      console.error("Could not record the reverted conversion transfer", err);
      throw new WithdrawError("unconfirmed", undefined, { cause: err });
    }
    throw new WithdrawError("reverted", hash);
  }

  let conversion: OwnWalletConversion | undefined;
  let recordError: unknown;
  try {
    conversion = updateConversion(deps.storage, address, { phase: "awaiting_deposit" });
  } catch (err) {
    recordError = err;
    console.error("Could not record the conversion transfer", err);
  }
  if (!conversion) throw new WithdrawError("unconfirmed", undefined, recordError === undefined ? undefined : { cause: recordError });

  // Only speeds Aurora up; must not fail or delay a conversion whose funds already left.
  void deps.submitTx(hash, address).catch((err) => console.error("Could not tell Aurora about the conversion", err));
  return conversion;
}
