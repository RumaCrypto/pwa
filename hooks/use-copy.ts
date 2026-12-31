"use client";

import { useCallback, useState } from "react";

/** Copies text and says how it went; "done" fades after 2 s. */
export function useCopy() {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setState("done");
      setTimeout(() => setState("idle"), 2000);
    } catch {
      setState("failed");
    }
  }, []);
  return { state, copy };
}
