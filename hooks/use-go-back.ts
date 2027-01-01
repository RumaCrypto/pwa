"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback } from "react";

import { goBack } from "@/lib/navigation/back";

/** "Back" that always leads to a screen of Ruma. */
export function useGoBack(): () => void {
  const router = useRouter();
  const pathname = usePathname();
  return useCallback(() => goBack(router, pathname), [router, pathname]);
}
