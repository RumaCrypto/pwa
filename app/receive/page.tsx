"use client";

import { Suspense, useEffect, useMemo } from "react";
import { redirect, useRouter, useSearchParams } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import type { Address } from "viem";

import { AskForm } from "@/components/links/ask-form";
import { Screen } from "@/components/ui/screen";
import { typography } from "@/constants/typography";
import { FLAGS } from "@/lib/flags";
import { useI18n } from "@/lib/i18n/i18n-context";
import { amountFromQuery } from "@/lib/links/ask";
import { createLinkApi } from "@/lib/links/client";
import { useUsername } from "@/lib/settings/use-username";

function ReceiveScreen() {
  const router = useRouter();
  const { t } = useI18n();
  const { ready, authenticated, user, getAccessToken } = usePrivy();
  const { username, setUsername } = useUsername();
  const amount = amountFromQuery(useSearchParams().get("amount"));
  const api = useMemo(() => createLinkApi(getAccessToken), [getAccessToken]);
  const address = user?.wallet?.address;

  useEffect(() => {
    if (ready && !authenticated) router.replace("/onboarding");
  }, [ready, authenticated, router]);

  if (!ready || !authenticated) return null;
  if (!address) {
    return (
      <Screen title={t("links.title")} backLabel={t("common.back")}>
        <p style={typography.body3} className="text-text-secondary">
          {t("receive.noWallet")}
        </p>
      </Screen>
    );
  }
  // Another account starts over, links and draft included.
  return <AskForm key={address} api={api} address={address as Address} username={username} onSaveName={setUsername} initialAmount={amount} />;
}

export default function ReceivePage() {
  if (!FLAGS.requestLinks) redirect("/home");
  return (
    <Suspense>
      <ReceiveScreen />
    </Suspense>
  );
}
