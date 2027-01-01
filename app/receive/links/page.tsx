"use client";

import { useEffect, useMemo } from "react";
import { redirect, useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";

import { OwnLinks } from "@/components/links/own-links";
import { Button } from "@/components/ui/button";
import { Screen } from "@/components/ui/screen";
import { useOwnLinks } from "@/hooks/use-own-links";
import { FLAGS } from "@/lib/flags";
import { useI18n } from "@/lib/i18n/i18n-context";
import { createLinkApi } from "@/lib/links/client";

/** The links this person made. */
function OwnLinksScreen() {
  const router = useRouter();
  const { t } = useI18n();
  const { getAccessToken } = usePrivy();
  const api = useMemo(() => createLinkApi(getAccessToken), [getAccessToken]);
  const { links, failed, reload } = useOwnLinks(api);

  return (
    <Screen
      title={t("links.own.title")}
      backLabel={t("common.back")}
      footer={<Button onClick={() => router.push("/receive")}>{t("links.title")}</Button>}
    >
      <OwnLinks links={links} failed={failed} onRetry={reload} />
    </Screen>
  );
}

export default function OwnLinksPage() {
  if (!FLAGS.requestLinks) redirect("/home");
  return <SignedIn />;
}

function SignedIn() {
  const router = useRouter();
  const { ready, authenticated, user } = usePrivy();
  useEffect(() => {
    if (ready && !authenticated) router.replace("/onboarding");
  }, [ready, authenticated, router]);
  // Another account starts over.
  return ready && authenticated ? <OwnLinksScreen key={user?.id} /> : null;
}
