"use client";

import { useEffect, useRef } from "react";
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

/** Keeps screen readers with the screen: they hear what changed, and the focus follows. */
function LinkView(props: { id: string; wallet: Address | null; signedIn: boolean | null }) {
  const { t } = useI18n();
  const link = useLink(props.id, props.wallet, props.signedIn);
  const { state, screen } = link;
  const content = useRef<HTMLDivElement>(null);

  const shown = state.done ? "done" : state.active ? "sending" : screen.kind;
  useEffect(() => {
    // Braces: newer browsers return a promise here, which React would take for a cleanup.
    window.scrollTo(0, 0);
    // While loading there is nothing to read, and while sending the button itself says so.
    if (shown !== "loading" && shown !== "sending") content.current?.focus();
  }, [shown]);

  return (
    <>
      {/* Here before its text, or it wouldn't be read out. */}
      <p role="status" className="sr-only">
        {shown === "confirming" && t("links.confirming")}
      </p>
      <div ref={content} tabIndex={-1} className="flex flex-1 flex-col outline-none">
        <LinkContent id={props.id} wallet={props.wallet} link={link} />
      </div>
    </>
  );
}

function LinkContent({ id, wallet, link }: { id: string; wallet: Address | null; link: ReturnType<typeof useLink> }) {
  const router = useRouter();
  const noticeText = useNoticeText();
  const transferOf = useTransfer();
  const { state, screen, session, balance } = link;
  const { done, active, own } = state;

  const goHome = () => router.replace("/home");
  const askAgain = () => router.replace("/receive");
  const open = {
    id,
    balance,
    notice: noticeText(state.notice),
    onAdd: () => router.push("/add-money"),
    onContinue: () => router.push("/onboarding"),
  };

  if (done) return <LinkDone id={id} wallet={wallet} done={done} onDone={goHome} />;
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
      notice={open.notice}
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
    if (notice.kind !== "gas") return { kind: notice.kind, text: t(`links.${notice.kind}`), add: false };
    // In dollars, like every amount on this screen.
    return { kind: notice.kind, text: gasErrorMessage(notice.cause, t, format, { kind: "usdc" }) ?? t("links.notStarted"), add: true };
  };
}
