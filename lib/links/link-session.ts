import type { Address, Hex } from "viem";
import { findInCauses } from "../gas/gas-error";
import { NotEnoughUsdcForGas } from "../gas/pimlico/sender";
import { checkLink, forget, sentFromHere, unresolvedSend, usedBy, type CheckDeps, type LinkCheck } from "./check-link";
import type { LinkApi } from "./client";
import type { PublicLink } from "./rules";
import { saveSent } from "./pending-send";
import { reportPaid } from "./report-paid";
import { nextCheckDelay, type OpenLink, type Sent, type Unresolved } from "./screen-state";
import { LinkSendError, quietly, rememberPaid, type SendResult } from "./send-link";

/** A transfer confirmed on Base. */
export interface DoneSend {
  txHash: Hex;
  /** Who sent it, even if nobody is signed in. */
  wallet: Address;
  address: Address;
  units: bigint;
  /** The name on the link. */
  name: string;
  /** In seconds, from the block. */
  paidAt: number;
  networkCost?: string;
}

/** Why a send moved nothing. "byOther": someone else had completed the link. */
export type SendNotice = { kind: "notSent" | "notStarted" | "byOther" } | { kind: "gas"; cause: NotEnoughUsdcForGas };

export interface LinkState {
  link: PublicLink | null;
  error: string | null;
  clockOffset: number;
  sending: Unresolved | null;
  sent: Sent;
  /** Someone else may have just completed it: the button waits for the first check. */
  checking: boolean;
  /** The link being sent right now: its screen stays, locked. */
  active: OpenLink | null;
  done: DoneSend | null;
  notice: SendNotice | null;
  /** Whether the link is this person's; null until known. */
  own: boolean | null;
}

export interface SessionDeps extends Omit<CheckDeps, "api"> {
  id: string;
  wallet: Address | null;
  signedIn: boolean;
  api: Pick<LinkApi, "read" | "verify" | "list" | "cancel">;
  /** Throws only when nothing was sent. "short": the balance no longer covers it. */
  send(link: OpenLink): Promise<(SendResult & { networkCost?: string }) | { kind: "short" }>;
  /** Stores the transfer in the person's activity; the same one is stored once. */
  record(done: DoneSend): void;
  page: { hidden(): boolean; onChange(run: () => void): () => void };
}

const INITIAL: LinkState = { link: null, error: null, clockOffset: 0, sending: null, sent: null, checking: false, active: null, done: null, notice: null, own: null };

/** The longest the button waits for that check; the server looks again when they tap it. */
const CHECKING_MS = 5_000;

const isPending = (link: PublicLink | null) => link !== null && "pending" in link && link.pending;

export function noticeOf(error: unknown): SendNotice {
  const code = error instanceof LinkSendError ? error.code : "not-started";
  if (code === "rejected") return { kind: "notSent" };
  const cause = code === "uncovered" ? findInCauses(error, (e): e is NotEnoughUsdcForGas => e instanceof NotEnoughUsdcForGas) : null;
  return cause ? { kind: "gas", cause } : { kind: "notStarted" };
}

/** One link opened by one account: what is known about it, its checks and its send. */
export function createLinkSession(deps: SessionDeps) {
  const { id, wallet, api } = deps;
  // An account without its wallet yet must not see another account's send.
  const storage = deps.signedIn && !wallet ? null : deps.storage;

  let state = INITIAL;
  let stopped = true;
  /** Only the latest check may change the state. */
  let turn = 0;
  let checks = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Whether the button already waited, once per visit. */
  let waited = false;
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  const set = (patch: Partial<LinkState>) => {
    if (stopped) return;
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  };

  const schedule = () => {
    clearTimeout(timer);
    const { sending, done, active, link, own, error } = state;
    const worthIt = sending || (error !== "tampered" && (isPending(link) || (own && link?.status === "open")));
    if (stopped || done || active || !worthIt || deps.page.hidden()) return;
    timer = setTimeout(() => check({ verify: true }), nextCheckDelay(checks++));
  };

  /** For a link with an attempt that isn't this device's. */
  const checkNow = () => {
    if (deps.page.hidden()) return;
    if (!waited) {
      waitTimer ??= setTimeout(() => {
        waited = true;
        set({ checking: false });
      }, CHECKING_MS);
    }
    void check({ verify: true });
  };

  /** Shows the end first: neither storing nor telling the server can hide it. False when this device couldn't store it. */
  const finish = (done: DoneSend): boolean => {
    set({ done, active: null, sending: null, sent: done.paidAt, notice: null });
    const marked = quietly(() => (storage ? (saveSent(storage, done.wallet, id, done.paidAt), true) : false)) ?? false;
    try {
      deps.record(done);
    } catch (error) {
      console.error("Could not store the transfer", error);
    }
    void reportPaid(id, done.txHash, api.verify);
    return marked;
  };

  /** Closed links carry no address, so the person's own list tells. */
  const isOwn = async (link: PublicLink): Promise<boolean> => {
    if (link.status === "open") return wallet?.toLowerCase() === link.address.toLowerCase();
    if (state.own !== null) return state.own;
    if (!deps.signedIn) return false;
    return api.list().then((links) => links.some((each) => each.id === id), () => false);
  };

  const applyLink = (link: PublicLink, own: boolean, notice: SendNotice | null, checking = false) =>
    set({ link, own, error: null, clockOffset: link.serverNow - Date.now(), sending: null, checking, active: null, notice });

  /** `fresh`: a failed read drops the old link, so nothing is offered on old data. */
  async function check({ verify = false, fresh = false, notice = state.notice }: { verify?: boolean; fresh?: boolean; notice?: SendNotice | null } = {}) {
    clearTimeout(timer);
    // Altered data ends it for this visit.
    if (stopped || state.done || state.error === "tampered") return;
    const mine = ++turn;
    const isStale = () => stopped || mine !== turn;

    const sending = state.sending ?? unresolvedSend(id, wallet, storage);
    if (sending && !state.sending) set({ sending, active: null, notice: null });
    set({ sent: sentFromHere(id, wallet, storage) });

    const result: LinkCheck = await checkLink(id, wallet, { ...deps, storage }, { verify, known: sending });
    if (isStale()) return;

    if (result.kind === "confirming") {
      set({ sending: result.send ?? sending ?? "running", active: null, notice: null });
    } else if (result.kind === "paid") {
      const { send, txHash, paidAt } = result;
      const marked = finish({ txHash, paidAt, wallet: send.wallet, address: send.address, units: BigInt(send.units), name: send.name, networkCost: send.networkCost });
      if (marked) forget(send, storage);
      else rememberPaid(send, { kind: "paid", txHash, paidAt });
      return;
    } else {
      const sent = sentFromHere(id, wallet, storage);
      // Nothing may say the money didn't move once this device moved it.
      let reason: SendNotice | null = typeof sent === "number" ? null : result.notSent ? { kind: "notSent" } : notice;
      if (result.kind === "read") {
        const own = await isOwn(result.link);
        if (reason && reason.kind !== "byOther" && result.link.status === "completed") {
          const from = wallet ?? (sending && sending !== "running" ? sending.wallet : null);
          // This wallet may have completed it from another device.
          const used = from && (await usedBy(from, id, deps.chain).catch(() => null));
          if (isStale()) return;
          if (used === null) {
            set({ sending: sending ?? "running", active: null, notice: null });
            return schedule();
          }
          reason = used ? null : { kind: "byOther" };
        }
        if (isStale()) return;
        if (verify) waited = true;
        // After this person's own try, the pending one may be theirs.
        const asks = !verify && !fresh && !result.notSent && wallet !== null && !own && isPending(result.link);
        applyLink(result.link, own, reason, asks && !waited);
        if (asks) return checkNow();
      } else {
        const drop = fresh || result.notSent || sending !== null;
        set({ error: result.code, link: drop ? null : state.link, sending: null, checking: false, active: null, notice: reason });
      }
    }
    schedule();
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    /** Starts checking; returns how to stop. */
    start() {
      stopped = false;
      checks = 0;
      void check();
      const off = deps.page.onChange(() => {
        if (deps.page.hidden()) return clearTimeout(timer);
        checks = 0;
        // A send in progress ends by itself.
        if (!state.active) void check();
      });
      return () => {
        stopped = true;
        turn++;
        clearTimeout(timer);
        off();
      };
    },

    retry() {
      set({ link: null, error: null });
      checks = 0;
      void check();
    },

    /** Locks at once, and unlocks only when nothing was sent and the link was read again. */
    async send(link: OpenLink): Promise<void> {
      if (stopped || state.active || state.sending || state.checking || state.done || typeof state.sent === "number" || state.error === "tampered") return;
      clearTimeout(timer);
      turn++;
      checks = 0;
      set({ active: link, notice: null });
      try {
        const result = await deps.send(link);
        if (result.kind === "short") return void check({ fresh: true, notice: null });
        if (result.kind === "paid") {
          const { txHash, paidAt, networkCost } = result;
          return void finish({ txHash, paidAt, wallet: wallet!, address: link.address, units: BigInt(link.units), name: link.name, networkCost });
        }
        set({ active: null, sending: "running" });
        void check();
      } catch (error) {
        const { code, saved } = error instanceof LinkSendError ? error : { code: null, saved: null };
        if (code === "changed") return set({ active: null, link: null, error: "tampered" });
        if (code === "already-sending") {
          set({ active: null, sending: saved ?? "running" });
          return void check();
        }
        void check({ fresh: true, notice: noticeOf(error) });
      }
    },

    /** False when the link is still open. */
    async cancel(): Promise<boolean> {
      try {
        const link = await api.cancel(id);
        turn++;
        applyLink(link, true, null);
        schedule();
      } catch {
        await check();
      }
      return state.link !== null && state.link.status !== "open";
    },
  };
}

export type LinkSession = ReturnType<typeof createLinkSession>;
