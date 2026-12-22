import Cookies from "js-cookie";
import { jwtDecode } from "jwt-decode";
import { TOKEN_KEYS, AUTH_ENDPOINTS } from "./constants";
import { portalDenialMessage } from "./portal-access";
import { SIGN_IN_STEP_HEADERS, readSignInAnswer, type SignInAnswer } from "./sign-in-step";
import type { DecodedToken } from "@/types/api";

const COOKIE_OPTIONS: Cookies.CookieAttributes = {
  expires: 7,
  sameSite: "lax",
};

export function getToken(key: "accessToken" | "refreshToken"): string | null {
  return Cookies.get(key) || null;
}

export function setTokens(accessToken: string, refreshToken: string) {
  Cookies.set(TOKEN_KEYS.ACCESS, accessToken, COOKIE_OPTIONS);
  Cookies.set(TOKEN_KEYS.REFRESH, refreshToken, COOKIE_OPTIONS);
}

export function clearTokens() {
  Cookies.remove(TOKEN_KEYS.ACCESS);
  Cookies.remove(TOKEN_KEYS.REFRESH);
}

export function decodeToken(token: string): DecodedToken | null {
  try {
    return jwtDecode<DecodedToken>(token);
  } catch {
    return null;
  }
}

export function isTokenExpired(token: string): boolean {
  const decoded = decodeToken(token);
  if (!decoded || !decoded.exp) return true;
  return decoded.exp * 1000 < Date.now();
}

/**
 * Deliberately only checks that a session exists and is unexpired. Whether the
 * ACCOUNT may be here is the proxy's call (PORTAL_ALLOWED_USERS), because this
 * code is public and any list it carried would be too. A token belonging to
 * some other account therefore renders the shell for a moment and is then
 * signed out by the 403 handler in axios.ts on the first API call.
 *
 * Pure: never writes cookies, so it is safe to call during render.
 */
export function getCurrentUser(): DecodedToken | null {
  const token = getToken("accessToken");
  if (!token || isTokenExpired(token)) return null;
  return decodeToken(token);
}

export async function login(
  username: string,
  password: string,
  instituteId: string
): Promise<SignInAnswer> {
  const res = await fetch(AUTH_ENDPOINTS.LOGIN, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...SIGN_IN_STEP_HEADERS },
    body: JSON.stringify({
      user_name: username,
      password,
      client_name: "SUPER_ADMIN_PORTAL",
      institute_id: instituteId,
    }),
  });

  if (!res.ok) {
    // A rejected account is a 403 from our own proxy carrying a JSON body;
    // surface its message rather than the raw JSON.
    throw new Error(portalDenialMessage(await res.text()));
  }

  // Tokens, or a request for the second step (a code) that LoginPage shows.
  const answer = readSignInAnswer(await res.json());
  if (!answer) throw new Error("Login failed");
  return answer;
}

export type RefreshOutcome = { token: string } | { denied: true } | { unavailable: true };

let refreshInFlight: Promise<RefreshOutcome> | null = null;

/**
 * Renew the access token. Concurrent callers share one request, so a page firing many calls at
 * once doesn't send many refreshes. Only a refusal (400/401/403, or no refresh token) is "denied"
 * and clears the session; a network error or a server error (5xx, including the backend's 511
 * catch-all) is "unavailable" and keeps the session, because it says nothing about the login.
 */
export function refreshSession(): Promise<RefreshOutcome> {
  if (!refreshInFlight) {
    refreshInFlight = doRefresh().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

async function doRefresh(): Promise<RefreshOutcome> {
  const refreshToken = getToken("refreshToken");
  if (!refreshToken) {
    clearTokens();
    return { denied: true };
  }
  let res: Response;
  try {
    res = await fetch(AUTH_ENDPOINTS.REFRESH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
  } catch {
    return { unavailable: true };
  }
  if (res.status === 400 || res.status === 401 || res.status === 403) {
    // The proxy validates the refresh token's subject against the allowlist, so a
    // de-listed account lands here too.
    clearTokens();
    return { denied: true };
  }
  if (!res.ok) return { unavailable: true };
  try {
    const data = await res.json();
    const newAccess = data.accessToken || data.access_token;
    const newRefresh = data.refreshToken || data.refresh_token;
    if (!newAccess) return { unavailable: true };
    setTokens(newAccess, newRefresh || refreshToken);
    return { token: newAccess };
  } catch {
    return { unavailable: true };
  }
}

/** Kept for callers that only want the token; null when it couldn't be renewed. */
export async function refreshAccessToken(): Promise<string | null> {
  const r = await refreshSession();
  return "token" in r ? r.token : null;
}

export function logout() {
  clearTokens();
  window.location.href = "/login";
}
