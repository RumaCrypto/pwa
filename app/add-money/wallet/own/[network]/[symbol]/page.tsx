"use client";

import { useEffect, useRef, useState } from "react";
import { notFound, useParams, useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import { isAddress, type Address } from "viem";

import { Screen } from "@/components/ui/screen";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DetailRow } from "@/components/ui/detail-row";
import { useBelowMinText } from "@/components/cashflow/own-wallet-below-min";
import { typography } from "@/constants/typography";

import { FLAGS } from "@/lib/flags";
import { describeCauses } from "@/lib/gas/gas-error";
import { useI18n } from "@/lib/i18n/i18n-context";
import { requestWithdrawEstimate } from "@/lib/intents/api";
import { isNoLiquidity } from "@/lib/intents/error-text";
import { findNetwork, type IntentsToken } from "@/lib/intents/networks";
import { canPayGas, canReturnBelowMin, classifyOwnBalance, formatTokenAmount, isBelowMin, spendableAmount, type GasPrices, type OwnWalletBalance } from "@/lib/intents/own-wallet/balances";
import { ownWalletToken, type OwnWalletNetwork, type OwnWalletToken } from "@/lib/intents/own-wallet/config";
import { activeConversionFor } from "@/lib/intents/own-wallet/conversions";
import { convertButtonKey, sentOnce } from "@/lib/intents/own-wallet/convert-progress";
import type { ConversionProgress } from "@/lib/intents/own-wallet/execute";
import { buildConversionQuoteRequest } from "@/lib/intents/own-wallet/quote";
import { paysOwnGas, receiveLabelKey } from "@/lib/intents/own-wallet/gas-hold-back";
import { formatMinimum } from "@/lib/intents/own-wallet/convert-minimum";
import { useConvertMinimums } from "@/lib/intents/own-wallet/use-convert-minimums";
import { useOwnWalletBalances } from "@/lib/intents/own-wallet/use-own-wallet-balances";
import { ConversionPriceRefused, type ShownEstimate } from "@/lib/intents/own-wallet/run-conversion";
import {
  conversionToTrack,
  ownBalancePath,
  trackPath,
  useConversion,
  useIntentsTokens,
  useOwnWalletErrorText,
  useSponsorship,
} from "@/lib/intents/own-wallet/use-conversion";

/** Liquidity comes and goes: how often to ask again while there is none. */
const LIQUIDITY_RETRY_MS = 30_000;

export default function OwnBalancePage() {
  if (!FLAGS.ownWalletDeposits) notFound();
  const params = useParams<{ network: string; symbol: string }>();
  const route = ownWalletToken(params.network, params.symbol);
  if (!route) notFound();
  return <OwnBalance network={route.network} token={route.token} />;
}

/** "Convertir" for a convertible balance, "Por revisar" for one Aurora cannot take, "Monto bajo el mínimo" for one not worth converting today. */
function OwnBalance({ network, token }: { network: OwnWalletNetwork; token: OwnWalletToken }) {
  const { t } = useI18n();
  const { user } = usePrivy();
  const owner = user?.wallet?.address && isAddress(user.wallet.address) ? (user.wallet.address as Address) : undefined;
  const { balances, gasPrices } = useOwnWalletBalances(owner, { poll: false });
  const { tokens, failed } = useIntentsTokens();
  const sponsorship = useSponsorship();
  const params = { network: findNetwork(network).name, symbol: token.symbol };

  const balance = balances?.find((b) => b.network === network && b.token.symbol === token.symbol) ?? null;
  const status = balance && tokens && sponsorship ? classifyOwnBalance(balance, tokens, sponsorship, gasPrices) : null;

  if (status?.kind === "convertible" && balance && owner && tokens) return <Convert balance={balance} convertible={status} owner={owner} tokens={tokens} gasPrices={gasPrices} />;
  if (status?.kind === "review" && balance && sponsorship) return <Review balance={balance} canSend={canPayGas(balance.network, balance.token, sponsorship)} />;
  if (status && isBelowMin(status) && balance) return <Review balance={balance} canSend={canReturnBelowMin(status)} belowMin={{ minUsd: status.minUsd }} />;

  const message =
    !owner ? t("cashflow.receive.noWallet")
    : failed ? t("intents.own.tokensFailed")
    : balances && !balance ? t("intents.own.convert.empty", params)
    : t("common.loading");
  return (
    <Screen title={t("intents.own.convert.title")} backLabel={t("common.back")}>
      <p style={typography.body3} className="text-text-secondary">
        {message}
      </p>
    </Screen>
  );
}

function Convert({
  balance,
  convertible,
  owner,
  tokens,
  gasPrices,
}: {
  balance: OwnWalletBalance;
  convertible: { assetId: string; priceUsd: number };
  owner: Address;
  tokens: readonly IntentsToken[];
  gasPrices: GasPrices;
}) {
  const router = useRouter();
  const { t, language } = useI18n();
  const { getAccessToken } = usePrivy();
  const convert = useConversion();
  const errorText = useOwnWalletErrorText();

  const amount = spendableAmount(balance);
  const shown = formatTokenAmount(amount, balance.token.decimals, language);
  const params = { network: findNetwork(balance.network).name, symbol: balance.token.symbol, amount: shown };

  const { assetId } = convertible;
  // What the user reads; the live quote must still hold it.
  const [estimate, setEstimate] = useState<ShownEstimate & { formatted: string } | null | "failed" | "noLiquidity">(null);
  const [estimateNonce, setEstimateNonce] = useState(0);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<ConversionProgress["step"] | null>(null);
  // Set once the screen moved to tracking: the conversion keeps running and reports there.
  const left = useRef(false);
  const [error, setError] = useState<unknown>(null);
  // A ref, not state: a second tap in the same frame must already see it.
  const locked = useRef(false);

  // A conversion already under way is tracked, not offered again.
  useEffect(() => {
    const active = activeConversionFor(localStorage, balance.network, balance.token.symbol, new Date());
    if (active) router.replace(trackPath(active));
  }, [balance.network, balance.token.symbol, router]);

  useEffect(() => {
    const controller = new AbortController();
    const request = buildConversionQuoteRequest({ assetId, amount, owner, dry: true, now: new Date() });
    getAccessToken()
      .then((token) => requestWithdrawEstimate(request, token, controller.signal))
      .then((result) => setEstimate({ amount, estimate: result, formatted: result.amountOutFormatted }))
      .catch((err) => {
        if (controller.signal.aborted) return;
        console.error("Failed to estimate the conversion", err);
        setEstimate(isNoLiquidity(err) ? "noLiquidity" : "failed");
      });
    return () => controller.abort();
  }, [assetId, amount, owner, getAccessToken, estimateNonce]);

  const noLiquidity = estimate === "noLiquidity";
  // Asked only when it matters: this amount was refused.
  const minimum = useConvertMinimums(balance.network, [balance.token], { owner, tokens, gasPrices, ready: noLiquidity })?.[0];
  useEffect(() => {
    if (!noLiquidity) return;
    const timer = setTimeout(() => setEstimateNonce((n) => n + 1), LIQUIDITY_RETRY_MS);
    return () => clearTimeout(timer);
  }, [noLiquidity, estimateNonce]);

  const handleConvert = async () => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError(null);
    setStep(null);
    const onSent = sentOnce((conversion) => {
      left.current = true;
      router.replace(trackPath(conversion));
    });
    try {
      const conversion = await convert(balance, convertible, estimate && typeof estimate !== "string" ? estimate : undefined, (progress) => {
        setStep(progress.step);
        onSent(progress);
      });
      if (!left.current) router.replace(trackPath(conversion));
    } catch (err) {
      if (left.current) return;
      const tracked = conversionToTrack(err, balance);
      if (tracked) return router.replace(trackPath(tracked));
      console.error(`Own-wallet conversion failed\n${describeCauses(err)}`, err);
      // Gone since the estimate: the screen says so, no need for an error too.
      if (isNoLiquidity(err)) setEstimate("noLiquidity");
      else setError(err ?? new Error("Unknown error"));
      // The price moved: show the new estimate before the user confirms again.
      if (err instanceof ConversionPriceRefused && err.reason === "moved") {
        setEstimate(null);
        setEstimateNonce((n) => n + 1);
      }
      locked.current = false;
      setBusy(false);
      setStep(null);
    }
  };

  const receive =
    estimate === null ? t("intents.own.convert.estimating") : estimate === "failed" ? t("intents.own.convert.estimateFailed") : estimate === "noLiquidity" ? t("intents.own.convert.unavailable") : `${estimate.formatted} USDC`;

  return (
    <Screen
      title={t("intents.own.convert.title")}
      backLabel={t("common.back")}
      footer={
        <>
          <Button variant="black" onClick={handleConvert} disabled={busy || estimate === null || noLiquidity}>
            {busy ? t(convertButtonKey(step)) : t("intents.own.convert.confirm")}
          </Button>
          <Button variant="secondary" className="mt-3" onClick={() => router.replace("/home")} disabled={busy}>
            {t("intents.own.convert.notNow")}
          </Button>
          {error != null && (
            <p style={typography.body5} className="mt-3 text-center text-danger">
              {errorText(error, balance.network, balance.token)}
            </p>
          )}
        </>
      }
    >
      <h2 style={typography.display3} className="mb-3">
        {t("intents.own.convert.heading", params)}
      </h2>
      <p style={typography.body3} className="text-text-tertiary">
        {t("intents.own.convert.body", params)}
      </p>

      <Card className="mt-6 px-5 py-3">
        <DetailRow label={t("intents.own.convert.have")} value={t("intents.own.amountOn", params)} />
        <DetailRow label={t(receiveLabelKey(balance.token))} value={receive} emphasis />
        {noLiquidity && minimum && <DetailRow label={t("intents.own.minimum.label")} value={formatMinimum(minimum.amount, minimum.symbol, language)} />}
      </Card>

      {noLiquidity ? (
        <Callout tone="warning" className="mt-4">
          {t("intents.own.convert.noLiquidity", params)}
        </Callout>
      ) : (
        <p style={typography.body5} className="mt-3 text-text-secondary">
          {paysOwnGas(balance.token) && `${t("intents.own.gasNote", params)} `}
          {t("intents.own.convert.later")}
        </p>
      )}
    </Screen>
  );
}

/**
 * `canSend` false: "Devolver" would fail (nothing pays its gas) or not be worth it (under USD 1); support is the way.
 * `belowMin`: arrived, but under the minimum to convert.
 */
function Review({ balance, canSend, belowMin }: { balance: OwnWalletBalance; canSend: boolean; belowMin?: { minUsd: number | null } }) {
  const router = useRouter();
  const { t, language } = useI18n();
  const belowMinText = useBelowMinText();
  const params = {
    network: findNetwork(balance.network).name,
    symbol: balance.token.symbol,
    // Below the minimum shows everything that arrived, ETH's reserve included.
    amount: formatTokenAmount(belowMin ? balance.amount : spendableAmount(balance), balance.token.decimals, language),
  };

  return (
    <Screen
      title={t(belowMin ? "intents.own.belowMin.title" : "intents.own.review.title")}
      backLabel={t("common.back")}
      footer={
        canSend ? (
          <>
            <Button variant="black" onClick={() => router.push(`${ownBalancePath(balance.network, balance.token.symbol)}/return`)}>
              {t("intents.own.review.return")}
            </Button>
            <Button variant="secondary" className="mt-3" onClick={() => router.push("/help")}>
              {t("intents.own.review.support")}
            </Button>
          </>
        ) : (
          <Button variant="black" onClick={() => router.push("/help")}>
            {t("intents.own.review.support")}
          </Button>
        )
      }
    >
      <div className="mt-6 mb-6 flex flex-col items-center text-center">
        <span style={typography.display3} className="flex h-18 w-18 items-center justify-center rounded-full bg-warning-background text-warning">
          !
        </span>
        <p style={typography.display3} className="mt-4">
          {params.amount} {params.symbol}
        </p>
        <p style={typography.body3} className="mt-1 text-text-tertiary">
          {t("intents.own.review.where", params)}
        </p>
      </div>
      {belowMin ? (
        <Callout tone="warning">{belowMinText(balance.network, balance.token.symbol, belowMin.minUsd)}</Callout>
      ) : (
        <Callout tone="warning">{t(canSend ? "intents.own.review.body" : "intents.own.review.noGas", params)}</Callout>
      )}
    </Screen>
  );
}
