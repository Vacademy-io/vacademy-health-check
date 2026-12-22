/**
 * Portal access allowlist — the ONLY place it exists.
 *
 * auth-service's /login-root authenticates any root user from any institute
 * (the institute_id we send is ignored on lookup), so a valid admin token from
 * any Vacademy workspace is a valid token here. This Worker is the choke point
 * every super-admin API call passes through, so it is where access is decided.
 *
 * The list comes from the PORTAL_ALLOWED_USERS secret on the Cloudflare Pages
 * project (comma separated, e.g. "alice_admin,bob_support"). It is
 * deliberately NOT duplicated in src/ — that code ships to the browser, where
 * nothing can stay secret, and a second copy would drift from this one.
 *
 * FAIL CLOSED: with the variable unset or empty, nobody gets in. A blank
 * allowlist is a misconfiguration, and guessing a default would silently
 * reopen the portal.
 */
import { GA_ROUTE, handleGaRequest, verifyWithBackend } from "../server/ga-report";
import { PM_ROUTE_PREFIX, d1Store, handlePmRequest } from "../server/pm-store";
import { STEP_VERIFY_PATH, stepAnswerIsForOutsider } from "../server/sign-in-step-guard";
import { SITE_INGEST_PATH, SITE_ROUTE_PREFIX, d1SiteStore, handleSiteIngest, handleSiteRead } from "../server/site-visitors";

const LOGIN_PATH = "/auth-service/v1/login-root";
const REFRESH_PATH = "/auth-service/v1/refresh-token";

function allowedUsers(env) {
  return new Set(
    String((env && env.PORTAL_ALLOWED_USERS) || "")
      .split(",")
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean)
  );
}

/**
 * Payload only — the signature is not verified here and does not need to be.
 * backend-stage rejects anything it did not sign, so a forged payload buys
 * nothing; this is a filter in front of that, not a replacement for it.
 */
function decodeJwtPayload(token) {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const json = decodeURIComponent(
      atob(padded)
        .split("")
        .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
        .join("")
    );
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function denied(reason) {
  const message =
    reason === "allowlist_not_configured"
      ? "Portal access is not configured. Set PORTAL_ALLOWED_USERS on the Cloudflare Pages project."
      : "Access denied. This account is not authorised for the Super Admin Portal.";
  return new Response(JSON.stringify({ status: "error", message, reason }), {
    status: 403,
    headers: { "Content-Type": "application/json" },
  });
}

/** Allowlist check for routes this Worker answers itself (GA, PM store). The backend still verifies the token. */
function portalUser(context) {
  const allowed = allowedUsers(context.env);
  if (allowed.size === 0) return { denied: denied("allowlist_not_configured") };
  const auth = context.request.headers.get("Authorization") || "";
  const claims = decodeJwtPayload(auth.replace(/^bearer\s+/i, "").trim());
  const username = claims && claims.username;
  if (!username || !allowed.has(String(username).trim().toLowerCase())) return { denied: denied("token_not_allowed") };
  return { denied: null, username: String(username).trim() };
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const path = url.pathname;

  // Google Analytics for the Command Center. Answered here, not proxied: the GA service-account
  // key lives in this Worker's secrets (GA_SERVICE_ACCOUNT_JSON, GA_PRODUCTS). Same allowlist as
  // every other call, then the backend must accept the token, because this route never reaches
  // a service that would verify its signature.
  if (path === GA_ROUTE) {
    const gate = portalUser(context);
    if (gate.denied) return gate.denied;
    return handleGaRequest(context.request, context.env, (bearer, clientId) =>
      verifyWithBackend(bearer, "https://backend-stage.vacademy.io", clientId)
    );
  }

  // PM View store: the PM's own records (classifications, Customer Register), kept in a D1
  // database bound as PM_DB. Separate from the platform backend: nothing here is proxied to it.
  if (path === PM_ROUTE_PREFIX || path.startsWith(PM_ROUTE_PREFIX + "/")) {
    const gate = portalUser(context);
    if (gate.denied) return gate.denied;
    const store = context.env && context.env.PM_DB ? d1Store(context.env.PM_DB) : null;
    return handlePmRequest(
      context.request,
      store,
      (bearer, clientId) => verifyWithBackend(bearer, "https://backend-stage.vacademy.io", clientId),
      gate.username
    );
  }

  // Website visitors: what the vacademy.io homepage reports about each visit, kept in a D1 database
  // (SITE_DB, or PM_DB when that is the only one bound). Nothing here is proxied to the platform.
  // POST /site-api/v1/visits is PUBLIC (the homepage posts with no sign-in; the handler cleans and
  // limits every call). Every other /site-api route is for portal users only, like the PM store.
  if (path === SITE_ROUTE_PREFIX || path.startsWith(SITE_ROUTE_PREFIX + "/")) {
    const db = context.env && (context.env.SITE_DB || context.env.PM_DB);
    const store = db ? d1SiteStore(db) : null;
    const method = context.request.method.toUpperCase();
    if (path === SITE_INGEST_PATH && (method === "POST" || method === "OPTIONS")) {
      return handleSiteIngest(context.request, store, { salt: context.env && context.env.SITE_VISITS_SALT, cf: context.request.cf });
    }
    const gate = portalUser(context);
    if (gate.denied) return gate.denied;
    return handleSiteRead(
      context.request,
      store,
      (bearer, clientId) => verifyWithBackend(bearer, "https://backend-stage.vacademy.io", clientId),
      gate.username
    );
  }

  const SERVICES = [
    "/auth-service",
    "/admin-core-service",
    "/media-service",
    "/assessment-service",
    "/notification-service",
    "/ai-service",
    "/community-service",
    "/analytics-api"
  ];

  // Check if the current path starts with any of the service prefixes
  const isServiceRequest = SERVICES.some(prefix => path.startsWith(prefix));

  if (isServiceRequest) {
    const allowed = allowedUsers(context.env);
    const configured = allowed.size > 0;

    const method = context.request.method.toUpperCase();
    const inspectsBody =
      (path === LOGIN_PATH || path === REFRESH_PATH) &&
      method !== "GET" &&
      method !== "HEAD" &&
      method !== "OPTIONS";

    if (inspectsBody) {
      // Inspect a CLONE so the original body stream is left untouched and the
      // request forwarded below stays byte-identical to what the browser sent.
      const raw = await context.request.clone().text();
      let parsed = null;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = null;
      }

      if (path === LOGIN_PATH) {
        // Refuse before auth-service ever sees it, so a token for a
        // non-portal account is never minted through this domain.
        if (!configured) return denied("allowlist_not_configured");
        const username = parsed && (parsed.user_name || parsed.username);
        if (!username || !allowed.has(String(username).trim().toLowerCase())) {
          return denied("username_not_allowed");
        }
      } else {
        // The refresh token is a JWT whose subject is the username.
        if (!configured) return denied("allowlist_not_configured");
        const claims = decodeJwtPayload(
          (parsed && (parsed.refresh_token || parsed.token)) || ""
        );
        const username = claims && (claims.username || claims.sub);
        if (!username || !allowed.has(String(username).trim().toLowerCase())) {
          return denied("username_not_allowed");
        }
      }
    } else {
      // Every authenticated call. Requests with no bearer token fall through
      // untouched — the public status / onboarding / pricing pages need them,
      // and the backend guards those endpoints itself.
      const auth = context.request.headers.get("Authorization") || "";
      if (auth.toLowerCase().startsWith("bearer ")) {
        if (!configured) return denied("allowlist_not_configured");
        const claims = decodeJwtPayload(auth.slice(7).trim());
        const username = claims && claims.username;
        if (!username || !allowed.has(String(username).trim().toLowerCase())) {
          return denied("token_not_allowed");
        }
      }
    }

    const targetUrl = `https://backend-stage.vacademy.io${path}${url.search}`;
    
    // Create new headers base on the original request
    const newHeaders = new Headers(context.request.headers);
    
    // 'changeOrigin': true behavior - spoof the Host and Origin
    newHeaders.set('Host', 'backend-stage.vacademy.io');
    newHeaders.set('Origin', 'https://backend-stage.vacademy.io');
    newHeaders.set('Referer', 'https://backend-stage.vacademy.io/');
    
    // Create a new request with the updated info
    const newRequest = new Request(targetUrl, {
        method: context.request.method,
        headers: newHeaders,
        body: context.request.body,
        redirect: 'follow'
    });

    try {
        const response = await fetch(newRequest);
        // The second sign-in step carries no username to check beforehand, so its answer is
        // checked: only a listed account's tokens go back to the browser.
        if (path === STEP_VERIFY_PATH) {
          if (!configured) return denied("allowlist_not_configured");
          const usernameOf = (token) => {
            const claims = decodeJwtPayload(token);
            return claims && (claims.username || claims.sub);
          };
          if (await stepAnswerIsForOutsider(response, usernameOf, (name) => allowed.has(name))) {
            return denied("username_not_allowed");
          }
        }
        return response;
    } catch (e) {
        return new Response(`Proxy Error: ${e.message}`, { status: 500 });
    }
  }

  // Not a service request, usually a static asset or SPA route
  return context.next();
}
