import axios, { type InternalAxiosRequestConfig } from "axios";
import { getToken, isTokenExpired, refreshSession, clearTokens } from "./auth";
import { sessionVerdict } from "./session-guard";

const PLATFORM_INSTITUTE_ID =
  import.meta.env.VITE_PLATFORM_INSTITUTE_ID || "00000000-0000-0000-0000-000000000001";

const api = axios.create({
  timeout: 30000,
});

function signOut() {
  clearTokens();
  window.location.href = "/login";
}

api.interceptors.request.use(async (config) => {
  let token = getToken("accessToken");

  if (token && isTokenExpired(token)) {
    const r = await refreshSession();
    if ("token" in r) {
      token = r.token;
    } else if ("denied" in r) {
      signOut();
      return Promise.reject(new Error("Session expired"));
    } else {
      // The sign-in service didn't answer; the login may still be fine, so stay signed in.
      return Promise.reject(new Error("Couldn't renew your sign-in just now. Try again in a moment."));
    }
  }

  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
    config.headers["clientId"] = PLATFORM_INSTITUTE_ID;
  }

  return config;
});

type RetriableConfig = InternalAxiosRequestConfig & { _sessionRetried?: boolean };

// Only a response that really means "this login is over" signs the user out. Server errors
// (including the backend's 511 catch-all) and the PM View's side routes are shown where they
// happened instead. See session-guard.ts.
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (!error.response) return Promise.reject(error);
    const config = error.config as RetriableConfig | undefined;
    const verdict = sessionVerdict(error.response.status, error.response.data, String(config?.url ?? ""));
    if (verdict === "signout") {
      signOut();
    } else if (verdict === "refresh" && config && !config._sessionRetried) {
      const r = await refreshSession();
      if ("token" in r) {
        config._sessionRetried = true;
        config.headers.Authorization = `Bearer ${r.token}`;
        return api.request(config);
      }
      if ("denied" in r) signOut();
    }
    return Promise.reject(error);
  }
);

export default api;
