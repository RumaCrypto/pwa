"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";

import { Screen } from "@/components/ui/screen";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ListRow } from "@/components/ui/list-row";
import { Keypad } from "@/components/ui/keypad";
import { typography } from "@/constants/typography";

import { useI18n } from "@/lib/i18n/i18n-context";
import { LOCALES } from "@/lib/i18n/languages";
import { useResidency } from "@/lib/settings/residency-context";
import { countryName, formatLocalPayoutReference, localPayoutLabel, packLocalPayoutReference } from "@/lib/contacts/contacts";
import { currencyForCountry } from "@/lib/money/currencies";
import { useWithdraw } from "@/lib/withdraw/withdraw-context";
import { useRate } from "@/lib/money/rates";
import { useMoney } from "@/lib/money/money-context";
import { appendDecimal, appendDigit, backspace, formatDraft, toMoney } from "@/lib/money/amount-input";
import { convert } from "@/lib/money/money";
import { buildQuote } from "@/lib/send/quote";
import { useUsdcBalance } from "@/hooks/use-usdc-balance";
import { useLimits } from "@/lib/limits/limits-context";
import { balanceToMoney, fitsBalance, maxSend, sendCosts, shareOfMax, toDraft } from "@/lib/withdraw/amount";
import { useFeeLabels } from "@/lib/fees/use-fee-labels";
import { useP2pFees } from "@/lib/fees/use-p2p-fees";
import { usePrivy } from "@privy-io/react-auth";

/** Shares of the most the user can send once the fee is counted; 100 is "Max". */
const SHARES = [25, 50, 100] as const;

export default function WithdrawAmountStep() {
  const router = useRouter();
  const { t, language } = useI18n();
  const { country, loaded } = useResidency();
  const { details, draft, setDraft, setQuote } = useWithdraw();
  const { format } = useMoney();
  const { user } = usePrivy();
  const { balance, error: balanceError } = useUsdcBalance(user?.wallet?.address);
  // The payout settles in the user's own corridor, which is what the shared limits read.
  const { limits } = useLimits();

  const target = (country && currencyForCountry(country)) || "USD";
  // Sell-side rate, since this quotes what the user gets for selling USDC.
  const { rate, loading, error } = useRate("USD", target, country ?? undefined);

  const hasDetails = Object.keys(details).length > 0;

  // p2p.me's small-order fee, held back by Max; when it applies Ruma drops its minimum.
  const fees = useP2pFees(country);
  const feeLabels = useFeeLabels();

  useEffect(() => {
    // Details live in memory only for the session's flow; a reload restarts at step one.
    if (loaded && (!country || !hasDetails)) router.replace("/withdraw/bank");
  }, [loaded, country, hasDetails, router]);

  if (!country || !hasDetails) return null;

  const send = toMoney(draft, "USD");
  const receive = rate !== null ? convert(send, rate, target) : null;
  const available = balance !== null ? balanceToMoney(balance) : null;
  // The fee leaves the balance too, so the check is on the total, not just the send.
  const overBalance = available !== null && !fitsBalance(send, available, fees);
  // The limit caps the USDC sold, not the fiat paid out. Unknown until read; the contract stays the final word.
  const sellLimit = limits ? limits.sell : null;
  // What can actually go out: the balance after the fee, capped at the sell limit.
  const max = available !== null ? maxSend(available, sellLimit, fees) : null;
  // Itemized for what's typed, or for Max before typing, so Available explains itself.
  const costed = send.amount > 0n ? send : max && max.amount > 0n ? max : null;
  const costs = costed ? sendCosts(costed, fees) : null;
  const canUseShares = max !== null && max.amount > 0n;
  const overLimit = sellLimit !== null && send.amount > sellLimit.amount;
  const ready = send.amount > 0n && rate !== null && !overBalance && !overLimit;

  const separator =
    new Intl.NumberFormat(LOCALES[language]).formatToParts(1.1).find((p) => p.type === "decimal")?.value ??
    ".";

  const handleContinue = () => {
    if (rate === null) return;
    setQuote(buildQuote(send, rate, target, new Date(), { p2pFees: fees }));
    router.push("/withdraw/bank/review");
  };

  return (
    <Screen
      title={t("withdrawFlow.amount.title")}
      backLabel={t("common.back")}
      step={{ current: 2, total: 3 }}
      footer={
        <Button onClick={handleContinue} disabled={!ready}>
          {t("cashflow.continue")}
        </Button>
      }
    >
      <Card>
        <ListRow
          title={localPayoutLabel(country) ?? ""}
          subtitle={`${countryName(country, language)} · ${
            formatLocalPayoutReference(country, packLocalPayoutReference(country, details), language)
          }`}
          trailing={
            <span style={typography.body3} className="shrink-0 text-text-secondary">
              {t("sendFlow.step2.change")}
            </span>
          }
          onClick={() => router.replace("/withdraw/bank")}
        />
      </Card>

      <Card className="mt-4 px-5 py-5">
        <p style={typography.body3} className="text-text-tertiary">
          {t("sendFlow.step2.youSend")}
        </p>
        <p style={typography.display2} className="mt-1 break-all">
          <small className="text-3xl opacity-50">$</small>
          {formatDraft(draft, LOCALES[language], "USD") || "0"}
        </p>
        {/* What can actually leave once the fee and the sell limit are counted, next to the shortcuts that use it. */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <p style={typography.body4} className="whitespace-nowrap text-text-secondary">
            {max !== null ? (
              t("withdrawFlow.amount.available", { amount: format(max) })
            ) : balanceError ? (
              t("withdrawFlow.amount.available", { amount: "—" })
            ) : (
              <span aria-label={t("common.loading")} className="inline-block h-4 w-28 animate-pulse rounded bg-card align-middle" />
            )}
          </p>
          <div className="flex shrink-0 gap-1">
            {SHARES.map((percent) => {
              const share = available ? shareOfMax(available, percent, sellLimit, fees) : null;
              const active = draft !== "" && share !== null && share.amount === send.amount;
              return (
                <button
                  key={percent}
                  disabled={!canUseShares}
                  aria-pressed={active}
                  onClick={() => share && setDraft(toDraft(share))}
                  style={typography.label4}
                  className={clsx(
                    "h-8 rounded-full border px-2.5 transition-colors disabled:opacity-40",
                    active ? "border-primary bg-primary-light text-primary-dark" : "border-border-light bg-white active:bg-card"
                  )}
                >
                  {percent === 100 ? t("withdrawFlow.form.max") : `${percent}%`}
                </button>
              );
            })}
          </div>
        </div>

        {costs && (
          <dl style={typography.body4} className="mt-4 space-y-1.5 border-t border-border-light pt-4">
            <CostRow
              label={costs.atMinimum ? t("withdrawFlow.costs.feeMin") : t("withdrawFlow.costs.fee", { percent: feeLabels.ramp })}
              value={format(costs.fee)}
            />
            {costs.orderFee.amount > 0n && <CostRow label={t("withdrawFlow.costs.orderFee")} value={format(costs.orderFee)} />}
            <CostRow label={t("withdrawFlow.costs.network")} value={t("withdrawFlow.costs.upTo", { amount: format(costs.network) })} />
            <CostRow label={t("withdrawFlow.costs.total")} value={format(costs.total)} strong />
          </dl>
        )}

        <div className="my-4 border-t border-border-light" />

        <p style={typography.body4} className={clsx(error ? "text-danger" : "text-primary-dark")}>
          {loading
            ? t("sendFlow.step2.rateLoading")
            : error
              ? t("sendFlow.step2.rateError")
              : t("sendFlow.step2.rate", {
                  from: "USD",
                  rate: new Intl.NumberFormat(LOCALES[language], { maximumFractionDigits: 2 }).format(rate ?? 0),
                  to: target,
                })}
        </p>

        <p style={typography.body3} className="mt-4 text-text-tertiary">
          {t("withdrawFlow.amount.receive")}
        </p>
        <p style={typography.heading1} className="mt-0.5">
          {receive ? format(receive) : "—"}
        </p>
      </Card>

      {overBalance && (
        <p style={typography.body4} className="mt-3 text-danger">
          {t("withdrawFlow.amount.overBalance")}
        </p>
      )}

      {overLimit && !overBalance && (
        <p style={typography.body4} className="mt-3 text-danger">
          {t("sendFlow.step2.overLimit", { limit: format(sellLimit!) })}
        </p>
      )}

      <div className="mt-5">
        <Keypad
          decimalSeparator={separator}
          backspaceLabel={t("common.back")}
          onDigit={(digit) => setDraft(appendDigit(draft, digit))}
          onDecimal={() => setDraft(appendDecimal(draft))}
          onBackspace={() => setDraft(backspace(draft))}
        />
      </div>
    </Screen>
  );
}

function CostRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className={strong ? "text-text" : "text-text-tertiary"}>{label}</dt>
      <dd className={strong ? "font-semibold text-text" : "text-text-secondary"}>{value}</dd>
    </div>
  );
}
