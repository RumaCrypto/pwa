"use client";

import { useCallback, useEffect, useState } from "react";
import { notFound, useParams, useRouter } from "next/navigation";
import clsx from "clsx";
import { Check, ExternalLink } from "lucide-react";

import { Screen } from "@/components/ui/screen";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DetailRow } from "@/components/ui/detail-row";
import { StatusCard } from "@/components/ui/status-card";
import { AddressChunks } from "@/components/cashflow/address-chunks";
import { NetworkCostRow } from "@/components/cashflow/network-cost-row";
import { typography } from "@/constants/typography";

import { FLAGS } from "@/lib/flags";
import { formatDayAndTime } from "@/lib/datetime";
import { parseNetworkCost } from "@/lib/gas/operating-costs";
import { useI18n } from "@/lib/i18n/i18n-context";
import { explorerTxUrl } from "@/lib/intents/explorers";
import { findNetwork } from "@/lib/intents/networks";
import { useConvertMode } from "@/lib/intents/own-wallet/convert-mode";
import { getConversion, isLapsedSigning, onConversionsChanged, type OwnWalletConversion } from "@/lib/intents/own-wallet/conversions";
import { elapsedSince, estimateParts, formatElapsed, trackSteps, type TrackStepKey } from "@/lib/intents/own-wallet/track-steps";
import { ownBalancePath, useConversionStatus } from "@/lib/intents/own-wallet/use-conversion";

export default function ConversionTrackPage() {
  if (!FLAGS.ownWalletDeposits) notFound();
  return <ConversionTrack />;
}

function decodeAddress(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** "Convirtiendo" until Aurora settles it, then "Listo" (or what went wrong). Only reads; never signs. */
function ConversionTrack() {
  const router = useRouter();
  const { t } = useI18n();
  const { address: rawAddress } = useParams<{ address: string }>();
  const address = decodeAddress(rawAddress);
  const [conversion, setConversion] = useState<OwnWalletConversion | null | undefined>(undefined);

  const reload = useCallback(() => setConversion(getConversion(localStorage, address) ?? null), [address]);

  useEffect(() => {
    /* eslint-disable-next-line react-hooks/set-state-in-effect -- conversions live in localStorage, only there after mount */
    reload();
    // The conversion may still be running in this tab: show each change at once.
    return onConversionsChanged(reload);
  }, [reload]);

  useConversionStatus(conversion, reload);

  if (conversion === undefined) return null;
  if (conversion === null) {
    return (
      <Screen title={t("intents.own.track.title")} backLabel={t("common.back")}>
        <p style={typography.body3} className="text-text-secondary">
          {t("intents.own.track.notFound")}
        </p>
      </Screen>
    );
  }

  const home = () => router.replace("/home");
  if (conversion.phase === "completed") return <ConversionDone conversion={conversion} onDone={home} />;
  // Re-checked on each status poll, so an open screen turns over at the deadline.
  const lapsed = isLapsedSigning(conversion, new Date());
  if (lapsed || conversion.phase === "transfer_failed" || conversion.phase === "refunded" || conversion.phase === "failed") {
    return (
      <ConversionFailed
        conversion={conversion}
        lapsed={lapsed}
        onHome={home}
        onRetry={() => router.replace(ownBalancePath(conversion.network, conversion.symbol))}
      />
    );
  }
  return <ConversionProgress conversion={conversion} onHome={home} />;
}

/** The current time, ticking every `ms`. */
function useNow(ms: number): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}

function Step({ state, title, hint }: { state: "done" | "active" | "todo"; title: string; hint: string }) {
  return (
    <div className="flex gap-3 py-3">
      <span
        className={clsx(
          "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-white",
          state === "done" ? "bg-success" : state === "active" ? "bg-primary motion-safe:animate-pulse" : "bg-card"
        )}
      >
        {state === "done" && <Check size={14} strokeWidth={3} />}
      </span>
      <div>
        <p style={typography.heading4} className={state === "todo" ? "text-text-secondary" : undefined}>
          {title}
        </p>
        <p style={typography.body5} className="mt-0.5 text-text-secondary">
          {hint}
        </p>
      </div>
    </div>
  );
}

function ConversionProgress({ conversion, onHome }: { conversion: OwnWalletConversion; onHome: () => void }) {
  const { t } = useI18n();
  const [convertMode] = useConvertMode();
  const params = { network: findNetwork(conversion.network).name, symbol: conversion.symbol, amount: conversion.amountFormatted };
  // Still "signing": the transfer may have gone out but is not confirmed yet.
  const unconfirmed = conversion.phase === "signing";
  const now = useNow(1000);
  const { ms, slow } = elapsedSince(conversion, now);
  // Aurora's own estimate where the wait happens; the usual one when the quote gave none.
  const estimate = estimateParts(conversion.timeEstimateSec);
  const receivingHint = estimate
    ? t(estimate.unit === "seconds" ? "intents.own.track.estimateSeconds" : "intents.own.track.estimateMinutes", { n: String(estimate.value) })
    : t("intents.own.track.receivingHint");
  const text: Record<TrackStepKey, { title: string; hint: string }> = {
    sent: { title: t("intents.own.track.sentStep"), hint: t("intents.own.track.sentStepHint", params) },
    confirming: { title: t("intents.own.track.confirming"), hint: t("intents.own.track.confirmingHint") },
    receiving: { title: t("intents.own.track.receiving"), hint: receivingHint },
    converting: { title: t("intents.own.track.converting"), hint: t("intents.own.track.convertingHint") },
    available: { title: t("intents.own.track.available"), hint: t("intents.own.track.availableHint") },
  };

  return (
    <Screen
      title={t("intents.own.track.title")}
      onBack={onHome}
      backLabel={t("common.back")}
      footer={
        <Button variant="secondary" onClick={onHome}>
          {t("intents.done.backHome")}
        </Button>
      }
    >
      <h2 style={typography.display3} className="mb-3">
        {t("intents.own.track.heading", params)}
      </h2>
      <p style={typography.body3} className="text-text-tertiary">
        {unconfirmed
          ? t("intents.own.track.unconfirmedHint")
          : convertMode === "auto"
            ? t("intents.own.track.leadAuto")
            : t("intents.own.track.leadManual")}
      </p>

      <div className="mt-6">
        {trackSteps(conversion).map(({ key, state }) => (
          <Step key={key} state={state} title={text[key].title} hint={state === "active" && slow ? t("intents.own.track.slow") : text[key].hint} />
        ))}
      </div>
      <p style={typography.body5} className="text-text-secondary">
        {t("intents.own.track.elapsed", { time: formatElapsed(ms) })}
      </p>

      <Card className="mt-4 px-5 py-3">
        <DetailRow label={t("intents.own.track.sent")} value={`${conversion.amountFormatted} ${conversion.symbol}`} />
        <DetailRow label={t("intents.own.convert.receive")} value={`${conversion.amountOutFormatted} USDC`} />
        <TransferRow conversion={conversion} />
      </Card>

      <p style={typography.body5} className="mt-3 text-text-secondary">
        {t("intents.own.track.refundNote", params)}
      </p>
    </Screen>
  );
}

function ConversionFailed({
  conversion,
  lapsed,
  onHome,
  onRetry,
}: {
  conversion: OwnWalletConversion;
  /** Never confirmed sent before the deadline: the user checks the balance and retries. */
  lapsed: boolean;
  onHome: () => void;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  const params = { network: findNetwork(conversion.network).name, symbol: conversion.symbol };
  const hint = lapsed
    ? t("intents.own.track.notConfirmedHint", params)
    : {
        transfer_failed: t("intents.own.track.notSentHint", params),
        refunded: t("intents.own.track.refundedHint", params),
        failed: t("intents.own.track.failedHint"),
      }[conversion.phase as "transfer_failed" | "refunded" | "failed"];

  return (
    <Screen
      title={t("intents.own.done.title")}
      onBack={onHome}
      backLabel={t("common.back")}
      footer={
        <>
          {conversion.phase !== "failed" && (
            <Button variant="black" onClick={onRetry}>
              {t("intents.own.track.retry")}
            </Button>
          )}
          <Button variant="secondary" className="mt-3" onClick={onHome}>
            {t("intents.done.backHome")}
          </Button>
        </>
      }
    >
      <StatusCard label={t(lapsed ? "intents.own.track.notConfirmed" : "intents.own.track.failed")} caption={hint} className="bg-text-tertiary">
        <p style={typography.display4}>
          {conversion.amountFormatted} {conversion.symbol}
        </p>
      </StatusCard>
      {conversion.phase === "failed" && (
        <Card className="mt-4 px-5 py-4">
          <AddressChunks address={conversion.depositAddress} />
        </Card>
      )}
      {conversion.transferTxHash && (
        <Card className="mt-4 px-5 py-3">
          <TransferRow conversion={conversion} />
        </Card>
      )}
    </Screen>
  );
}

function ConversionDone({ conversion, onDone }: { conversion: OwnWalletConversion; onDone: () => void }) {
  const { t, language } = useI18n();
  const params = { network: findNetwork(conversion.network).name, symbol: conversion.symbol, amount: conversion.amountFormatted };
  const received = conversion.receivedFormatted ?? conversion.amountOutFormatted;

  return (
    <Screen
      title={t("intents.own.done.title")}
      onBack={onDone}
      backLabel={t("common.back")}
      footer={
        <Button variant="black" onClick={onDone}>
          {t("intents.own.done.button")}
        </Button>
      }
    >
      <div className="mt-6 flex flex-col items-center text-center">
        <span className="flex h-18 w-18 items-center justify-center rounded-full bg-mint-light text-success">
          <Check size={32} strokeWidth={3} />
        </span>
        <p style={typography.display3} className="mt-5">
          +{received} USDC
        </p>
        <p style={typography.body3} className="mt-1 text-text-tertiary">
          {t("intents.own.done.subtitle")}
        </p>
      </div>

      <Card className="mt-8 px-5 py-3">
        <DetailRow label={t("intents.own.track.sent")} value={t("intents.own.amountOn", params)} />
        {/* Only here, after it settled: never before the user confirms. */}
        <NetworkCostRow cost={parseNetworkCost(conversion.networkCost)} />
        <DetailRow label={t("intents.done.date")} value={formatDayAndTime(conversion.completedAt ?? conversion.createdAt, language)} />
        <TransferRow conversion={conversion} />
      </Card>
    </Screen>
  );
}

/** Links the transfer the user signed on Ethereum, Arbitrum or Optimism. */
function TransferRow({ conversion }: { conversion: OwnWalletConversion }) {
  const { t } = useI18n();
  const url = conversion.transferTxHash ? explorerTxUrl(conversion.network, conversion.transferTxHash) : null;
  if (!url) return null;
  return (
    <DetailRow
      label={t("intents.own.track.transfer")}
      value={
        <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary">
          {t("intents.own.track.view")}
          <ExternalLink size={14} />
        </a>
      }
    />
  );
}
