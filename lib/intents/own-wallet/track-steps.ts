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

/**
 * Time since the send (since the record, for ones saved before sentAt existed).
 * Slow past Aurora's estimate, and never before SLOW_AFTER_MS.
 */
export function elapsedSince(
  c: Pick<OwnWalletConversion, "sentAt" | "createdAt" | "timeEstimateSec">,
  now: Date,
): { ms: number; slow: boolean } {
  const ms = now.getTime() - (c.sentAt ?? c.createdAt).getTime();
  const expected = Math.max(SLOW_AFTER_MS, (c.timeEstimateSec ?? 0) * 1000);
  return { ms, slow: ms > expected };
}

/** Aurora's estimate for the copy: seconds under a minute, else whole minutes rounded up; null when unknown. */
export function estimateParts(seconds: number | undefined): { unit: "seconds" | "minutes"; value: number } | null {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return null;
  return seconds < 60 ? { unit: "seconds", value: Math.ceil(seconds) } : { unit: "minutes", value: Math.ceil(seconds / 60) };
}

/** m:ss */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
