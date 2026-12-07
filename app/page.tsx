"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/use-auth";

export default function RootGate() {
  const router = useRouter();
  const { ready, authenticated } = useAuth();

  useEffect(() => {
    if (!ready) return;
    router.replace(authenticated ? "/home" : "/onboarding");
  }, [ready, authenticated, router]);

  return null;
}
