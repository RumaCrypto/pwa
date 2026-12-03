"use client";

import { useCallback, useEffect, useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { erc20Abi, isAddress, type Address, type WalletClient } from "viem";

import { useOwnWalletClient } from "@/hooks/use-own-wallet-client";
import { gasErrorMessage } from "@/lib/gas/gas-error";
import { networkCostField } from "@/lib/gas/operating-costs";
import { useI18n } from "@/lib/i18n/i18n-context";
import { useMoney } from "@/lib/money/money-context";
import { ownWalletClient } from "@/lib/viem";
import { fetchDepositStatus, fetchTokens, requestWithdrawQuote, submitDepositTx } from "../api";
import { findNetwork, type IntentsToken } from "../networks";
import { WithdrawError } from "../withdraw-errors";
import type { OwnWalletBalance } from "./balances";
import { ownWalletChain, type OwnWalletNetwork, type OwnWalletToken } from "./config";
import { activeConversionFor, conversionPhaseFor, getConversion, isConversionSettled, listConversions, updateConversion, type OwnWalletConversion } from "./conversions";
import { ownWalletErrorKey, runConversion, startOnce } from "./run-conversion";

type Hex = `0x${string}`;

const POLL_MS = 5000;
/** Past the deadline Aurora refunds anything late on its own; an hour later there is nothing left to learn. */
const STOP_AFTER_DEADLINE_MS = 60 * 60 * 1000;

/** Aurora's token list; `failed` when it could not be read, so nothing is classified on a guess. */
export function useIntentsTokens(): { tokens: IntentsToken[] | null; failed: boolean } {
  const { getAccessToken } = usePrivy();
  const [state, setState] = useState<{ tokens: IntentsToken[] | null; failed: boolean }>({ tokens: null, failed: false });

  useEffect(() => {
    let cancelled = false;
    getAccessToken()
      .then((token) => fetchTokens(token))
      .then((tokens) => !cancelled && setState({ tokens, failed: false }))
      .catch((err) => {
        console.error("Failed to load Aurora tokens", err);
        if (!cancelled) setState({ tokens: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [getAccessToken]);

  return state;
}

/** Sends `token` from the own wallet: an ERC-20 transfer, or native value for ETH. */
export function ownWalletTransfer(walletClient: WalletClient, from: Address, network: OwnWalletNetwork, token: OwnWalletToken) {
  const chain = ownWalletChain(network);
  return (to: Address, amount: bigint): Promise<Hex> =>
    token.address
      ? walletClient.writeContract({ address: token.address, abi: erc20Abi, functionName: "transfer", args: [to, amount], account: from, chain })
      : walletClient.sendTransaction({ to, value: amount, account: from, chain });
}

/** The one path that converts a balance, shared by the address screen, "Convertir" and the home banner. */
export function useConversion(): (balance: OwnWalletBalance, assetId: string) => Promise<OwnWalletConversion> {
  const { user, getAccessToken } = usePrivy();
  const getClient = useOwnWalletClient();
  const owner = user?.wallet?.address;

  return useCallback(
    (balance: OwnWalletBalance, assetId: string) => {
      if (!owner || !isAddress(owner)) return Promise.reject(new Error("No wallet connected"));
      return startOnce(`${balance.network}:${balance.token.symbol}`, () =>
        runConversion(balance, {
          storage: localStorage,
          now: () => new Date(),
          owner,
          assetId,
          quote: async (request) => requestWithdrawQuote(request, await getAccessToken()),
          signer: async () => {
            const { walletClient, address, gasCharges } = await getClient(balance.network, balance.token.address);
            const client = ownWalletClient(balance.network);
            const token = balance.token.address;
            return {
              readBalance: () =>
                token
                  ? client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [address] })
                  : client.getBalance({ address }),
              transfer: ownWalletTransfer(walletClient, address, balance.network, balance.token),
              waitForReceipt: ({ hash }) => client.waitForTransactionReceipt({ hash }),
              submitTx: async (hash, depositAddress) => submitDepositTx(hash, depositAddress, await getAccessToken()),
              networkCost: () => networkCostField(gasCharges),
            };
          },
        }),
      );
    },
    [owner, getAccessToken, getClient],
  );
}

async function checkStatus(conversion: OwnWalletConversion, accessToken: string | null): Promise<OwnWalletConversion["phase"]> {
  const result = await fetchDepositStatus(conversion.depositAddress, undefined, accessToken);
  const phase = conversionPhaseFor(conversion.phase, result.status);
  updateConversion(localStorage, conversion.depositAddress, {
    phase,
    receivedFormatted: result.receivedFormatted,
    ...(phase === "completed" ? { completedAt: new Date() } : {}),
  });
  return phase;
}

/**
 * Asks Aurora once about every open conversion that may have sent funds, so
 * one tracked by nobody does not block that token forever.
 */
export async function refreshOpenConversions(getAccessToken: () => Promise<string | null>): Promise<void> {
  const open = listConversions(localStorage).filter(
    (c) => !isConversionSettled(c.phase) && (c.transferTxHash || c.phase !== "signing"),
  );
  if (open.length === 0) return;
  const token = await getAccessToken();
  await Promise.all(open.map((c) => checkStatus(c, token).catch((err) => console.error("Failed to refresh a conversion", err))));
}

/** Polls Aurora while the track screen is open; only reads, never signs. */
export function useConversionStatus(conversion: OwnWalletConversion | null | undefined, onUpdate: () => void): void {
  const { getAccessToken } = usePrivy();
  const address = conversion?.depositAddress;
  const phase = conversion?.phase;
  const deadline = conversion?.deadline.getTime();
  const settled = phase ? isConversionSettled(phase) : true;

  useEffect(() => {
    if (!address || deadline === undefined || settled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;

    async function tick() {
      try {
        const current = getConversion(localStorage, address!);
        if (!current) return;
        const next = await checkStatus(current, await getAccessToken());
        if (stopped) return;
        onUpdate();
        if (isConversionSettled(next)) return;
      } catch (err) {
        console.error("Failed to fetch Aurora conversion status", err);
      }
      if (stopped || Date.now() > deadline! + STOP_AFTER_DEADLINE_MS) return;
      timer = setTimeout(tick, POLL_MS);
    }

    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [address, phase, deadline, settled, onUpdate, getAccessToken]);
}

export function ownBalancePath(network: OwnWalletNetwork, symbol: string): string {
  return `/add-money/wallet/own/${network}/${encodeURIComponent(symbol)}`;
}

export function trackPath(conversion: Pick<OwnWalletConversion, "depositAddress">): string {
  return `/add-money/wallet/own/track/${encodeURIComponent(conversion.depositAddress)}`;
}

/** After "unconfirmed" the funds may have left: the record to track, if one was saved. */
export function conversionToTrack(err: unknown, balance: OwnWalletBalance): OwnWalletConversion | undefined {
  if (!(err instanceof WithdrawError) || err.code !== "unconfirmed") return undefined;
  return activeConversionFor(localStorage, balance.network, balance.token.symbol, new Date());
}

/** Copy for a failed conversion or return on `network`. */
export function useOwnWalletErrorText(): (err: unknown, network: OwnWalletNetwork) => string {
  const { t } = useI18n();
  const { format } = useMoney();
  return useCallback(
    (err: unknown, network: OwnWalletNetwork) => {
      if (err instanceof WithdrawError && err.code === "unconfirmed") return t("intents.own.track.unconfirmed");
      const gas = gasErrorMessage(err, t, format, { kind: "usdc" });
      if (gas) return gas;
      const key = ownWalletErrorKey(err);
      if (key) return t(key, { network: findNetwork(network).name });
      return err instanceof Error ? err.message : String(err);
    },
    [t, format],
  );
}
