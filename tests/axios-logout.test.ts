// Run: npm test
// When a failed API call may end the session (src/lib/session-guard.ts, used by src/lib/axios.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { isSideRoute, sessionVerdict } from "../src/lib/session-guard.ts";

const PLATFORM = "/admin-core-service/super-admin/v1/calls?page=3";

test("a server error never signs out (the backend's 511 is its catch-all for any failure)", () => {
  for (const status of [500, 502, 503, 504, 511]) assert.equal(sessionVerdict(status, { message: "boom" }, PLATFORM), "keep", String(status));
});

test("an ordinary 403 (permissions) keeps the session", () => {
  assert.equal(sessionVerdict(403, { error: "ACCESS_DENIED" }, PLATFORM), "keep");
  assert.equal(sessionVerdict(403, "", PLATFORM), "keep");
});

test("a token the backend doesn't accept is refreshed first, not signed out", () => {
  assert.equal(sessionVerdict(403, { error: "TOKEN_INVALID" }, PLATFORM), "refresh");
  assert.equal(sessionVerdict(401, {}, PLATFORM), "refresh");
});

test("revoked access and a portal allowlist denial sign out", () => {
  assert.equal(sessionVerdict(403, { error: "ACCESS_REVOKED" }, PLATFORM), "signout");
  assert.equal(sessionVerdict(403, { status: "error", reason: "token_not_allowed", message: "Access denied." }, PLATFORM), "signout");
});

test("the PM View's side routes never end the session", () => {
  for (const url of ["/analytics-api/query", "/pm-api/v1/records", "/ga-api/v1/report", "/site-api/v1/summary", "analytics-api/query", "https://health.vacademy.io/pm-api/v1/records"]) {
    assert.ok(isSideRoute(url), url);
    for (const status of [401, 403, 511]) assert.equal(sessionVerdict(status, { reason: "token_not_allowed", error: "ACCESS_REVOKED" }, url), "keep", `${status} ${url}`);
  }
  for (const url of [PLATFORM, "/auth-service/v1/refresh-token"]) assert.ok(!isSideRoute(url), url);
});

test("axios signs out only through sessionVerdict, and refresh failures that aren't refusals keep the session", () => {
  const axiosSrc = readFileSync(path.resolve(import.meta.dirname, "../src/lib/axios.ts"), "utf8");
  assert.match(axiosSrc, /sessionVerdict\(/);
  assert.doesNotMatch(axiosSrc, /status === 511/);
  const authSrc = readFileSync(path.resolve(import.meta.dirname, "../src/lib/auth.ts"), "utf8");
  assert.match(authSrc, /res\.status === 400 \|\| res\.status === 401 \|\| res\.status === 403/);
  assert.match(authSrc, /if \(!res\.ok\) return \{ unavailable: true \}/);
});
