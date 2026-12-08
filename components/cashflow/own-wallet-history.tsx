"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import { isAddress, type Address } from "viem";

import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ListRow } from "@/components/ui/list-row";
import { NetworkLogo } from "@/components/ui/network-logos";
import { typography } from "@/constants/typography";

import { FLAGS } from "@/lib/flags";
import { relativeDay } from "@/lib/datetime";
import { useI18n } from "@/lib/i18n/i18n-context";
import { findNetwork } from "@/lib/intents/networks";
import { balanceRow, classifyOwnBalance, formatTokenAmount, isBelowMin, shownAmount } from "@/lib/intents/own-wallet/balances";
import { useConvertMode } from "@/lib/intents/own-wallet/convert-mode";
import { wasAutoAttempted } from "@/lib/intents/own-wallet/run-conversion";
import { activeConversionFor, listConversions, type OwnWalletConversion } from "@/lib/intents/own-wallet/conversions";
import { historyConversions } from "@/lib/intents/own-wallet/history";
import { useOwnWalletBalances } from "@/lib/intents/own-wallet/use-own-wallet-balances";
import { ownBalancePath, trackPath, useIntentsTokens, useSponsorship } from "@/lib/intents/own-wallet/use-conversion";

/** Own-wallet deposits: "En curso" (converting, to convert, to review, below the minimum) and "Completados". */
export function OwnWalletHistory() {
  // FLAGS is fixed at build time, so this never changes the hook order.
  if (!FLAGS.ownWalletDeposits) return null;
  return <History />;
}

function History() {
  const [convertMode] = useConvertMode();
  const router = useRouter();
  const { t, language } = useI18n();
  const { user } = usePrivy();
  const owner = user?.wallet?.address && isAddress(user.wallet.address) ? (user.wallet.address as Address) : undefined;
  const { balances, gasPrices } = useOwnWalletBalances(owner, { poll: false });
  const { tokens } = useIntentsTokens();
  const sponsorship = useSponsorship();
  const [conversions, setConversions] = useState<OwnWalletConversion[] | null>(null);

  useEffect(() => {
    /* eslint-disable-next-line react-hooks/set-state-in-effect -- conversions live in localStorage, only there after mount */
    setConversions(listConversions(localStorage));
  }, []);

  if (!conversions) return null;

  const now = new Date();
  const { inProgress, completed } = historyConversions(conversions, now);
  const pending = (balances && tokens && sponsorship ? balances : [])
    .map((balance) => ({ balance, status: classifyOwnBalance(balance, tokens!, sponsorship!, gasPrices) }))
    .filter(({ balance, status }) => {
      // Every balance that arrived is listed; below the minimum only to inform.
      if (balanceRow(status) !== "convert") return true;
      // Auto lists a convertible balance once its attempt failed, so it can be converted by hand.
      return (convertMode === "manual" || wasAutoAttempted(balance)) && !activeConversionFor(localStorage, balance.network, balance.token.symbol, now);
    });

  const logo = (c: OwnWalletConversion["network"]) => <NetworkLogo network={findNetwork(c)} />;

  const conversionRow = (c: OwnWalletConversion) => {
    const done = c.phase === "completed";
    const open = !done && c.phase !== "transfer_failed" && c.phase !== "refunded" && c.phase !== "failed";
    const title = done
      ? `${c.amountFormatted} ${c.symbol} → ${c.receivedFormatted ?? c.amountOutFormatted} USDC`
      : `${c.amountFormatted} ${c.symbol}`;
    return (
      <ListRow
        key={c.depositAddress}
        leading={logo(c.network)}
        title={title}
        subtitle={relativeDay(c.createdAt, language, now)}
        trailing={
          <Badge variant={open ? "dark" : done ? "light" : "outline"}>
            {open ? t("intents.own.history.converting") : done ? t("intents.own.history.done") : t("intents.own.history.notCompleted")}
          </Badge>
        }
        onClick={() => router.push(trackPath(c))}
      />
    );
  };

  if (inProgress.length + pending.length + completed.length === 0) {
    return (
      <p style={typography.body3} className="text-text-secondary">
        {t("intents.own.history.empty")}
      </p>
    );
  }

  return (
    <>
      {inProgress.length + pending.length > 0 && (
        <>
          <h2 style={typography.heading4} className="mb-2">
            {t("intents.own.history.inProgress")}
          </h2>
          <Card divided className="mb-5">
            {inProgress.map(conversionRow)}
            {pending.map(({ balance, status }) => {
              const badge =
                status.kind === "review" ? t("intents.own.history.toReview")
                : isBelowMin(status) ? t("intents.own.history.belowMin")
                : t("intents.own.history.toConvert");
              return (
                <ListRow
                  key={`${balance.network}:${balance.token.symbol}`}
                  leading={logo(balance.network)}
                  title={`${formatTokenAmount(shownAmount(balance, status), balance.token.decimals, language)} ${balance.token.symbol}`}
                  subtitle={findNetwork(balance.network).name}
                  trailing={<Badge variant="outline">{badge}</Badge>}
                  onClick={() => router.push(ownBalancePath(balance.network, balance.token.symbol))}
                />
              );
            })}
          </Card>
        </>
      )}
      {completed.length > 0 && (
        <>
          <h2 style={typography.heading4} className="mb-2">
            {t("intents.own.history.completed")}
          </h2>
          <Card divided>{completed.map(conversionRow)}</Card>
        </>
      )}
    </>
  );
}
