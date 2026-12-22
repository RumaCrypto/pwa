"use client";

import { useEffect, useRef } from "react";

/**
 * Calls `onTick` every `intervalMs` while the page is visible, and
 * `onResume` when it becomes visible again. Never runs two at once.
 */
export function useAutoRefresh(onTick: () => Promise<unknown>, onResume: () => Promise<unknown>, intervalMs: number) {
  const tick = useRef(onTick);
  const resume = useRef(onResume);
  useEffect(() => {
    tick.current = onTick;
    resume.current = onResume;
  }, [onTick, onResume]);

  useEffect(() => {
    let busy = false;
    let timer: ReturnType<typeof setInterval> | null = null;

    const run = async (fn: () => Promise<unknown>) => {
      if (busy) return;
      busy = true;
      try {
        await fn();
      } catch {
        // Each refresh reports its own errors; the next tick tries again.
      } finally {
        busy = false;
      }
    };

    const start = () => {
      timer ??= setInterval(() => run(tick.current), intervalMs);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        run(resume.current);
        start();
      } else {
        stop();
      }
    };

    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [intervalMs]);
}
