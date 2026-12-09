import type { Proof, ReclaimProofRequest } from "@reclaimprotocol/js-sdk";
import type { SocialPlatform } from "@p2pdotme/sdk/zkkyc";
import type { Address, WalletClient } from "viem";

import { baseClient } from "@/lib/viem";

export type { SocialPlatform };

/** Listed first under "Conecta una red social". */
export const PRIMARY_SOCIALS = ["x", "instagram", "linkedin", "facebook"] as const satisfies readonly SocialPlatform[];
/** Listed under "Otros métodos". */
export const OTHER_SOCIALS = ["github", "binance"] as const satisfies readonly SocialPlatform[];
export const SOCIAL_PLATFORMS: readonly SocialPlatform[] = [...PRIMARY_SOCIALS, ...OTHER_SOCIALS];

/** How much each account raises the buy limit, in USD. The contract exposes no per-platform view, so this is copy. */
export const SOCIAL_LIMIT_USD: Record<SocialPlatform, number> = {
  x: 100,
  instagram: 100,
  linkedin: 200,
  facebook: 100,
  github: 100,
  binance: 100,
};

export function isSocialPlatform(value: unknown): value is SocialPlatform {
  return typeof value === "string" && (SOCIAL_PLATFORMS as readonly string[]).includes(value);
}

/** What the proof's context says, alongside the wallet it binds to. */
export function socialContextMessage(platform: SocialPlatform): string {
  return `Social verification for ${platform}`;
}

// ── Which accounts this wallet connected ──────────────────────────────────
// The Reputation Manager has no read for socials, so it is remembered here
// once the transaction confirms. Per wallet, so a shared device keeps users apart.

const DONE_KEY = "ruma-social-verified";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

function readAll(storage: Storage): Record<string, SocialPlatform[]> {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(DONE_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, SocialPlatform[]>) : {};
  } catch {
    return {};
  }
}

export function readVerifiedSocials(address: Address, storage: Storage = localStorage): Set<SocialPlatform> {
  const list = readAll(storage)[address.toLowerCase()];
  return new Set(Array.isArray(list) ? list.filter(isSocialPlatform) : []);
}

export function markSocialVerified(address: Address, platform: SocialPlatform, storage: Storage = localStorage): void {
  const all = readAll(storage);
  const key = address.toLowerCase();
  all[key] = [...new Set([...(Array.isArray(all[key]) ? all[key] : []), platform])];
  storage.setItem(DONE_KEY, JSON.stringify(all));
}

// ── A flow in progress ────────────────────────────────────────────────────
// Handing off to the Reclaim app can navigate this page away (iOS opens the
// App Clip, then the share page), which loses the polling. The request is kept
// so the page can pick the session back up on return. It holds no secret.

const PENDING_KEY = "ruma-social-pending";
/** Reclaim stops waiting on a session after about ten minutes. */
export const PENDING_TTL_MS = 15 * 60_000;

export interface PendingSocial {
  address: string;
  platform: SocialPlatform;
  request: string;
  startedAt: number;
}

export function savePendingSocial(pending: PendingSocial, storage: Storage = localStorage): void {
  storage.setItem(PENDING_KEY, JSON.stringify(pending));
}

export function readPendingSocial(
  address: Address,
  { storage = localStorage, now = Date.now() }: { storage?: Storage; now?: number } = {}
): PendingSocial | null {
  try {
    const pending = JSON.parse(storage.getItem(PENDING_KEY) ?? "null") as PendingSocial | null;
    if (!pending || !isSocialPlatform(pending.platform) || typeof pending.request !== "string") return null;
    if (pending.address.toLowerCase() !== address.toLowerCase()) return null;
    if (now - pending.startedAt > PENDING_TTL_MS) return null;
    return pending;
  } catch {
    return null;
  }
}

export function clearPendingSocial(storage: Pick<globalThis.Storage, "removeItem"> = localStorage): void {
  storage.removeItem(PENDING_KEY);
}

// ── The Reclaim flow ──────────────────────────────────────────────────────

/**
 * Asks our server to mint the proof request (it holds the Reclaim secret) and
 * rebuilds it here. The request carries only a signature, never the secret.
 */
export async function createSocialRequest({
  platform,
  address,
  locale,
  accessToken,
}: {
  platform: SocialPlatform;
  address: Address;
  locale: string;
  accessToken: string | null;
}): Promise<ReclaimProofRequest> {
  const response = await fetch("/api/reclaim/session", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({ platform, address, locale }),
  });
  const body = (await response.json().catch(() => null)) as { config?: string; error?: string } | null;
  if (!response.ok || !body?.config) throw new Error(body?.error ?? `Could not start the verification (${response.status})`);

  const { ReclaimProofRequest } = await import("@reclaimprotocol/js-sdk");
  return ReclaimProofRequest.fromJsonString(body.config);
}

/**
 * Opens the flow and resolves with the proofs once Reclaim has them. With a
 * `target` the portal runs in an iframe inside it, so nothing gets installed;
 * without one it hands off to the Reclaim Verifier app.
 */
export async function collectSocialProofs(
  request: ReclaimProofRequest,
  { target }: { target?: HTMLElement }
): Promise<{ proofs: Promise<Proof[]>; close: () => void }> {
  const handle = await request.triggerReclaimFlow(
    target ? { verificationMode: "portal", target } : { verificationMode: "app" }
  );

  const proofs = new Promise<Proof[]>((resolve, reject) => {
    request
      .startSession({
        onSuccess: (result) => resolve(Array.isArray(result) ? result : [result]),
        onError: reject,
      })
      .catch(reject);
  });

  return { proofs, close: () => handle.close() };
}

/** Polls a session started before this page was navigated away, from its saved request. */
export async function resumeSocialProofs(requestJson: string): Promise<{ proofs: Promise<Proof[]>; close: () => void }> {
  const { ReclaimProofRequest } = await import("@reclaimprotocol/js-sdk");
  const request = await ReclaimProofRequest.fromJsonString(requestJson);
  const proofs = new Promise<Proof[]>((resolve, reject) => {
    request
      .startSession({
        onSuccess: (result) => resolve(Array.isArray(result) ? result : [result]),
        onError: reject,
      })
      .catch(reject);
  });
  return { proofs, close: () => request.closeEmbeddedFlow() };
}

/**
 * Submits the proofs to the Reputation Manager from the user's wallet, which
 * is what credits the reputation, and waits for it to land.
 */
export async function submitSocialProofs({
  platform,
  proofs,
  walletClient,
}: {
  platform: SocialPlatform;
  proofs: Proof[];
  walletClient: WalletClient;
}): Promise<`0x${string}`> {
  const reputationManager = process.env.NEXT_PUBLIC_P2P_REPUTATION_MANAGER_ADDRESS as Address | undefined;
  if (!reputationManager) throw new Error("Social verification is not configured");
  if (proofs.length === 0) throw new Error("Reclaim returned no proof");

  // p2p.me rejects a GitHub account that does not meet its activity bar, and
  // that shows up as a proof with nothing public in it.
  if (platform === "github" && proofs[0].publicData && Object.keys(proofs[0].publicData).length === 0) {
    throw new Error("This GitHub account does not meet the requirements");
  }

  const [{ transformForOnchain }, { createZkkyc, SOCIAL_PLATFORM_NAMES }] = await Promise.all([
    import("@reclaimprotocol/js-sdk"),
    import("@p2pdotme/sdk/zkkyc"),
  ]);

  const prepared = createZkkyc({ reputationManagerAddress: reputationManager }).prepareSocialVerify({
    _socialName: SOCIAL_PLATFORM_NAMES[platform],
    proofs: proofs.map((proof) => {
      const { claimInfo, signedClaim } = transformForOnchain(proof);
      return {
        claimInfo,
        signedClaim: { ...signedClaim, claim: { ...signedClaim.claim, owner: signedClaim.claim.owner as `0x${string}` } },
      };
    }),
  });
  if (prepared.isErr()) throw prepared.error;

  const hash = await walletClient.sendTransaction({
    account: walletClient.account!,
    chain: walletClient.chain,
    to: prepared.value.to,
    data: prepared.value.data,
  });
  await baseClient.waitForTransactionReceipt({ hash });
  return hash;
}
