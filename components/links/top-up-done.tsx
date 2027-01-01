"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { typography } from "@/constants/typography";
import { FLAGS } from "@/lib/flags";
import { useI18n } from "@/lib/i18n/i18n-context";
import { readPendingLink } from "@/lib/links/pending-link";
import { deviceStorage } from "@/lib/links/pending-send";
import { useReminder } from "@/lib/links/use-reminder";

interface TopUpDoneProps {
  label: string;
  onDone: () => void;
  /** Runs before going back to the link. */
  onLeave?: () => void;
}

/** The button that ends adding money. Whoever came from a link goes back to it first. */
export function TopUpDone(props: TopUpDoneProps) {
  // FLAGS is fixed at build time, so this never changes the hook order.
  return FLAGS.requestLinks ? <WithLink {...props} /> : <Done {...props} />;
}

const Done = ({ label, onDone }: TopUpDoneProps) => (
  <Button variant="black" onClick={onDone}>
    {label}
  </Button>
);

function WithLink(props: TopUpDoneProps) {
  const router = useRouter();
  const { t } = useI18n();
  const { reminder } = useReminder();
  // Read from the phone, so the buttons don't move when the server answers.
  const [saved] = useState(() => readPendingLink(deviceStorage(), Date.now()));
  const confirming = typeof reminder === "object" && reminder?.kind === "confirming";
  if (!saved || reminder === "gone" || confirming) return <Done {...props} />;

  const back = () => {
    props.onLeave?.();
    router.replace(`/p/${saved.id}`);
  };
  return (
    <div className="flex flex-col gap-3">
      <p style={typography.body3} className="text-center text-balance text-text-tertiary">
        {t("links.backToHint")}
      </p>
      <Button onClick={back}>
        <span className="truncate px-4">{t("links.backTo", { name: saved.name })}</span>
      </Button>
      <Button variant="secondary" onClick={props.onDone}>
        {props.label}
      </Button>
    </div>
  );
}
