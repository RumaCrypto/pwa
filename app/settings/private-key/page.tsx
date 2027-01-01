"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useExportWallet, usePrivy } from "@privy-io/react-auth";
import { CameraOff, Check, EyeOff, KeyRound, Lock, ShieldCheck, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Screen } from "@/components/ui/screen";
import { typography } from "@/constants/typography";
import { useI18n } from "@/lib/i18n/i18n-context";

/**
 * Lets the user copy their account's private key. It only ever shows in
 * Privy's own window, on another domain: Ruma never has it.
 */
export default function PrivateKeyPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { ready, authenticated, user } = usePrivy();
  const { exportWallet } = useExportWallet();
  const address = user?.wallet?.address;
  // Whether they copied it is unknown: Privy only says its window closed.
  const [closed, setClosed] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (ready && !authenticated) router.replace("/onboarding");
  }, [ready, authenticated, router]);

  if (!ready || !authenticated) return null;

  const openKey = async () => {
    if (!address) return;
    setFailed(false);
    try {
      await exportWallet({ address });
      setClosed(true);
      window.scrollTo(0, 0);
    } catch (error) {
      console.error("Could not open the key export", error);
      setFailed(true);
    }
  };

  const problem = !address ? t("receive.noWallet") : failed ? t("privateKey.failed") : null;

  return (
    <Screen
      title={t("privateKey.title")}
      backLabel={t("common.back")}
      // Less room above, so the three points fit on short phones.
      className="pt-5! pb-4!"
      footer={
        <div className="flex flex-col gap-3">
          <p role="status" style={typography.body4} className={problem ? "text-center text-danger" : "text-center text-balance text-text-secondary"}>
            {problem ?? (closed ? null : t("privateKey.window"))}
          </p>
          {closed && <Button onClick={() => router.back()}>{t("settings.done")}</Button>}
          <Button variant={closed ? "secondary" : "primary"} disabled={!address} onClick={openKey}>
            {t(closed ? "privateKey.copyAgain" : "privateKey.copy")}
          </Button>
        </div>
      }
    >
      {closed ? (
        <>
          <Intro title={t("privateKey.save.title")} body={t("privateKey.save.body")} />
          <Points
            points={[
              [Lock, t("privateKey.save.place")],
              [CameraOff, t("privateKey.save.avoid")],
              [Check, t("privateKey.save.same")],
            ]}
          />
        </>
      ) : (
        <>
          <Intro title={t("privateKey.intro.title")} body={t("privateKey.intro.body")} />
          <Points
            points={[
              [KeyRound, t("privateKey.intro.power")],
              [EyeOff, t("privateKey.intro.unseen")],
              [ShieldCheck, t("privateKey.intro.neverAsk")],
            ]}
          />
        </>
      )}
    </Screen>
  );
}

function Intro({ title, body }: { title: string; body: string }) {
  return (
    <div aria-live="polite">
      <h2 style={typography.heading1} className="text-balance">
        {title}
      </h2>
      <p style={typography.body2} className="mt-3 text-text-secondary">
        {body}
      </p>
    </div>
  );
}

function Points({ points }: { points: [LucideIcon, string][] }) {
  return (
    <ul className="mt-5 flex flex-col gap-3">
      {points.map(([Icon, text]) => (
        <li key={text} className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-light text-primary">
            <Icon size={18} aria-hidden />
          </span>
          <span style={typography.body2}>{text}</span>
        </li>
      ))}
    </ul>
  );
}
