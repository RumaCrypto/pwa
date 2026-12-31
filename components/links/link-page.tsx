"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import type { Address } from "viem";

import { LinkClosed } from "@/components/links/link-closed";
import { LinkConfirming } from "@/components/links/link-confirming";
import { LinkDone } from "@/components/links/link-done";
import { LinkLoading } from "@/components/links/link-loading";
import { LinkOpen } from "@/components/links/link-open";
import { LinkOwner, LinkOwnerPaid } from "@/components/links/link-owner";
import { findRumaContact } from "@/lib/contacts/contacts";
import { useContacts } from "@/lib/contacts/contacts-context";
import { gasErrorMessage } from "@/lib/gas/gas-error";
import { useI18n } from "@/lib/i18n/i18n-context";
import { linkUrl } from "@/lib/links/client";
import type { LinkState, SendNotice } from "@/lib/links/link-session";
import { useLink } from "@/lib/links/use-link";
import { useMoney } from "@/lib/money/money-context";

/** `/p/[id]`: what the person sees when they open a request link. */
export function LinkPage({ id }: { id: string }) {
  const { ready, authenticated, user } = usePrivy();
  const signedIn = ready ? authenticated : null;
  const wallet = signedIn ? ((user?.wallet?.address as Address | undefined) ?? null) : null;
  // Another account starts over: nothing of the previous one stays on screen.
  return <LinkView key={`${signedIn}:${user?.id}:${wallet}`} id={id} wallet={wallet} signedIn={signedIn} />;
}

function LinkView({ id, wallet, signedIn }: { id: string; wallet: Address | null; signedIn: boolean | null }) {
  const router = useRouter();
  const noticeText = useNoticeText();
  const transferOf = useTransfer();
  const { state, screen, session, balance } = useLink(id, wallet, signedIn);
  const { done, active, own } = state;

  const shown = done ? "done" : active ? "sending" : screen.kind;
  useEffect(() => {
    // Braces: newer browsers return a promise here, which React would take for a cleanup.
    window.scrollTo(0, 0);
  }, [shown]);

  const goHome = () => router.replace("/home");
  const askAgain = () => router.replace("/receive");
  const open = {
    id,
    balance,
    notice: noticeText(state.notice),
    onAdd: () => router.push("/add-money"),
    onContinue: () => router.push("/onboarding"),
  };

  if (done) return <LinkDone done={done} onDone={goHome} />;
  // The link being sent stays on screen even if it expires meanwhile.
  if (active) return <LinkOpen {...open} screen={{ kind: "ready", link: active }} sending onSend={() => {}} />;

  switch (screen.kind) {
    case "loading":
      return <LinkLoading />;
    case "confirming":
      return <LinkConfirming id={id} transfer={transferOf(state)} onHome={goHome} />;
    case "ready":
    case "short":
    case "guest":
      return <LinkOpen {...open} screen={screen} sending={false} onSend={() => session.send(screen.link)} />;
    case "owner":
      return (
        <LinkOwner
          link={screen.link}
          url={linkUrl(window.location.origin, id)}
          onCancel={session.cancel}
          // Opened from a chat there is nowhere to go back to.
          onBack={() => (window.history.length > 1 ? router.back() : askAgain())}
        />
      );
    case "completed":
      if (own) return <LinkOwnerPaid units={screen.units} completedAt={screen.completedAt} onHome={goHome} onAgain={askAgain} />;
  }
  return (
    <LinkClosed
      id={id}
      screen={screen}
      own={own === true}
      notice={open.notice?.text}
      onHome={goHome}
      onAgain={askAgain}
      onRetry={session.retry}
    />
  );
}

/** Whose transfer is being confirmed, by the name this person knows them by. */
function useTransfer() {
  const { contacts } = useContacts();
  return ({ sending, link }: LinkState) => {
    const from = sending && sending !== "running" ? sending : link?.status === "open" ? link : null;
    return from && { name: findRumaContact(contacts, from.address)?.name ?? from.name, units: BigInt(from.units) };
  };
}

function useNoticeText() {
  const { t } = useI18n();
  const { format } = useMoney();
  return (notice: SendNotice | null) => {
    if (!notice) return null;
    if (notice.kind !== "gas") return { text: t(`links.${notice.kind}`), add: false };
    // In dollars, like every amount on this screen.
    return { text: gasErrorMessage(notice.cause, t, format, { kind: "usdc" }) ?? t("links.notStarted"), add: true };
  };
}
