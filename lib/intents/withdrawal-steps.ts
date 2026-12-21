import type { IntentWithdrawal } from "./withdrawals";

export type WithdrawalStepKey = "sent" | "converting" | "sending" | "delivered";
export type WithdrawalStepState = "done" | "active" | "todo";

const ORDER: WithdrawalStepKey[] = ["sent", "converting", "sending", "delivered"];

/** Aurora reports the final amount once converted, before the transfer on the destination network exists. */
function activeStep(w: Pick<IntentWithdrawal, "phase" | "receivedFormatted">): WithdrawalStepKey {
  if (w.phase === "awaiting_transfer") return "sent";
  return w.phase === "processing" && w.receivedFormatted ? "sending" : "converting";
}

/** The steps of a withdrawal still under way; the done and failed screens take over the rest. */
export function withdrawalSteps(w: Pick<IntentWithdrawal, "phase" | "receivedFormatted">): { key: WithdrawalStepKey; state: WithdrawalStepState }[] {
  const active = ORDER.indexOf(activeStep(w));
  return ORDER.map((key, i) => ({ key, state: i < active ? "done" : i === active ? "active" : "todo" }));
}
