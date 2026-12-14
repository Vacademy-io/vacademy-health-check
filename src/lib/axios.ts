import axios from "axios";
import { getToken, isTokenExpired, refreshAccessToken, clearTokens } from "./auth";
import { isPortalDenial } from "./portal-access";

const PLATFORM_INSTITUTE_ID =
  import.meta.env.VITE_PLATFORM_INSTITUTE_ID || "00000000-0000-0000-0000-000000000001";

const api = axios.create({
  timeout: 30000,
});

api.interceptors.request.use(async (config) => {
  let token = getToken("accessToken");

  if (token && isTokenExpired(token)) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      token = newToken;
    } else {
      clearTokens();
      window.location.href = "/login";
      return Promise.reject(new Error("Session expired"));
    }
  }

  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
    config.headers["clientId"] = PLATFORM_INSTITUTE_ID;
  }

  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response) {
      const status = error.response.status;
      // 403 is NOT a blanket logout — the backend returns it for ordinary
      // permission errors. Only our proxy's own denial (identified by its
      // `reason` field) means this account is off the portal allowlist.
      // The PM View's side routes (database read-only proxy, PM store, Google Analytics) answer 401
      // when that one feature can't be used; it doesn't mean the session ended, so it must not sign
      // the user out. Those screens show the error in place instead.
      const url = String(error.config?.url ?? "");
      const sideRoute = /^\/?(analytics-api|pm-api|ga-api)\//.test(url.replace(/^https?:\/\/[^/]+/, ""));
      if (!sideRoute && (status === 401 || status === 511 || (status === 403 && isPortalDenial(error.response.data)))) {
        clearTokens();
        window.location.href = "/login";
      }
    }
    return Promise.reject(error);
  }
);

export default api;
