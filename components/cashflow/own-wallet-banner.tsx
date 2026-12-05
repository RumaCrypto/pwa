"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import { isAddress, type Address } from "viem";

import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ListRow } from "@/components/ui/list-row";
import { NetworkLogo, NetworkLogoStack } from "@/components/ui/network-logos";

import { FLAGS } from "@/lib/flags";
import { describeCauses } from "@/lib/gas/gas-error";
import { useI18n } from "@/lib/i18n/i18n-context";
import { findNetwork } from "@/lib/intents/networks";
import { autoConvertCandidates, balanceRow, classifyOwnBalance, formatTokenAmount, isBelowMin, shownAmount, type OwnWalletBalance } from "@/lib/intents/own-wallet/balances";
import { useConvertMode } from "@/lib/intents/own-wallet/convert-mode";
import { activeConversionFor, isLeftover } from "@/lib/intents/own-wallet/conversions";
import { claimAutoAttempt, wasAutoAttempted } from "@/lib/intents/own-wallet/run-conversion";
import { useOwnWalletBalances } from "@/lib/intents/own-wallet/use-own-wallet-balances";
import {
  conversionToTrack,
  ownBalancePath,
  refreshOpenConversions,
  trackPath,
  useConversion,
  useIntentsTokens,
  useSponsorship,
} from "@/lib/intents/own-wallet/use-conversion";

const keyOf = (b: OwnWalletBalance) => `${b.network}:${b.token.symbol}`;

/** On home: a row per own-wallet balance to convert (manual) or review; in auto, opening the app converts. */
export function OwnWalletBanner() {
  // FLAGS is fixed at build time, so this never changes the hook order.
  if (!FLAGS.ownWalletDeposits) return null;
  return <Banner />;
}

function Banner() {
  const [convertMode] = useConvertMode();
  const router = useRouter();
  const { t, language } = useI18n();
  const { user, getAccessToken } = usePrivy();
  const owner = user?.wallet?.address && isAddress(user.wallet.address) ? (user.wallet.address as Address) : undefined;
  const { balances, gasPrices } = useOwnWalletBalances(owner, { poll: false });
  const { tokens } = useIntentsTokens();
  const sponsorship = useSponsorship();
  const convert = useConversion();

  // Open conversions are checked with Aurora first, so a stale one does not block its token.
  const [settled, setSettled] = useState(false);
  // Auto conversions being started from here, hidden until they resolve.
  const [starting, setStarting] = useState<ReadonlySet<string>>(new Set());
  const navigated = useRef(false);

  useEffect(() => {
    let cancelled = false;
    refreshOpenConversions(getAccessToken)
      .catch((err) => console.error("Failed to refresh conversions", err))
      .finally(() => !cancelled && setSettled(true));
    return () => {
      cancelled = true;
    };
  }, [getAccessToken]);

  const items =
    balances && tokens && sponsorship && settled
      ? balances
          .map((balance) => ({ balance, status: classifyOwnBalance(balance, tokens, sponsorship, gasPrices) }))
          .filter(({ balance, status }) => {
            // What our own conversion or return left (reserve, hold-back) is not a deposit.
            if (owner && isLeftover(localStorage, owner, balance)) return false;
            // Every balance that arrived is shown; below the minimum only to inform.
            if (balanceRow(status) !== "convert") return true;
            if (starting.has(keyOf(balance))) return false;
            if (activeConversionFor(localStorage, balance.network, balance.token.symbol, new Date())) return false;
            // Auto shows a convertible balance only after its attempt failed, so the user can retry.
            return convertMode === "manual" || wasAutoAttempted(balance);
          })
      : [];

  useEffect(() => {
    if (convertMode !== "auto" || !balances || !tokens || !sponsorship || !settled) return;
    const candidates = autoConvertCandidates(
      balances,
      (balance) => classifyOwnBalance(balance, tokens, sponsorship, gasPrices),
      (balance) =>
        (owner !== undefined && isLeftover(localStorage, owner, balance)) ||
        activeConversionFor(localStorage, balance.network, balance.token.symbol, new Date()) !== undefined,
    );
    for (const { balance, status } of candidates) {
      if (!claimAutoAttempt(balance)) continue;
      const key = keyOf(balance);
      /* eslint-disable-next-line react-hooks/set-state-in-effect -- hides the row while its conversion starts */
      setStarting((s) => new Set(s).add(key));
      const open = (path: string) => {
        if (navigated.current) return;
        navigated.current = true;
        router.push(path);
      };
      convert(balance, status)
        .then((conversion) => open(trackPath(conversion)))
        .catch((err) => {
          const tracked = conversionToTrack(err, balance);
          if (tracked) return open(trackPath(tracked));
          console.error(`Own-wallet auto conversion failed\n${describeCauses(err)}`, err);
        })
        .finally(() =>
          setStarting((s) => {
            const next = new Set(s);
            next.delete(key);
            return next;
          })
        );
    }
  }, [convertMode, balances, gasPrices, tokens, sponsorship, settled, owner, convert, router]);

  if (items.length === 0) return null;

  // Several: one summary row to the full list, so the main actions keep their place.
  if (items.length > 1) {
    const networks = [...new Set(items.map(({ balance }) => balance.network))].map(findNetwork);
    const ready = items.filter(({ status }) => status.kind === "convertible").length;
    return (
      <Card className="mt-4">
        <ListRow
          leading={<NetworkLogoStack networks={networks} max={3} />}
          title={t("intents.own.banner.many", { count: items.length })}
          subtitle={ready === 0 ? undefined : ready === 1 ? t("intents.own.banner.readyOne") : t("intents.own.banner.ready", { count: ready })}
          trailing={<Badge variant={ready > 0 ? "dark" : "outline"}>{t("intents.own.banner.view")}</Badge>}
          onClick={() => router.push("/add-money/wallet/own/history")}
        />
      </Card>
    );
  }

  return (
    <Card divided className="mt-4">
      {items.map(({ balance, status }) => {
        const params = {
          network: findNetwork(balance.network).name,
          symbol: balance.token.symbol,
          amount: formatTokenAmount(shownAmount(balance, status), balance.token.decimals, language),
        };
        const view = status.kind !== "convertible";
        const subtitle =
          status.kind === "review" ? t("intents.own.banner.review")
          : isBelowMin(status) ? t("intents.own.banner.belowMin")
          : t("intents.own.banner.convertible");
        return (
          <ListRow
            key={keyOf(balance)}
            leading={<NetworkLogo network={findNetwork(balance.network)} />}
            title={t("intents.own.amountOn", params)}
            subtitle={subtitle}
            trailing={<Badge variant={view ? "outline" : "dark"}>{view ? t("intents.own.banner.view") : t("intents.own.banner.convert")}</Badge>}
            onClick={() => router.push(ownBalancePath(balance.network, balance.token.symbol))}
          />
        );
      })}
    </Card>
  );
}
