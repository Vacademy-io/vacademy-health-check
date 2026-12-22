// Run: npm test
// The second step of a sign-in: reading auth-service's answers (src/lib/sign-in-step.ts) and the
// proxy's allowlist check on the tokens it answers (server/sign-in-step-guard.ts).
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  RESEND_WAIT_SECONDS,
  SIGN_IN_STEP_HEADERS,
  StepError,
  readSignInAnswer,
  sendStepCode,
  stepErrorOf,
  verifyStepCode,
} from "../src/lib/sign-in-step.ts";
import { STEP_VERIFY_PATH, stepAnswerIsForOutsider } from "../server/sign-in-step-guard.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

type Call = { url: string; init: RequestInit };
function serve(status: number, body: unknown, headers: Record<string, string> = {}): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(body === undefined ? "" : JSON.stringify(body), { status, headers });
  }) as unknown as typeof fetch;
  return calls;
}

test("a normal sign-in answer is tokens, in either naming", () => {
  assert.deepEqual(readSignInAnswer({ accessToken: "a", refreshToken: "r" }), { tokens: { accessToken: "a", refreshToken: "r" } });
  assert.deepEqual(readSignInAnswer({ access_token: "a", refresh_token: "r" }), { tokens: { accessToken: "a", refreshToken: "r" } });
  for (const body of [null, "x", {}, { accessToken: "a" }]) assert.equal(readSignInAnswer(body), null);
});

test("a challenge keeps the server's order and drops ways this screen doesn't know", () => {
  assert.deepEqual(
    readSignInAnswer({ second_step_required: true, challenge: "c1", methods: ["TOTP", "PIGEON", "EMAIL"], email_hint: "o***@example.com" }),
    { challenge: { challenge: "c1", methods: ["TOTP", "EMAIL"], emailHint: "o***@example.com", phoneHint: null } }
  );
  const bare = readSignInAnswer({ second_step_required: true, challenge: "c1", methods: null });
  assert.ok(bare && "challenge" in bare);
  assert.deepEqual(bare.challenge.methods, ["EMAIL"]);
  assert.equal(readSignInAnswer({ second_step_required: true }), null);
});

test("refusals: which ones end the sign-in", () => {
  const ended = (code: string, status = 401) => stepErrorOf(status, { code }).ended;
  assert.equal(ended("SIGN_IN_STEP_WRONG_CODE"), false);
  assert.equal(ended("SIGN_IN_STEP_TOO_MANY_SENDS", 429), false);
  assert.equal(ended("SIGN_IN_STEP_METHOD_UNAVAILABLE", 400), false);
  assert.equal(ended("SIGN_IN_STEP_INVALID_CHALLENGE"), true);
  assert.equal(ended("SIGN_IN_STEP_HELD", 429), true);
  assert.equal(stepErrorOf(429, null).ended, true);
  assert.equal(stepErrorOf(500, null).ended, false);
  assert.equal(stepErrorOf(429, { code: "SIGN_IN_STEP_TOO_MANY_SENDS" }, "12").wait, 12);
  assert.equal(stepErrorOf(429, { code: "SIGN_IN_STEP_TOO_MANY_SENDS" }).wait, RESEND_WAIT_SECONDS);
  const denied = stepErrorOf(403, { reason: "username_not_allowed", message: "Access denied." });
  assert.equal(denied.message, "Access denied.");
  assert.equal(denied.ended, true);
});

test("asking for a code", async () => {
  const calls = serve(200, { sent: true, channel: "EMAIL", resend_after: 45 });
  assert.equal(await sendStepCode("c1", "EMAIL"), 45);
  assert.equal(calls[0].url, "/auth-service/v1/sign-in-step/send");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { challenge: "c1", channel: "EMAIL" });
  assert.equal((calls[0].init.headers as Record<string, string>)["X-Client-Sign-In-Step"], "1");
  serve(200, {});
  assert.equal(await sendStepCode("c1", "EMAIL"), RESEND_WAIT_SECONDS);
});

test("checking a code answers tokens and never asks to remember the device", async () => {
  const calls = serve(200, { accessToken: "a", refreshToken: "r" });
  assert.deepEqual(await verifyStepCode("c1", "TOTP", "123456"), { accessToken: "a", refreshToken: "r" });
  assert.equal(calls[0].url, STEP_VERIFY_PATH);
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { challenge: "c1", method: "TOTP", code: "123456", remember_device: false });
});

test("a failed check says why", async () => {
  serve(401, { code: "SIGN_IN_STEP_WRONG_CODE", message: "no" });
  await assert.rejects(verifyStepCode("c1", "TOTP", "000000"), (e: unknown) => e instanceof StepError && !e.ended);
  serve(200, { session_limit_exceeded: true, active_sessions: [] });
  await assert.rejects(verifyStepCode("c1", "TOTP", "123456"), (e: unknown) => e instanceof StepError && e.ended);
  serve(200, { accessToken: "a" });
  await assert.rejects(verifyStepCode("c1", "TOTP", "123456"), StepError);
  globalThis.fetch = (async () => {
    throw new TypeError("offline");
  }) as unknown as typeof fetch;
  await assert.rejects(verifyStepCode("c1", "TOTP", "123456"), /No connection/);
});

test("the proxy only passes on tokens of a listed account", async () => {
  const usernameOf = (token: string) => (token.startsWith("t:") ? token.slice(2) : null);
  const listed = (name: string) => name === "alice_admin";
  const outsider = (body: unknown, status = 200) =>
    stepAnswerIsForOutsider(new Response(JSON.stringify(body), { status }), usernameOf, listed);
  assert.equal(await outsider({ accessToken: "t:Alice_Admin", refreshToken: "t:Alice_Admin" }), false);
  assert.equal(await outsider({ accessToken: "t:mallory", refreshToken: "t:mallory" }), true);
  assert.equal(await outsider({ access_token: "t:mallory" }), true);
  assert.equal(await outsider({ accessToken: "unreadable" }), true);
  assert.equal(await outsider({ code: "SIGN_IN_STEP_WRONG_CODE" }, 401), false);
  assert.equal(await outsider({ session_limit_exceeded: true }), false);
  assert.equal(await stepAnswerIsForOutsider(new Response("not json"), usernameOf, listed), false);
});

test("the checked answer can still be read by the browser", async () => {
  const response = new Response(JSON.stringify({ accessToken: "t:alice_admin" }));
  await stepAnswerIsForOutsider(response, (t) => t.slice(2), () => true);
  assert.deepEqual(await response.json(), { accessToken: "t:alice_admin" });
});

test("the sign-in offers the second step, and the proxy checks its answer", () => {
  const root = path.resolve(import.meta.dirname, "..");
  assert.deepEqual(SIGN_IN_STEP_HEADERS, { "X-Client-Sign-In-Step": "1" });
  assert.match(readFileSync(path.join(root, "src/lib/auth.ts"), "utf8"), /\.\.\.SIGN_IN_STEP_HEADERS/);
  const fn = readFileSync(path.join(root, "functions/[[route]].ts"), "utf8");
  assert.match(fn, /path === STEP_VERIFY_PATH/);
  assert.match(fn, /stepAnswerIsForOutsider\(response, usernameOf/);
});
