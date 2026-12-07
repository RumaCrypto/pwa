/** Reissue this long before expiry, so a token never runs out in flight. */
const REFRESH_MARGIN_MS = 60_000;

/** Seconds-since-epoch `exp` of a JWT, read without verifying it (the server verifies). */
export function jwtExpiry(token: string): number | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof json.exp === "number" ? json.exp : null;
  } catch {
    return null;
  }
}

/**
 * Keeps one session token per user and reissues it near expiry. Concurrent
 * callers share one request: every API call on a screen asks at once.
 */
export function createTokenCache(issue: () => Promise<string>, now: () => number = Date.now) {
  let cached: { userId: string; token: string; expiresAt: number } | null = null;
  let inFlight: { userId: string; promise: Promise<string> } | null = null;

  return {
    async get(userId: string): Promise<string> {
      if (cached?.userId === userId && cached.expiresAt - REFRESH_MARGIN_MS > now()) return cached.token;
      if (inFlight?.userId === userId) return inFlight.promise;
      const promise = issue()
        .then((token) => {
          const exp = jwtExpiry(token);
          // No `exp` claim: use it once rather than cache a token of unknown life.
          cached = exp ? { userId, token, expiresAt: exp * 1000 } : null;
          return token;
        })
        .finally(() => {
          if (inFlight?.promise === promise) inFlight = null;
        });
      inFlight = { userId, promise };
      return promise;
    },
    clear() {
      cached = null;
      inFlight = null;
    },
  };
}
