import { isPortalDenial } from "./portal-access.ts";

/**
 * What a failed API response means for the session. Pure, so it can be tested without a browser.
 *
 * The platform backend never answers 401 for a bad login. A token it doesn't accept gets a 403 with
 * `error: "TOKEN_INVALID"`, a switched-off account gets `error: "ACCESS_REVOKED"`, and 511 is its
 * catch-all for ANY unexpected server error (overload, database timeout, a bug). Signing out on
 * 511 therefore signed people out whenever the backend was busy, which is what happened in the PM View.
 *
 * - "signout": the session is really over (portal allowlist denial or access revoked).
 * - "refresh": the token wasn't accepted; refresh once, and sign out only if the refresh is refused.
 * - "keep": an ordinary error; show it where it happened and stay signed in.
 */
export type SessionVerdict = "signout" | "refresh" | "keep";

/** Side routes (the PM View's, and the website visitors store) answer for one feature; their errors never end the session. */
export function isSideRoute(url: string): boolean {
  return /^\/?(analytics-api|pm-api|ga-api|site-api)\//.test(url.replace(/^https?:\/\/[^/]+/, ""));
}

export function sessionVerdict(status: number, data: unknown, url: string): SessionVerdict {
  if (isSideRoute(url)) return "keep";
  if (status === 403) {
    if (isPortalDenial(data)) return "signout";
    const code = data && typeof data === "object" ? (data as { error?: unknown }).error : undefined;
    if (code === "ACCESS_REVOKED") return "signout";
    if (code === "TOKEN_INVALID") return "refresh";
    return "keep";
  }
  if (status === 401) return "refresh";
  return "keep";
}
