import type { OwnWalletConversion } from "./conversions";

export type TrackStepKey = "sent" | "confirming" | "receiving" | "converting" | "available";
export type TrackStepState = "done" | "active" | "todo";

const ORDER: TrackStepKey[] = ["sent", "confirming", "receiving", "converting", "available"];

/** Past this since the send, the screen says it is taking longer than usual. */
export const SLOW_AFTER_MS = 120_000;

/** The step under way for an open conversion; the done and failed screens take over the rest. */
function activeStep(phase: OwnWalletConversion["phase"]): TrackStepKey {
  if (phase === "signing") return "confirming";
  if (phase === "processing") return "converting";
  return "receiving";
}

export function trackSteps(c: Pick<OwnWalletConversion, "phase">): { key: TrackStepKey; state: TrackStepState }[] {
  const active = ORDER.indexOf(activeStep(c.phase));
  return ORDER.map((key, i) => ({ key, state: i < active ? "done" : i === active ? "active" : "todo" }));
}

/** Time since the send (since the record, for ones saved before sentAt existed). */
export function elapsedSince(c: Pick<OwnWalletConversion, "sentAt" | "createdAt">, now: Date): { ms: number; slow: boolean } {
  const ms = now.getTime() - (c.sentAt ?? c.createdAt).getTime();
  return { ms, slow: ms > SLOW_AFTER_MS };
}

/** m:ss */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
