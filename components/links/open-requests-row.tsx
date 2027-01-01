"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import type { Address } from "viem";

import { Card } from "@/components/ui/card";
import { ListRow } from "@/components/ui/list-row";
import { useAutoRefresh } from "@/hooks/use-auto-refresh";
import { FLAGS } from "@/lib/flags";
import { useI18n } from "@/lib/i18n/i18n-context";
import { createLinkApi } from "@/lib/links/client";
import { clearOpenRequests, mayHaveOpenRequests } from "@/lib/links/open-requests";
import { deviceStorage } from "@/lib/links/pending-send";

const CHECK_MS = 60_000;

/** On home: how many of their links still wait for money. One line, whatever the number. */
export function OpenRequestsRow() {
  const address = usePrivy().user?.wallet?.address as Address | undefined;
  // FLAGS is fixed at build time. Another account starts over.
  return FLAGS.requestLinks && address ? <Row key={address} wallet={address} /> : null;
}

function Row({ wallet }: { wallet: Address }) {
  const router = useRouter();
  const { t } = useI18n();
  const { getAccessToken } = usePrivy();
  const api = useMemo(() => createLinkApi(getAccessToken), [getAccessToken]);
  const [count, setCount] = useState(0);

  const check = useCallback(async () => {
    if (!mayHaveOpenRequests(deviceStorage(), wallet, Date.now())) return setCount(0);
    const open = (await api.list()).filter((link) => link.status === "open").length;
    if (open === 0) clearOpenRequests(deviceStorage(), wallet);
    setCount(open);
  }, [api, wallet]);
  useEffect(() => {
    // A failed read shows nothing; the next one tries again.
    check().catch(() => {});
  }, [check]);
  useAutoRefresh(check, check, CHECK_MS);

  if (count === 0) return null;
  return (
    <Card className="mt-4">
      <ListRow compact chevron title={t("links.own.waiting", { count })} onClick={() => router.push("/receive/links")} />
    </Card>
  );
}
