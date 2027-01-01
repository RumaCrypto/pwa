"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAutoRefresh } from "@/hooks/use-auto-refresh";
import { mayChange, sortOwnLinks } from "@/lib/links/ask";
import type { LinkApi } from "@/lib/links/client";
import type { OwnLink } from "@/lib/links/handler";

const POLL_MS = 30_000;
const isPending = (link: OwnLink) => "pending" in link && link.pending;

/** The person's links, open first. Null until the first answer. */
export function useOwnLinks(api: LinkApi) {
  const [links, setLinks] = useState<OwnLink[] | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const turn = ++latest.current;
    try {
      const found = await api.list();
      if (turn !== latest.current) return;
      setLinks(sortOwnLinks(found));
      setFailed(false);
      await Promise.all(
        found.filter(isPending).map(async ({ id, createdAt }) => {
          // Not verified means "we don't know": the row stays as it was.
          const link = await api.verify(id).catch(() => null);
          if (!link || turn !== latest.current) return;
          setLinks((current) => current && sortOwnLinks(current.map((each) => (each.id === id ? { ...link, id, createdAt, note: each.note } : each))));
        }),
      );
    } catch {
      if (turn === latest.current) setFailed(true);
    }
  }, [api]);

  useEffect(() => {
    reload();
  }, [reload]);

  const poll = useCallback(async () => {
    if (mayChange(links)) await reload();
  }, [links, reload]);
  useAutoRefresh(poll, reload, POLL_MS);

  return { links, failed, reload };
}
