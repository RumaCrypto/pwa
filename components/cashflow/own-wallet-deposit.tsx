"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import { Copy } from "lucide-react";
import { isAddress, type Address } from "viem";

import { Screen } from "@/components/ui/screen";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Badge } from "@/components/ui/badge";
import { QrCode } from "@/components/ui/qr-code";
import { AddressText } from "@/components/cashflow/address-text";
import { useBelowMinText } from "@/components/cashflow/own-wallet-below-min";
import { typography } from "@/constants/typography";

import { describeCauses } from "@/lib/gas/gas-error";
import { useI18n } from "@/lib/i18n/i18n-context";
import { LOCALES } from "@/lib/i18n/languages";
import type { Network } from "@/lib/intents/networks";
import {
  canPayGas,
  canReturnBelowMin,
  classifyOwnBalance,
  formatTokenAmount,
  heldConvertible,
  isBelowMin,
  type BalanceStatus,
  type OwnWalletBalance,
} from "@/lib/intents/own-wallet/balances";
import { OWN_WALLET_TOKENS, type OwnWalletNetwork } from "@/lib/intents/own-wallet/config";
import { useConvertMode } from "@/lib/intents/own-wallet/convert-mode";
import { arrivals, claimAutoAttempt } from "@/lib/intents/own-wallet/run-conversion";
import { gasShortfall } from "@/lib/intents/own-wallet/gas-hold-back";
import { isLeftover } from "@/lib/intents/own-wallet/conversions";
import { formatMinimum } from "@/lib/intents/own-wallet/convert-minimum";
import { useConvertMinimums } from "@/lib/intents/own-wallet/use-convert-minimums";
import { useOwnWalletBalances } from "@/lib/intents/own-wallet/use-own-wallet-balances";
import {
  conversionToTrack,
  ownBalancePath,
  trackPath,
  useConversion,
  useIntentsTokens,
  useOwnWalletErrorText,
  useSponsorship,
} from "@/lib/intents/own-wallet/use-conversion";

/**
 * "Tu dirección" on Ethereum, Arbitrum, Optimism and BNB Smart Chain: the user's own wallet, the
 * same as on Base. Watches it while open; a deposit that arrives opens
 * "Convertir" (manual), starts the conversion (auto) or opens "Por revisar"
 * or "Monto bajo el mínimo".
 */
export function OwnWalletDeposit({ network }: { network: Network & { id: OwnWalletNetwork } }) {
  const router = useRouter();
  const [convertMode] = useConvertMode();
  const { t, language } = useI18n();
  const { user } = usePrivy();
  const owner = user?.wallet?.address && isAddress(user.wallet.address) ? (user.wallet.address as Address) : undefined;

  const { balances, gasPrices } = useOwnWalletBalances(owner, { poll: true });
  const { tokens, failed: tokensFailed } = useIntentsTokens();
  const sponsorship = useSponsorship();
  const convert = useConversion();
  const errorText = useOwnWalletErrorText();

  // What was there when the screen opened: only what arrives after it is acted on.
  const baseline = useRef<OwnWalletBalance[] | null>(null);
  const acting = useRef(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<{ err: unknown; balance: OwnWalletBalance } | null>(null);
  // Arrived, but Aurora's token list failed, so it can't be classified here.
  const [arrived, setArrived] = useState<OwnWalletBalance | null>(null);
  // Arrived under the minimum to convert: shown here, nothing offered but returning from USD 1.
  const [small, setSmall] = useState<{ balance: OwnWalletBalance; status: Extract<BalanceStatus, { kind: "below_min" | "dust" }> } | null>(null);
  const belowMinText = useBelowMinText();
  // What was already there when the screen opened; a balance under the minimum is shown, not waited on.
  const [initial, setInitial] = useState<OwnWalletBalance[] | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    // The baseline needs only balances, so a deposit during the token load still counts as new.
    if (!balances || acting.current) return;
    if (!baseline.current) {
      baseline.current = balances;
      /* eslint-disable-next-line react-hooks/set-state-in-effect -- keeps the first read to show what is already there */
      setInitial(balances);
      return;
    }
    const fresh = arrivals(baseline.current, balances, network.id);
    if (fresh.length === 0) return;
    if (tokensFailed) {
      /* eslint-disable-next-line react-hooks/set-state-in-effect -- says it arrived though it can't be classified */
      setArrived(fresh[0]);
      return;
    }
    if (!tokens || !sponsorship) return;
    for (const balance of fresh) {
      const status = classifyOwnBalance(balance, tokens, sponsorship, gasPrices);
      if (isBelowMin(status)) {
        // The baseline stays, so more of it arriving adds up and is handled again.
        /* eslint-disable-next-line react-hooks/set-state-in-effect -- shows a deposit under the minimum */
        setSmall((current) =>
          current && current.balance.token.symbol === balance.token.symbol && current.balance.amount === balance.amount && current.status.kind === status.kind && current.status.minUsd === status.minUsd
            ? current
            : { balance, status },
        );
        continue;
      }
      acting.current = true;
      if (status.kind === "convertible" && convertMode === "auto" && claimAutoAttempt(balance)) {
        /* eslint-disable-next-line react-hooks/set-state-in-effect -- shows progress while the arrival converts */
        setStarting(true);
        setError(null);
        convert(balance, status)
          .then((conversion) => router.replace(trackPath(conversion)))
          .catch((err) => {
            const tracked = conversionToTrack(err, balance);
            if (tracked) return router.replace(trackPath(tracked));
            console.error(`Own-wallet conversion failed\n${describeCauses(err)}`, err);
            setError({ err: err ?? new Error("Unknown error"), balance });
            setStarting(false);
            // The failed amount is now the baseline; a later arrival is handled again.
            baseline.current = balances;
            acting.current = false;
          });
      } else {
        router.push(ownBalancePath(network.id, balance.token.symbol));
      }
      return;
    }
  }, [convertMode, balances, gasPrices, tokens, tokensFailed, sponsorship, network.id, convert, router]);

  const copy = async () => {
    if (!owner) return;
    await navigator.clipboard.writeText(owner);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const params = { network: network.name };
  // What was there on open (the baseline stays, so top-ups still arrive): a convertible balance is offered.
  const classifyHere = (b: OwnWalletBalance) => classifyOwnBalance(b, tokens!, sponsorship!, gasPrices);
  const ours = (b: OwnWalletBalance) => isLeftover(localStorage, owner!, b);
  const canClassify = initial && tokens && sponsorship && owner;
  // Never invites a token whose gas nobody pays: it would arrive only to stay "Por revisar".
  const accepted = OWN_WALLET_TOKENS[network.id].filter((token) => canPayGas(network.id, token, sponsorship ?? { eth: [], arb: [], op: [], bsc: [] }));
  const minimums = useConvertMinimums(network.id, accepted, { owner, tokens, gasPrices, ready: balances !== null && sponsorship !== null });
  // An arrival wins over both.
  const held = !small && canClassify ? heldConvertible(initial, network.id, classifyHere, ours) : null;
  // Only what arrives during the visit is announced; what was already there shows on home.
  const shown = small;

  return (
    <Screen
      title={t("intents.own.address.title", params)}
      backLabel={t("common.back")}
      footer={
        owner ? (
          <>
            <Button variant="black" onClick={copy}>
              <Copy size={18} />
              {copied ? t("cashflow.receive.copied") : t("cashflow.receive.copy")}
            </Button>
            {error && (
              <>
                <p style={typography.body5} className="mt-3 text-center text-danger">
                  {/* "Leave at least X" can't be acted on here: the arrival converted itself. */}
                  {gasShortfall(error.err) !== null
                    ? t("intents.own.errors.autoNoGas", { network: network.name, action: t("intents.own.convert.confirm") })
                    : errorText(error.err, network.id, error.balance.token)}
                </p>
                {/* A failed automatic conversion can still be done by hand. */}
                <button
                  type="button"
                  style={typography.body4}
                  className="mt-2 block w-full text-center text-primary"
                  onClick={() => router.push(ownBalancePath(network.id, error.balance.token.symbol))}
                >
                  {t("intents.own.convert.confirm")}
                </button>
              </>
            )}
          </>
        ) : undefined
      }
    >
      {!owner ? (
        <p style={typography.body3} className="text-text-secondary">
          {t("cashflow.receive.noWallet")}
        </p>
      ) : (
        <>
          <p style={typography.body5} className="mt-4 flex items-center justify-center gap-2 text-text-tertiary" role="status">
            <span className="h-2 w-2 rounded-full bg-success motion-safe:animate-pulse" aria-hidden />
            {starting
              ? t("intents.own.address.starting")
              : shown
                ? t("intents.own.belowMin.arrived", { amount: formatTokenAmount(shown.balance.amount, shown.balance.token.decimals, language), symbol: shown.balance.token.symbol })
                : arrived
                ? t("intents.own.address.arrived", { symbol: arrived.token.symbol })
                : t("intents.own.address.waiting")}
          </p>

          {shown && !starting && (
            <Callout className="mt-4">
              {belowMinText(network.id, shown.balance.token.symbol, shown.status.minUsd)}
              {canReturnBelowMin(shown.status) && (
                <button
                  type="button"
                  style={typography.body4}
                  className="mt-2 block text-primary"
                  onClick={() => router.push(`${ownBalancePath(network.id, shown.balance.token.symbol)}/return`)}
                >
                  {t("intents.own.review.return")}
                </button>
              )}
            </Callout>
          )}

          {held && !starting && (
            <Callout className="mt-4">
              {t("intents.own.convert.body", params)}
              <button
                type="button"
                style={typography.body4}
                className="mt-2 block text-primary"
                onClick={() => router.push(ownBalancePath(network.id, held.balance.token.symbol))}
              >
                {t("intents.own.convert.confirm")}
              </button>
            </Callout>
          )}

          <div className="mt-5 flex justify-center">
            <QrCode value={owner} size={180} label={t("intents.own.address.label", params)} />
          </div>

          <Card className="mt-4 px-5 py-5 text-center">
            <p style={typography.body3} className="mb-2 text-text-tertiary">
              {t("intents.own.address.label", params)}
            </p>
            <AddressText address={owner} onCopy={copy} />
          </Card>

          <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
            <span style={typography.body4} className="mr-1 text-text-secondary">
              {t("intents.own.address.canSend")}
            </span>
            {accepted.map((token) => (
              <Badge key={token.symbol}>{token.symbol}</Badge>
            ))}
          </div>

          {(minimums === null ? !tokensFailed : minimums.length > 0) && (
            <p style={typography.body5} className="mt-2 text-center text-text-tertiary">
              {t("intents.own.minimum.list", {
                minimums:
                  minimums === null
                    ? t("intents.own.convert.estimating")
                    : new Intl.ListFormat(LOCALES[language], { type: "disjunction" }).format(minimums.map((m) => formatMinimum(m.amount, m.symbol, language))),
              })}
            </p>
          )}

          <Callout tone="warning" className="mt-4">
            {t("intents.own.address.warning")}
          </Callout>

          <button type="button" style={typography.body4} className="mt-4 w-full text-center text-primary" onClick={() => router.push("/add-money/wallet/own/history")}>
            {t("intents.own.history.link")}
          </button>
        </>
      )}
    </Screen>
  );
}
