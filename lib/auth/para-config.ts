/**
 * Para's client settings, shared by the browser provider and the server's
 * session check (which must verify tokens against the same environment).
 */
export type ParaEnvironment = "BETA" | "PROD";

export const PARA_API_KEY = process.env.NEXT_PUBLIC_PARA_API_KEY ?? "";

/** BETA keys only work against BETA and PROD keys against PROD; anything else falls back to BETA. */
export function paraEnvironment(raw: string | undefined = process.env.NEXT_PUBLIC_PARA_ENVIRONMENT): ParaEnvironment {
  return raw?.trim().toUpperCase() === "PROD" ? "PROD" : "BETA";
}

/** Where Para publishes the keys its session JWTs are signed with. */
export function paraJwksUrl(env: ParaEnvironment = paraEnvironment()): string {
  return env === "PROD" ? "https://api.getpara.com/.well-known/jwks.json" : "https://api.beta.getpara.com/.well-known/jwks.json";
}
