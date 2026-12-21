"use client";

import { useCallback, useEffect, useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { bytesToHex, encodeFunctionData, erc20Abi, isAddress, type Address, type WalletClient } from "viem";

import { useOwnWalletClient } from "@/hooks/use-own-wallet-client";
import { isUncoveredGas } from "@/lib/gas/gas-error";
import { networkCostField } from "@/lib/gas/operating-costs";
import { useI18n } from "@/lib/i18n/i18n-context";
import type { TranslationKey } from "@/lib/i18n/translations";
import { ownWalletClient } from "@/lib/viem";
import { IntentsApiError, fetchDepositStatus, fetchTokens, requestWithdrawQuote, submitDepositTx } from "../api";
import { findNetwork, type IntentsToken } from "../networks";
import { intentsErrorText } from "../error-text";
import { WithdrawError } from "../withdraw-errors";
import { formatTokenAmount, type OwnWalletBalance, type Sponsorship } from "./balances";
import { cachedSponsorship, loadSponsorship } from "./sponsorship";
import { gasShortfall, paysOwnGas } from "./gas-hold-back";
import { NATIVE_SYMBOL, ownWalletChain, type OwnWalletNetwork, type OwnWalletToken } from "./config";
import { activeConversionFor, applyStatus, getConversion, isConversionSettled, listConversions, needsRefresh, updateConversion, type OwnWalletConversion } from "./conversions";
import type { ConversionProgress } from "./execute";
import { oneAtATime, ownWalletErrorKey, runConversion, startOnce, type ShownEstimate } from "./run-conversion";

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

/**
 * Which tokens' gas /api/aa/rpc sponsors on each network; null while it is asked.
 * Shared app-wide (see loadSponsorship): Privy's getAccessToken changes identity
 * across renders, and each change used to ask both networks again.
 */
export function useSponsorship(): Sponsorship | null {
  const { getAccessToken } = usePrivy();
  const [sponsorship, setSponsorship] = useState<Sponsorship | null>(() => cachedSponsorship());

  useEffect(() => {
    let cancelled = false;
    loadSponsorship(getAccessToken).then((result) => !cancelled && setSponsorship(result));
    return () => {
      cancelled = true;
    };
  }, [getAccessToken]);

  return sponsorship;
}

/** Sends `token` from the own wallet: an ERC-20 transfer, or native value for ETH. */
export function ownWalletTransfer(walletClient: WalletClient, from: Address, network: OwnWalletNetwork, token: OwnWalletToken) {
  const chain = ownWalletChain(network);
  return (to: Address, amount: bigint): Promise<Hex> =>
    token.address
      ? walletClient.writeContract({ address: token.address, abi: erc20Abi, functionName: "transfer", args: [to, amount], account: from, chain })
      : walletClient.sendTransaction({ to, value: amount, account: from, chain });
}

/** A one-unit transfer to a fresh address, priced like the send to Aurora's new deposit address. */
function gasProbe(token: Address) {
  const recipient = bytesToHex(crypto.getRandomValues(new Uint8Array(20)));
  return { to: token, value: "0x0" as const, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [recipient, 1n] }) };
}

/**
 * The one path that converts a balance, shared by the address screen,
 * "Convertir" and the home banner. Sends wait their turn (see oneAtATime).
 */
export function useConversion(): (
  balance: OwnWalletBalance,
  convertible: { assetId: string; priceUsd: number },
  shown?: ShownEstimate,
  onProgress?: (progress: ConversionProgress) => void,
) => Promise<OwnWalletConversion> {
  const { user, getAccessToken } = usePrivy();
  const getClient = useOwnWalletClient();
  const owner = user?.wallet?.address;

  return useCallback(
    (
      balance: OwnWalletBalance,
      { assetId, priceUsd }: { assetId: string; priceUsd: number },
      shown?: ShownEstimate,
      onProgress?: (progress: ConversionProgress) => void,
    ) => {
      if (!owner || !isAddress(owner)) return Promise.reject(new Error("No wallet connected"));
      const run = () =>
        runConversion(balance, {
          storage: localStorage,
          now: () => new Date(),
          owner,
          assetId,
          priceUsd,
          shown,
          onProgress,
          quote: async (request) => requestWithdrawQuote(request, await getAccessToken()),
          signer: async () => {
            const { walletClient, address, gasCharges, setStageListener, priceGas } = await getClient(balance.network, balance.token.address);
            const send = ownWalletTransfer(walletClient, address, balance.network, balance.token);
            const client = ownWalletClient(balance.network);
            const token = balance.token.address;
            return {
              readBalance: () =>
                token
                  ? client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [address] })
                  : client.getBalance({ address }),
              transfer: async (to, amount, onStage) => {
                setStageListener(onStage);
                try {
                  return await send(to, amount);
                } finally {
                  setStageListener(undefined);
                }
              },
              waitForReceipt: ({ hash }) => client.waitForTransactionReceipt({ hash }),
              submitTx: async (hash, depositAddress) => submitDepositTx(hash, depositAddress, await getAccessToken()),
              networkCost: () => networkCostField(gasCharges),
              gasCost: token && priceGas && paysOwnGas(balance.token) ? () => priceGas(gasProbe(token)) : undefined,
            };
          },
        });
      return startOnce(`${balance.network}:${balance.token.symbol}`, () => oneAtATime(run));
    },
    [owner, getAccessToken, getClient],
  );
}

async function checkStatus(conversion: OwnWalletConversion, accessToken: string | null): Promise<OwnWalletConversion["phase"]> {
  const result = await fetchDepositStatus(conversion.depositAddress, undefined, accessToken);
  return applyStatus(localStorage, conversion.depositAddress, result) ?? conversion.phase;
}

/**
 * Asks Aurora once about every open conversion that may have sent funds, so
 * one tracked by nobody does not block that token forever.
 */
export async function refreshOpenConversions(getAccessToken: () => Promise<string | null>): Promise<void> {
  const open = listConversions(localStorage).filter(needsRefresh);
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

/**
 * Copy for a failed conversion or return of `token` on `network`. Unknown
 * errors get `fallback`.
 */
export function useOwnWalletErrorText(): (
  err: unknown,
  network: OwnWalletNetwork,
  token: OwnWalletToken,
  fallback?: TranslationKey,
) => string {
  const { t, language } = useI18n();
  return useCallback(
    (err: unknown, network: OwnWalletNetwork, token: OwnWalletToken, fallback: TranslationKey = "intents.errors.generic") => {
      const params = { network: findNetwork(network).name, symbol: token.symbol, native: NATIVE_SYMBOL[network] };
      if (err instanceof WithdrawError && err.code === "unconfirmed") return t("intents.own.track.unconfirmed");
      const short = gasShortfall(err);
      if (short !== null) return t("intents.own.errors.notEnoughGas", { ...params, amount: formatTokenAmount(short, token.decimals, language) });
      if (isUncoveredGas(err)) return t("gas.notCovered");
      const key = ownWalletErrorKey(err);
      if (key) return t(key, params);
      if (err instanceof IntentsApiError) return intentsErrorText(err, t, token);
      return t(fallback);
    },
    [t, language],
  );
}
