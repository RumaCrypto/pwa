"use client";

import { useRef, useState } from "react";
import { notFound, useParams, useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import { Check, ExternalLink } from "lucide-react";
import { isAddress, type Address } from "viem";

import { Screen } from "@/components/ui/screen";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DetailRow } from "@/components/ui/detail-row";
import { Input } from "@/components/ui/input";
import { NetworkCostRow } from "@/components/cashflow/network-cost-row";
import { typography } from "@/constants/typography";

import { useOwnWalletClient } from "@/hooks/use-own-wallet-client";
import { FLAGS } from "@/lib/flags";
import { findInCauses, gasErrorMessage } from "@/lib/gas/gas-error";
import { networkCostFrom, type NetworkCost } from "@/lib/gas/operating-costs";
import { NotEnoughUsdcForGas } from "@/lib/gas/pimlico/sender";
import { truncateAddress } from "@/lib/format";
import { useI18n } from "@/lib/i18n/i18n-context";
import { useMoney } from "@/lib/money/money-context";
import { explorerTxUrl } from "@/lib/intents/explorers";
import { findNetwork } from "@/lib/intents/networks";
import { isMissingGas, isUserRejection } from "@/lib/intents/withdraw-execution";
import { formatTokenAmount, readOwnWalletBalances, spendableAmount, type OwnWalletBalance } from "@/lib/intents/own-wallet/balances";
import { ownWalletToken, type OwnWalletNetwork, type OwnWalletToken } from "@/lib/intents/own-wallet/config";
import { checkReturnAddress, executeReturn, type ReturnRefusal } from "@/lib/intents/own-wallet/return";
import { useOwnWalletBalances } from "@/lib/intents/own-wallet/use-own-wallet-balances";
import { ownWalletTransfer, useIntentsTokens } from "@/lib/intents/own-wallet/use-conversion";
import { ownWalletClient } from "@/lib/viem";

export default function ReturnPage() {
  if (!FLAGS.ownWalletDeposits) notFound();
  const params = useParams<{ network: string; symbol: string }>();
  const route = ownWalletToken(params.network, params.symbol);
  if (!route) notFound();
  return <Return network={route.network} token={route.token} />;
}

type Sent = { hash: string; amount: bigint; to: Address; cost: NetworkCost };

/** "Devolver": sends the whole balance of one token to an address the user pastes, on the same network. */
function Return({ network, token }: { network: OwnWalletNetwork; token: OwnWalletToken }) {
  const router = useRouter();
  const { t } = useI18n();
  const { format } = useMoney();
  const { user } = usePrivy();
  const owner = user?.wallet?.address && isAddress(user.wallet.address) ? (user.wallet.address as Address) : undefined;
  const { balances } = useOwnWalletBalances(owner, { poll: false });
  const { tokens, failed: tokensFailed } = useIntentsTokens();
  const getClient = useOwnWalletClient();

  const [input, setInput] = useState("");
  const [refusal, setRefusal] = useState<ReturnRefusal | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const locked = useRef(false);

  const networkName = findNetwork(network).name;
  const balance = balances?.find((b) => b.network === network && b.token.symbol === token.symbol) ?? null;
  const amount = balance ? spendableAmount(balance) : 0n;
  const params = { network: networkName, symbol: token.symbol, amount: formatTokenAmount(amount, token.decimals) };

  if (sent) return <Returned sent={sent} network={network} token={token} onDone={() => router.replace("/home")} />;

  const handleSend = async () => {
    if (locked.current || !owner || !balance) return;
    // Always validated here: executeReturn sends wherever it is told.
    const check = checkReturnAddress(input, network, owner, tokens ?? []);
    if (!check.ok) {
      setRefusal(check.reason);
      return;
    }
    locked.current = true;
    setBusy(true);
    setError(null);
    try {
      const { walletClient, address, gasCharges } = await getClient(network, token.address);
      const client = ownWalletClient(network);
      // The balance right before signing, not the one the screen opened with.
      const fresh = (await readOwnWalletBalances(client, network, address)).find((b) => b.token.symbol === token.symbol);
      if (!fresh) throw new Error("The balance is gone");
      const deps = {
        transfer: ownWalletTransfer(walletClient, address, network, token),
        waitForReceipt: ({ hash }: { hash: `0x${string}` }) => client.waitForTransactionReceipt({ hash }),
      };
      let sending: OwnWalletBalance = fresh;
      let hash: string;
      try {
        ({ hash } = await executeReturn(sending, check.to, deps));
      } catch (err) {
        // A token paying its own gas cannot send all of it: keep that gas back once.
        const short = findInCauses(err, (e): e is NotEnoughUsdcForGas => e instanceof NotEnoughUsdcForGas);
        if (!short) throw err;
        sending = { ...fresh, amount: fresh.amount - (short.neededUsdc * 6n) / 5n };
        if (sending.amount <= 0n) throw err;
        ({ hash } = await executeReturn(sending, check.to, deps));
      }
      setSent({ hash, amount: spendableAmount(sending), to: check.to, cost: networkCostFrom(gasCharges()) });
    } catch (err) {
      console.error("Own-wallet return failed", err);
      setError(err ?? new Error("Unknown error"));
      locked.current = false;
      setBusy(false);
    }
  };

  const errorText =
    error == null
      ? null
      : (gasErrorMessage(error, t, format, { kind: "usdc" }) ??
        (isUserRejection(error)
          ? t("withdrawFlow.errors.rejected")
          : isMissingGas(error)
            ? t("intents.own.errors.gas", params)
            : t("intents.own.return.failed")));
  const refusalText = refusal ? t(`intents.own.return.errors.${refusal}`, params) : null;
  const ready = Boolean(owner && balance && amount > 0n && (tokens || tokensFailed));

  return (
    <Screen
      title={t("intents.own.return.title", params)}
      backLabel={t("common.back")}
      footer={
        <>
          <Button variant="black" onClick={handleSend} disabled={!ready || busy}>
            {busy ? t("intents.own.return.sending") : t("intents.own.return.confirm", params)}
          </Button>
          {errorText && (
            <p style={typography.body5} className="mt-3 text-center text-danger">
              {errorText}
            </p>
          )}
        </>
      }
    >
      <h2 style={typography.display3} className="mb-3">
        {t("intents.own.return.question")}
      </h2>
      <p style={typography.body3} className="text-text-tertiary">
        {t("intents.own.return.hint", params)}
      </p>

      <Input
        className="mt-5 font-mono"
        placeholder="0x…"
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        value={input}
        aria-invalid={refusal !== null}
        onChange={(e) => {
          setInput(e.target.value);
          setRefusal(null);
        }}
      />
      {refusalText && (
        <p style={typography.body5} className="mt-2 text-danger" role="alert">
          {refusalText}
        </p>
      )}

      {balances && !balance ? (
        <p style={typography.body3} className="mt-5 text-text-secondary">
          {t("intents.own.convert.empty", params)}
        </p>
      ) : (
        <Card className="mt-5 px-5 py-3">
          <DetailRow label={t("intents.own.return.send")} value={balance ? t("intents.own.return.all", params) : "…"} />
          <DetailRow label={t("intents.own.return.network")} value={networkName} />
        </Card>
      )}

      <p style={typography.body5} className="mt-3 text-text-secondary">
        {t("intents.own.return.check", params)}
      </p>
    </Screen>
  );
}

function Returned({ sent, network, token, onDone }: { sent: Sent; network: OwnWalletNetwork; token: OwnWalletToken; onDone: () => void }) {
  const { t } = useI18n();
  const params = { network: findNetwork(network).name, symbol: token.symbol, amount: formatTokenAmount(sent.amount, token.decimals) };
  const explorer = explorerTxUrl(network, sent.hash);

  return (
    <Screen
      title={t("intents.own.returned.title")}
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
          {t("intents.own.returned.heading", params)}
        </p>
        <p style={typography.body3} className="mt-1 text-text-tertiary">
          {t("intents.own.returned.where", params)}
        </p>
      </div>

      <Card className="mt-8 px-5 py-3">
        <DetailRow label={t("intents.own.returned.to")} value={<span className="font-mono text-sm">{truncateAddress(sent.to)}</span>} />
        <NetworkCostRow cost={sent.cost} />
        {explorer && (
          <DetailRow
            label={t("intents.own.returned.tx")}
            value={
              <a href={explorer} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary">
                {t("intents.own.track.view")}
                <ExternalLink size={14} />
              </a>
            }
          />
        )}
      </Card>
    </Screen>
  );
}
