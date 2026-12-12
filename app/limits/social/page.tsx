"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePrivy, useWallets } from "@privy-io/react-auth";
import clsx from "clsx";
import { Check, X } from "lucide-react";
import type { Proof } from "@reclaimprotocol/js-sdk";
import type { Address } from "viem";

import { Screen } from "@/components/ui/screen";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ListRow } from "@/components/ui/list-row";
import { SocialLogo } from "@/components/limits/social-logos";
import { typography } from "@/constants/typography";

import { useI18n } from "@/lib/i18n/i18n-context";
import { useMoney } from "@/lib/money/money-context";
import { fromNumber } from "@/lib/money/money";
import { useLimits } from "@/lib/limits/limits-context";
import { useP2pWalletClient } from "@/hooks/use-p2p-wallet-client";
import {
  OTHER_SOCIALS,
  PRIMARY_SOCIALS,
  SOCIAL_LIMIT_USD,
  clearPendingSocial,
  collectSocialProofs,
  createSocialRequest,
  markSocialVerified,
  readPendingSocial,
  readVerifiedSocials,
  resumeSocialProofs,
  savePendingSocial,
  submitSocialProofs,
  type SocialPlatform,
} from "@/lib/limits/social";

const NAMES: Record<SocialPlatform, string> = {
  x: "X",
  instagram: "Instagram",
  linkedin: "LinkedIn",
  facebook: "Facebook",
  github: "GitHub",
  binance: "Binance",
};

/** Embedded runs Reclaim's portal in an iframe here; app hands off to the Reclaim Verifier app. */
type Mode = "embedded" | "app";
type Phase = "opening" | "proving" | "submitting";
type Active = { platform: SocialPlatform; mode: Mode; phase: Phase };

export default function SocialVerificationScreen() {
  const { t, language } = useI18n();
  const { format } = useMoney();
  const { user, getAccessToken } = usePrivy();
  const { ready: walletsReady } = useWallets();
  const getWalletClient = useP2pWalletClient();
  const { refetch: refetchLimits } = useLimits();
  const address = user?.wallet?.address as Address | undefined;

  const [done, setDone] = useState<Set<SocialPlatform>>(new Set());
  const [active, setActive] = useState<Active | null>(null);
  const [error, setError] = useState<string | null>(null);

  const targetRef = useRef<HTMLDivElement>(null);
  // Each start bumps this, so a cancelled or replaced run can't act on its late result.
  const attempt = useRef(0);
  const closeFlow = useRef<(() => void) | null>(null);

  useEffect(() => {
    /* eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage only exists after mount. */
    if (address) setDone(readVerifiedSocials(address));
  }, [address]);

  const stopFlow = () => {
    closeFlow.current?.();
    closeFlow.current = null;
  };

  /** Waits for the proofs, then credits them from the user's wallet. */
  const finish = useCallback(
    async (id: number, platform: SocialPlatform, proofs: Promise<Proof[]>) => {
      if (!address) return;
      const result = await proofs;
      if (id !== attempt.current) return;
      stopFlow();
      clearPendingSocial();

      setActive((current) => (current ? { ...current, phase: "submitting" } : current));
      const { walletClient } = await getWalletClient();
      await submitSocialProofs({ platform, proofs: result, walletClient });
      markSocialVerified(address, platform);
      setDone(readVerifiedSocials(address));
      await refetchLimits();
    },
    [address, getWalletClient, refetchLimits]
  );

  const fail = useCallback((id: number, err: unknown) => {
    if (id !== attempt.current) return;
    console.error(err);
    stopFlow();
    clearPendingSocial();
    setError(err instanceof Error ? err.message : String(err));
  }, []);

  const start = async (platform: SocialPlatform, mode: Mode) => {
    if (!address) return;
    const id = ++attempt.current;
    stopFlow();
    setError(null);
    setActive({ platform, mode, phase: "opening" });

    try {
      const request = await createSocialRequest({ platform, address, locale: language, accessToken: await getAccessToken() });
      if (id !== attempt.current) return;
      savePendingSocial({ address, platform, request: request.toJsonString(), startedAt: Date.now() });

      // The overlay rendered when this run started, so its iframe slot is mounted by now.
      const target = mode === "embedded" ? (targetRef.current ?? undefined) : undefined;
      if (mode === "embedded" && !target) throw new Error("The verification window did not open");

      const { proofs, close } = await collectSocialProofs(request, { target });
      if (id !== attempt.current) return close();
      closeFlow.current = close;
      setActive({ platform, mode, phase: "proving" });

      await finish(id, platform, proofs);
    } catch (err) {
      fail(id, err);
    } finally {
      if (id === attempt.current) setActive(null);
    }
  };

  // Back from the Reclaim app, which may have navigated this page away: pick the session back up.
  const resumed = useRef(false);
  useEffect(() => {
    if (!address || !walletsReady || resumed.current) return;
    resumed.current = true;
    const pending = readPendingSocial(address);
    if (!pending) return;

    const id = ++attempt.current;
    /* eslint-disable-next-line react-hooks/set-state-in-effect -- reflects a session started before this page loaded. */
    setActive({ platform: pending.platform, mode: "app", phase: "proving" });
    (async () => {
      try {
        const { proofs, close } = await resumeSocialProofs(pending.request);
        if (id !== attempt.current) return close();
        closeFlow.current = close;
        await finish(id, pending.platform, proofs);
      } catch (err) {
        fail(id, err);
      } finally {
        if (id === attempt.current) setActive(null);
      }
    })();
  }, [address, walletsReady, finish, fail]);

  const cancel = () => {
    attempt.current += 1;
    stopFlow();
    clearPendingSocial();
    setActive(null);
  };

  useEffect(() => () => closeFlow.current?.(), []);

  const renderRows = (platforms: readonly SocialPlatform[]) => (
    <Card divided>
      {platforms.map((platform) => {
        const isDone = done.has(platform);
        const isActive = active?.platform === platform;
        const disabled = isDone || active !== null || !address;
        return (
          <ListRow
            key={platform}
            className={clsx(disabled && !isDone && !isActive && "opacity-50")}
            leading={<PlatformIcon platform={platform} done={isDone} />}
            title={NAMES[platform]}
            subtitle={t("limits.social.raises", { amount: format(fromNumber(SOCIAL_LIMIT_USD[platform], "USD")) })}
            trailing={
              isDone ? (
                <Badge variant="outline">{t("limits.method.done")}</Badge>
              ) : (
                <Badge variant="dark">
                  {isActive
                    ? active.phase === "submitting"
                      ? t("limits.method.finishing")
                      : t("common.loading")
                    : t("limits.method.verify")}
                </Badge>
              )
            }
            onClick={disabled ? undefined : () => start(platform, "embedded")}
          />
        );
      })}
    </Card>
  );

  return (
    <Screen title={t("limits.method.social")} backLabel={t("common.back")}>
      <p style={typography.body3} className="mb-4 text-text-secondary">
        {t("limits.social.intro")}
      </p>

      {renderRows(PRIMARY_SOCIALS)}

      <h3 style={typography.heading3} className="mb-3 mt-8">
        {t("limits.social.other")}
      </h3>
      {renderRows(OTHER_SOCIALS)}

      <p style={typography.body4} className="mt-4 px-1 text-text-secondary">
        {t("limits.social.privacy")}
      </p>

      {error && (
        <p style={typography.body3} className="mt-4 text-danger">
          {error}
        </p>
      )}

      {active && active.phase !== "submitting" && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex flex-col bg-background">
          <div className="flex items-center justify-between gap-3 px-6 pb-3 pt-6">
            <h2 style={typography.heading2}>{t("limits.social.connect", { platform: NAMES[active.platform] })}</h2>
            <button
              onClick={cancel}
              aria-label={t("common.cancel")}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border-light bg-white active:opacity-70"
            >
              <X size={16} />
            </button>
          </div>

          {active.mode === "embedded" ? (
            <>
              <div ref={targetRef} className="relative flex-1 overflow-hidden">
                {active.phase === "opening" && (
                  <p style={typography.body3} className="absolute inset-x-0 top-8 text-center text-text-secondary">
                    {t("common.loading")}
                  </p>
                )}
              </div>
              <button
                onClick={() => start(active.platform, "app")}
                style={typography.body3}
                className="px-6 pb-8 pt-3 text-center text-text-secondary underline active:opacity-70"
              >
                {t("limits.social.useApp")}
              </button>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-8 text-center">
              <p style={typography.body1}>{t("limits.social.inApp")}</p>
              <p style={typography.body3} className="text-text-secondary">
                {t("limits.social.inAppHint")}
              </p>
            </div>
          )}
        </div>
      )}
    </Screen>
  );
}

function PlatformIcon({ platform, done }: { platform: SocialPlatform; done: boolean }) {
  return (
    <span
      className={clsx(
        "flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
        done ? "bg-primary text-white" : "bg-primary-light text-primary-dark"
      )}
    >
      {done ? <Check size={16} /> : <SocialLogo platform={platform} />}
    </span>
  );
}
