"use client";

import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Environment, ParaProvider as BaseParaProvider } from "@getpara/react-sdk";
import { PARA_API_KEY, paraEnvironment } from "@/lib/auth/para-config";
import { ParaAuthFlowProvider } from "./para-auth-flow";

export function ParaProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());

  if (!PARA_API_KEY) {
    // Fails loudly in dev instead of silently rendering a broken auth flow.
    console.error("NEXT_PUBLIC_PARA_API_KEY is not set. Create an API key at https://developer.getpara.com and add it to .env.local.");
  }

  return (
    <QueryClientProvider client={queryClient}>
      <BaseParaProvider
        paraClientConfig={{ apiKey: PARA_API_KEY, env: paraEnvironment() === "PROD" ? Environment.PROD : Environment.BETA }}
        // Ruma draws its own login screens; Para's hosted pages open in a popup (see ParaAuthFlowProvider).
        config={{ appName: "Ruma", disableEmbeddedModal: true }}
      >
        <ParaAuthFlowProvider>{children}</ParaAuthFlowProvider>
      </BaseParaProvider>
    </QueryClientProvider>
  );
}
