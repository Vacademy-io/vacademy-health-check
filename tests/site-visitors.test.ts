// Run: npm test
// The website visitors store: what vacademy.io may post (public), and what the portal reads back.
// Uses Node's built-in SQLite, so the SQL under test is the SQL that runs on D1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { SITE_INGEST_PATH, SITE_ROUTE_PREFIX, handleSiteIngest, handleSiteRead, networkKey, siteStore, type IngestOptions, type SiteDb, type SiteStore } from "../server/site-visitors.ts";
import { sqliteSiteDb } from "../server/site-visitors-sqlite.ts";
import { SITE_LIMITS, cleanSnapshot, groupSegments, isAllowedOrigin, isBot, isLead, mergeSnapshot, share, sourceOf, topQuestions, type SiteSummary, type VisitorList } from "../src/lib/site-visitors.ts";

const BASE = `http://localhost${SITE_ROUTE_PREFIX}`;
const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const ok = async () => true;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response): Promise<any> => r.json();
const fresh = async (): Promise<SiteStore> => siteStore(await sqliteSiteDb(":memory:"), "sqlite");
const at = (iso: string) => () => new Date(iso);

const visit = (id: string, more: Record<string, unknown> = {}) => ({ v: 1, id, page: "/", ...more });

/** POST one snapshot the way the homepage does (text/plain body, browser User-Agent, site Origin). */
function post(store: SiteStore | null, body: unknown, opts: IngestOptions & { headers?: Record<string, string>; raw?: string } = {}) {
  const { headers, raw, ...rest } = opts;
  return handleSiteIngest(
    new Request(`http://localhost${SITE_INGEST_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8", "User-Agent": BROWSER, Origin: "https://vacademy.io", ...(headers ?? {}) },
      body: raw ?? JSON.stringify(body),
    }),
    store,
    rest
  );
}

const read = (store: SiteStore | null, route: string, init: RequestInit = {}, verify = ok, now?: () => Date) =>
  handleSiteRead(new Request(`${BASE}${route}`, { ...init, headers: { Authorization: "Bearer t", ...(init.headers ?? {}) } }), store, verify, "portal_user", now);

// ---------------------------------------------------------------- cleaning

test("a snapshot needs version 1 and a usable visitor id", () => {
  assert.equal(cleanSnapshot(null), null);
  assert.equal(cleanSnapshot([]), null);
  assert.equal(cleanSnapshot({ id: "abcdefgh" }), null, "no version");
  assert.equal(cleanSnapshot({ v: 2, id: "abcdefgh" }), null, "wrong version");
  assert.equal(cleanSnapshot({ v: "1", id: "abcdefgh" }), null, "version must be the number 1");
  for (const id of ["short", "has space1", "semi;colon1", "x".repeat(65), 12345678, null, "ünïcödé-id"]) assert.equal(cleanSnapshot({ v: 1, id }), null, String(id));
  for (const id of ["abcdefgh", "ce7d5a00-92d7-4573-90c3-938ee35a7d3b", "A_b-9".repeat(4), "x".repeat(64)]) assert.equal(cleanSnapshot({ v: 1, id })?.id, id);
});

test("a bare snapshot is a landed record with every field at its empty value", () => {
  assert.deepEqual(cleanSnapshot({ v: 1, id: "abcdefgh" }), {
    v: 1,
    id: "abcdefgh",
    page: "/",
    top: null,
    topLabel: null,
    sub: null,
    subLabel: null,
    maxStop: -1,
    stopsSeen: [],
    finished: false,
    questions: [],
    asked: [],
    lead: null,
    ref: null,
    utm: {},
    device: null,
    lang: null,
    tz: null,
    startedAt: null,
    ms: 0,
  });
});

test("every field is cleaned to the contract, and anything else is dropped", () => {
  const now = Date.UTC(2026, 11, 18);
  const s = cleanSnapshot(
    {
      v: 1,
      id: "visitor-0001",
      page: "/pricing/?utm_source=x#top",
      top: " Education ",
      topLabel: "  Education\n institute  ",
      sub: "school",
      subLabel: "S".repeat(100),
      maxStop: 99,
      stopsSeen: ["sales", "marketing", "sales", "not-a-stop", 7, "owner"],
      finished: "yes",
      questions: ["  Do you build   our website too? ", "", "Do you build our website too?", "q".repeat(400), ...Array.from({ length: 30 }, (_, i) => `Question ${i}`)],
      asked: [...Array.from({ length: 14 }, (_, i) => `Typed ${i}`), { no: "objects" }],
      lead: { name: " Asha  Rao ", phone: "+91 98765-43210", email: " Asha@Example.COM ", organization: "Sunrise School", where: "Plan form", password: "nope" },
      ref: "https://www.google.com/search?q=secret+words#frag",
      utm: { utm_source: "Google", utm_campaign: "c".repeat(300), gclid: 1, evil: "x", utm_medium: "" },
      device: "watch",
      lang: "en-IN",
      tz: "Asia/Kolkata",
      startedAt: now - 60_000,
      ms: 9e12,
      ip: "203.0.113.9",
      extra: { anything: true },
    },
    now
  )!;
  assert.equal(s.page, "/pricing/");
  assert.equal(s.top, "education");
  assert.equal(s.topLabel, "Education institute");
  assert.equal(s.subLabel?.length, 60);
  assert.equal(s.maxStop, 7, "clamped to the last stop");
  assert.deepEqual(s.stopsSeen, ["sales", "marketing", "owner"]);
  assert.equal(s.finished, false, "only the boolean true counts");
  assert.equal(s.questions.length, 20);
  assert.equal(s.questions[0], "Do you build our website too?");
  assert.equal(s.questions[1].length, 160);
  assert.equal(s.asked.length, 10);
  assert.deepEqual(s.lead, { name: "Asha Rao", phone: "+919876543210", email: "asha@example.com", organisation: "Sunrise School", where: "Plan form" });
  assert.equal(s.ref, "https://www.google.com/search", "the referrer is kept without its query");
  assert.deepEqual(Object.keys(s.utm).sort(), ["gclid", "utm_campaign", "utm_source"]);
  assert.equal(s.utm.utm_campaign.length, 120);
  assert.equal(s.device, null);
  assert.equal(s.ms, 86_400_000);
  assert.equal(s.startedAt, now - 60_000);
  assert.deepEqual(Object.keys(s).sort(), ["asked", "device", "finished", "id", "lang", "lead", "maxStop", "page", "questions", "ref", "startedAt", "stopsSeen", "sub", "subLabel", "top", "topLabel", "tz", "utm", "v"].concat("ms").sort());
});

test("bad values fall back instead of being stored", () => {
  const s = cleanSnapshot({ v: 1, id: "visitor-0002", page: "javascript:alert(1)", top: "Has Spaces", sub: "school", maxStop: 2.5, stopsSeen: "sales", questions: "one", ref: "javascript:alert(1)", utm: ["a"], lang: "<b>", tz: "a b", startedAt: 5, ms: -4, lead: "call me" })!;
  assert.equal(s.page, "/");
  assert.equal(s.top, null);
  assert.equal(s.sub, null, "no sub without a top");
  assert.equal(s.maxStop, -1);
  assert.deepEqual(s.stopsSeen, []);
  assert.deepEqual(s.questions, []);
  assert.equal(s.ref, null);
  assert.deepEqual(s.utm, {});
  assert.equal(s.lang, null);
  assert.equal(s.tz, null);
  assert.equal(s.startedAt, null);
  assert.equal(s.ms, 0);
  assert.equal(s.lead, null);
  // The furthest stop is never behind the stops actually seen.
  assert.equal(cleanSnapshot({ v: 1, id: "visitor-0003", maxStop: 0, stopsSeen: ["exams"] })!.maxStop, 3);
});

test("a lead is a name plus a phone number or an email", () => {
  const lead = (l: unknown) => cleanSnapshot({ v: 1, id: "visitor-0004", lead: l })!.lead;
  assert.equal(isLead(lead({ name: "Asha", phone: "9876543210" })), true);
  assert.equal(isLead(lead({ name: "Asha", email: "asha@example.com" })), true);
  assert.equal(isLead(lead({ name: "Asha" })), false);
  assert.equal(isLead(lead({ phone: "9876543210" })), false, "no name");
  assert.equal(isLead(lead({ name: "Asha", phone: "12345" })), false, "too short to be a phone number");
  assert.equal(isLead(lead({ name: "Asha", email: "not-an-email" })), false);
  assert.equal(lead({}), null);
  assert.equal(lead({ where: "Plan form" }), null, "a form name alone is not a lead");
  assert.equal(isLead(null), false);
});

test("where a visit came from: campaign tag, then ad click, then referrer, then direct", () => {
  const src = (utm: Record<string, string>, ref: string | null) => sourceOf({ utm, ref });
  assert.equal(src({ utm_source: "LinkedIn" }, "https://www.google.com/"), "linkedin");
  assert.equal(src({ gclid: "1" }, null), "google ads");
  assert.equal(src({ fbclid: "1" }, null), "meta ads");
  assert.equal(src({}, "https://www.google.com/"), "google.com");
  assert.equal(src({}, "https://vacademy.io/pricing/"), "internal");
  assert.equal(src({}, "https://www.vacademy.io/blog/x"), "internal");
  assert.equal(src({}, null), "direct");
});

test("who may post, and who is not a visitor", () => {
  for (const o of ["https://vacademy.io", "https://www.vacademy.io", "https://preview.landing-page-1m9.pages.dev", "http://localhost:3457", "http://localhost", "HTTPS://VACADEMY.IO/"]) assert.ok(isAllowedOrigin(o), o);
  for (const o of ["https://evil.example", "https://vacademy.io.evil.example", "http://vacademy.io", "https://landing-page-1m9.pages.dev", "https://localhost:3000", "http://localhost.evil.example", "null", "", null, undefined])
    assert.ok(!isAllowedOrigin(o), String(o));
  for (const ua of ["", null, "Googlebot/2.1 (+http://www.google.com/bot.html)", "curl/8.7.1", "Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/131.0", "facebookexternalhit/1.1", "python-requests/2.32", "WhatsApp/2.23", "Mozilla/5.0 (compatible; bingbot/2.0)", "UptimeRobot/2.0"])
    assert.ok(isBot(ua), String(ua));
  for (const ua of [BROWSER, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1", "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"])
    assert.ok(!isBot(ua), ua);
});

// ---------------------------------------------------------------- merge rules

test("merge: details left are never erased, and only a new valid lead replaces them", () => {
  const withLead = cleanSnapshot(visit("visitor-0005", { lead: { name: "Asha Rao", phone: "9876543210", where: "Plan form" } }))!;
  const later = cleanSnapshot(visit("visitor-0005", { lead: null }))!;
  assert.deepEqual(mergeSnapshot(withLead, later).lead, withLead.lead, "a later snapshot without a lead keeps the stored one");
  const partial = cleanSnapshot(visit("visitor-0005", { lead: { organisation: "Sunrise School" } }))!;
  assert.deepEqual(mergeSnapshot(withLead, partial).lead, withLead.lead, "an incomplete lead does not replace a valid one");
  const second = cleanSnapshot(visit("visitor-0005", { lead: { name: "Ravi Kumar", email: "ravi@example.com" } }))!;
  assert.equal(mergeSnapshot(withLead, second).lead?.name, "Ravi Kumar", "a new valid lead replaces the stored one");
});

test("merge: progress never goes backwards; who they are follows the latest snapshot that says so", () => {
  const far = cleanSnapshot(visit("visitor-0006", { top: "education", topLabel: "Education institute", sub: "school", subLabel: "School", maxStop: 5, stopsSeen: ["marketing", "sales", "finance"], finished: true, questions: ["Q1", "Q2"], asked: ["typed one"], ms: 90_000 }))!;
  const reset = cleanSnapshot(visit("visitor-0006", { maxStop: 0, stopsSeen: ["marketing", "hr"], questions: ["Q3", "Q1"], asked: ["typed two"], ms: 4_000 }))!;
  const m = mergeSnapshot(far, reset);
  assert.equal(m.maxStop, 5);
  assert.deepEqual(m.stopsSeen, ["marketing", "sales", "finance", "hr"]);
  assert.equal(m.finished, true);
  assert.deepEqual(m.questions, ["Q1", "Q2", "Q3"], "union in the order first seen");
  assert.deepEqual(m.asked, ["typed one", "typed two"]);
  assert.equal(m.ms, 90_000);
  assert.deepEqual([m.top, m.sub, m.subLabel], ["education", "school", "School"], "a snapshot with no segment keeps the stored one");

  const changed = cleanSnapshot(visit("visitor-0006", { top: "fitness", topLabel: "Fitness academy", sub: "yoga", subLabel: "Yoga studio" }))!;
  assert.deepEqual([mergeSnapshot(far, changed).top, mergeSnapshot(far, changed).sub, mergeSnapshot(far, changed).subLabel], ["fitness", "yoga", "Yoga studio"], "a visitor may change who they are");
  const otherTopNoSub = cleanSnapshot(visit("visitor-0006", { top: "fitness" }))!;
  assert.equal(mergeSnapshot(far, otherTopNoSub).sub, null, "the old sub-segment does not follow a new segment");
  const sameTopNoSub = cleanSnapshot(visit("visitor-0006", { top: "education" }))!;
  assert.deepEqual([mergeSnapshot(far, sameTopNoSub).sub, mergeSnapshot(far, sameTopNoSub).topLabel], ["school", "Education institute"]);

  const many = cleanSnapshot(visit("visitor-0006", { questions: Array.from({ length: 20 }, (_, i) => `New ${i}`), asked: Array.from({ length: 10 }, (_, i) => `More ${i}`) }))!;
  assert.equal(mergeSnapshot(far, many).questions.length, 20, "capped at 20");
  assert.equal(mergeSnapshot(far, many).asked.length, 10, "capped at 10");
  assert.deepEqual(mergeSnapshot(far, many).questions.slice(0, 2), ["Q1", "Q2"]);
});

// ---------------------------------------------------------------- ingest

test("ingest: stores a visit, answers 204 with the site's CORS header, and never keeps the address", async () => {
  const db = await sqliteSiteDb(":memory:");
  const store = siteStore(db, "sqlite");
  const res = await post(store, visit("visitor-0007", { top: "education", sub: "school" }), { headers: { "CF-Connecting-IP": "203.0.113.9" }, cf: { country: "IN", region: "Maharashtra", city: "Pune" } });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://vacademy.io");
  const v = (await j(await read(store, "/visitors/visitor-0007"))).visitor;
  assert.deepEqual([v.country, v.region, v.city, v.top, v.sub], ["IN", "Maharashtra", "Pune", "education", "school"]);
  const everything = JSON.stringify([await db.prepare("SELECT * FROM site_visitors").all(), await db.prepare("SELECT * FROM site_rate").all()]);
  assert.ok(!everything.includes("203.0.113.9"), "the IP address is not stored anywhere");
  const rate = (await db.prepare("SELECT key FROM site_rate ORDER BY key").all<{ key: string }>()).results!.map((r) => r.key);
  assert.equal(rate.length, 2);
  assert.match(rate[0], /^all:\d{4}-\d{2}-\d{2}$/);
  assert.match(rate[1], /^n:[0-9a-f]{32}$/);
  assert.notEqual(await networkKey("203.0.113.9", "2026-12-18", "a"), await networkKey("203.0.113.9", "2026-12-18", "b"), "the salt changes the hash");
  assert.notEqual(await networkKey("203.0.113.9", "2026-12-18", "a"), await networkKey("203.0.113.9", "2026-12-19", "a"), "so does the day");
});

test("ingest: refuses what it cannot read", async () => {
  const store = await fresh();
  assert.equal((await post(store, null, { raw: "{not json" })).status, 400);
  assert.equal((await post(store, { v: 1 })).status, 400, "no visitor id");
  assert.equal((await post(store, { v: 3, id: "visitor-0008" })).status, 400, "unknown version");
  assert.equal((await post(store, null, { raw: "" })).status, 400, "empty body");
  const big = JSON.stringify(visit("visitor-0008", { padding: "x".repeat(SITE_LIMITS.bodyBytes) }));
  assert.equal((await post(store, null, { raw: big })).status, 413);
  assert.equal((await post(store, visit("visitor-0008"), { headers: { "Content-Length": "999999" } })).status, 413, "refused on the declared size alone");
  assert.equal((await j(await read(store, "/visitors"))).total, 0, "nothing was stored");
  const get = await handleSiteIngest(new Request(`http://localhost${SITE_INGEST_PATH}`, { headers: { "User-Agent": BROWSER } }), store);
  assert.equal(get.status, 405);
  assert.equal((await post(null, visit("visitor-0008"))).status, 503, "no store bound");
});

test("ingest: the origin rule", async () => {
  const store = await fresh();
  assert.equal((await post(store, visit("visitor-0009"), { headers: { Origin: "https://evil.example" } })).status, 403);
  // A page that hides where it is (a sandboxed frame on any site sends "null") is not one of ours either.
  assert.equal((await post(store, visit("visitor-0009"), { headers: { Origin: "null" } })).status, 403);
  assert.equal((await j(await read(store, "/visitors"))).total, 0);
  for (const origin of ["https://www.vacademy.io", "https://preview.landing-page-1m9.pages.dev", "http://localhost:3457"]) {
    const res = await post(store, visit("visitor-0009"), { headers: { Origin: origin } });
    assert.equal(res.status, 204, origin);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), origin);
  }
  // No Origin header at all (not a browser): accepted, with no CORS header to echo.
  const bare = await handleSiteIngest(new Request(`http://localhost${SITE_INGEST_PATH}`, { method: "POST", headers: { "User-Agent": BROWSER }, body: JSON.stringify(visit("visitor-0010")) }), store);
  assert.equal(bare.status, 204);
  assert.equal(bare.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal((await j(await read(store, "/visitors"))).total, 2);

  const preflight = (origin: string) => handleSiteIngest(new Request(`http://localhost${SITE_INGEST_PATH}`, { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "POST" } }), store);
  const yes = await preflight("https://vacademy.io");
  assert.equal(yes.status, 204);
  assert.equal(yes.headers.get("Access-Control-Allow-Origin"), "https://vacademy.io");
  assert.match(yes.headers.get("Access-Control-Allow-Methods") ?? "", /POST/);
  const no = await preflight("https://evil.example");
  assert.equal(no.status, 403);
  assert.equal(no.headers.get("Access-Control-Allow-Origin"), null);
});

test("ingest: crawlers and test browsers are thanked and not stored", async () => {
  const store = await fresh();
  for (const ua of ["Googlebot/2.1 (+http://www.google.com/bot.html)", "Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/131.0 Safari/537.36", "curl/8.7.1"]) {
    assert.equal((await post(store, visit("visitor-0011"), { headers: { "User-Agent": ua } })).status, 204, ua);
  }
  assert.equal((await j(await read(store, "/visitors"))).total, 0);
});

test("upsert: a second snapshot replaces the first, keeps first-seen, and keeps what cannot be undone", async () => {
  const store = await fresh();
  await post(store, visit("visitor-0012", { top: "education", topLabel: "Education institute", sub: "school", subLabel: "School", maxStop: 4, stopsSeen: ["marketing", "sales", "academics", "exams", "finance"], questions: ["Q1"], lead: { name: "Asha Rao", phone: "9876543210", where: "Plan slip" } }), { now: at("2026-12-10T09:00:00.000Z"), cf: { country: "IN", city: "Pune" } });
  // Next day: a different segment, less progress in the body, no lead (the browser forgot it), no location.
  const res = await post(store, visit("visitor-0012", { top: "fitness", topLabel: "Fitness academy", sub: "yoga", subLabel: "Yoga studio", maxStop: 1, stopsSeen: ["marketing", "sales"], questions: ["Q2"], asked: ["do you have an app?"], lead: null, finished: true }), { now: at("2026-12-11T10:30:00.000Z") });
  assert.equal(res.status, 204);
  const list: VisitorList = await j(await read(store, "/visitors?days=30", {}, ok, at("2026-12-12T00:00:00.000Z")));
  assert.equal(list.total, 1, "one visitor, not two");
  const v = list.items[0];
  assert.equal(v.firstAt, "2026-12-10T09:00:00.000Z");
  assert.equal(v.lastAt, "2026-12-11T10:30:00.000Z");
  assert.equal(v.updates, 2);
  assert.deepEqual([v.top, v.sub, v.subLabel], ["fitness", "yoga", "Yoga studio"]);
  assert.deepEqual([v.maxStop, v.stops, v.questions, v.asked, v.finished], [4, 5, 2, 1, true]);
  assert.deepEqual([v.hasLead, v.leadName, v.leadPhone], [true, "Asha Rao", "9876543210"], "the lead survives a later snapshot without one");
  assert.deepEqual([v.country, v.city], ["IN", "Pune"], "the location survives a later snapshot without one");
  const detail = (await j(await read(store, "/visitors/visitor-0012"))).visitor;
  assert.deepEqual(detail.snapshot.questions, ["Q1", "Q2"]);
  assert.equal(detail.snapshot.lead.where, "Plan slip");
});

test("limit: 80 updates per visitor id per day; a visitor who comes back is never cut off for good", async () => {
  const store = await fresh();
  const day1 = at("2026-12-18T08:00:00.000Z");
  for (let i = 0; i < SITE_LIMITS.updatesPerVisitor; i++) assert.equal((await post(store, visit("visitor-0013", { ms: i }), { now: day1 })).status, 204, `update ${i + 1}`);
  assert.equal((await post(store, visit("visitor-0013", { ms: 999_999, top: "education" }), { now: day1 })).status, 429);
  assert.equal((await post(store, visit("visitor-0013", { top: "education" }), { now: at("2026-12-18T23:59:59.000Z") })).status, 429, "still the same day (UTC)");
  let v = (await j(await read(store, "/visitors/visitor-0013"))).visitor;
  assert.equal(v.updates, 80);
  assert.equal(v.top, null, "the refused updates changed nothing");
  assert.equal((await post(store, visit("visitor-0014"), { now: day1 })).status, 204, "other visitors are unaffected");

  // The next day the same visitor is welcome again, and gets a full day's allowance.
  const day2 = at("2026-12-19T00:00:01.000Z");
  for (let i = 0; i < SITE_LIMITS.updatesPerVisitor; i++) assert.equal((await post(store, visit("visitor-0013", { top: "education", ms: i }), { now: day2 })).status, 204, `day 2 update ${i + 1}`);
  assert.equal((await post(store, visit("visitor-0013", { top: "fitness" }), { now: day2 })).status, 429);
  v = (await j(await read(store, "/visitors/visitor-0013"))).visitor;
  assert.deepEqual([v.updates, v.top, v.firstAt, v.lastAt], [160, "education", "2026-12-18T08:00:00.000Z", "2026-12-19T00:00:01.000Z"], "the lifetime count keeps growing; first seen stays");
  assert.equal((await post(store, visit("visitor-0013", { top: "fitness" }), { now: at("2026-12-25T10:00:00.000Z") })).status, 204, "and a week later");
});

test("limit: 400 updates and 60 new visitors per network per day, counted afresh the next day", async () => {
  const day1 = at("2026-12-18T08:00:00.000Z");
  const store = await fresh();
  const from = (ip: string, now = day1) => ({ headers: { "CF-Connecting-IP": ip }, now });

  // 5 visitors x 80 updates = 400 from one network: all accepted.
  for (let n = 0; n < 5; n++) for (let i = 0; i < 80; i++) assert.equal((await post(store, visit(`net-a-visitor-${n}`, { ms: i }), from("198.51.100.1"))).status, 204);
  assert.equal((await post(store, visit("net-a-visitor-5"), from("198.51.100.1"))).status, 429, "update 401 from the same network");
  assert.equal((await post(store, visit("net-b-visitor-0"), from("198.51.100.2"))).status, 204, "another network is unaffected");
  assert.equal((await post(store, visit("net-a-visitor-5"), from("198.51.100.1", at("2026-12-19T08:00:00.000Z")))).status, 204, "accepted again the next day");

  // 60 new visitor ids from one network, then the 61st is refused; an update to a known id still passes.
  for (let n = 0; n < 60; n++) assert.equal((await post(store, visit(`net-c-visitor-${n}`), from("198.51.100.3"))).status, 204, `new id ${n + 1}`);
  assert.equal((await post(store, visit("net-c-visitor-60"), from("198.51.100.3"))).status, 429, "61st new id");
  assert.equal((await post(store, visit("net-c-visitor-0", { top: "arts" }), from("198.51.100.3"))).status, 204, "a known visitor can still update");
  assert.equal((await j(await read(store, "/visitors/net-c-visitor-60"))).message, "No such visitor. The entry may have been deleted.");
});

test("limit: new visitors per day in total (default 20,000)", async () => {
  assert.equal(SITE_LIMITS.newPerDay, 20_000);
  const store = await fresh();
  const opts = { limits: { newPerDay: 3 }, now: at("2026-12-18T08:00:00.000Z") };
  for (const id of ["cap-visitor-1", "cap-visitor-2", "cap-visitor-3"]) assert.equal((await post(store, visit(id), opts)).status, 204);
  assert.equal((await post(store, visit("cap-visitor-4"), opts)).status, 429);
  assert.equal((await post(store, visit("cap-visitor-1", { top: "arts" }), opts)).status, 204, "known visitors can still update");
  assert.equal((await post(store, visit("cap-visitor-4"), { ...opts, now: at("2026-12-19T08:00:00.000Z") })).status, 204, "room again the next day");
});

test("the limit counters of earlier days are deleted", async () => {
  const db = await sqliteSiteDb(":memory:");
  const store = siteStore(db, "sqlite");
  const keys = async () => (await db.prepare("SELECT day FROM site_rate ORDER BY day").all<{ day: string }>()).results!.map((r) => r.day);
  await post(store, visit("purge-visitor-1"), { headers: { "CF-Connecting-IP": "198.51.100.9" }, now: at("2026-12-18T08:00:00.000Z") });
  assert.deepEqual(await keys(), ["2026-12-18", "2026-12-18"]);
  await post(store, visit("purge-visitor-2"), { headers: { "CF-Connecting-IP": "198.51.100.9" }, now: at("2026-12-19T08:00:00.000Z") });
  assert.deepEqual(await keys(), ["2026-12-19", "2026-12-19"], "the next day's first visit clears the day before");
  await read(store, "/summary", {}, ok, at("2026-12-21T00:00:00.000Z"));
  assert.deepEqual(await keys(), [], "and so does opening the page");
});

// ---------------------------------------------------------------- two at once, and a database emptied under us

/** The same database, except that once, just before a visitor's entry is written, `between` runs first. */
function crossing(db: SiteDb, between: () => Promise<unknown>): SiteDb {
  let pending = true;
  return {
    batch: (statements) => db.batch(statements),
    prepare(sql) {
      const real = db.prepare(sql);
      if (!sql.includes("INSERT INTO site_visitors")) return real;
      return {
        ...real,
        bind: (...values) => {
          const bound = real.bind(...values);
          return {
            ...bound,
            all: async <T>() => {
              if (pending) {
                pending = false;
                await between();
              }
              return bound.all<T>();
            },
          };
        },
      };
    },
  };
}

test("two snapshots of one visitor arriving together: neither one's progress or details are lost", async () => {
  const db = await sqliteSiteDb(":memory:");
  const store = siteStore(db, "sqlite");
  const now = at("2026-12-18T08:00:00.000Z");
  const everyStop = ["marketing", "sales", "academics", "exams", "finance", "hr", "engagement", "owner"];
  assert.equal((await post(store, visit("race-visitor-1", { top: "education", maxStop: 1, stopsSeen: ["marketing", "sales"] }), { now })).status, 204);

  // Snapshot A (a question, no details) has read the entry. Before its write lands, snapshot B
  // (walk finished, details left) is stored in full. A must then merge with B, not write over it.
  const b = visit("race-visitor-1", { top: "education", maxStop: 7, stopsSeen: everyStop, finished: true, lead: { name: "Asha Rao", phone: "9876543210" } });
  const slow = siteStore(crossing(db, async () => assert.equal((await post(store, b, { now })).status, 204)), "sqlite");
  const a = visit("race-visitor-1", { top: "education", maxStop: 2, stopsSeen: ["marketing", "sales", "academics"], questions: ["Do you build our website too?"] });
  assert.equal((await post(slow, a, { now })).status, 204);

  let v = (await j(await read(store, "/visitors/race-visitor-1"))).visitor;
  assert.equal(v.updates, 3, "all three snapshots were counted");
  assert.deepEqual([v.hasLead, v.leadName, v.leadPhone], [true, "Asha Rao", "9876543210"], "B's details survive A");
  assert.deepEqual([v.finished, v.maxStop, v.stops], [true, 7, 8], "B's progress survives A");
  assert.deepEqual(v.snapshot.questions, ["Do you build our website too?"], "and A's question is there too");

  // The same for a visitor nobody has seen yet: both arrive before either is stored.
  const first = visit("race-visitor-2", { lead: { name: "Ravi Kumar", email: "ravi@example.com" } });
  const slow2 = siteStore(crossing(db, async () => assert.equal((await post(store, first, { now })).status, 204)), "sqlite");
  assert.equal((await post(slow2, visit("race-visitor-2", { top: "arts", questions: ["Can parents pay online?"] }), { now })).status, 204);
  v = (await j(await read(store, "/visitors/race-visitor-2"))).visitor;
  assert.deepEqual([v.updates, v.hasLead, v.leadEmail, v.top, v.questions], [2, true, "ravi@example.com", "arts", 1]);
  assert.equal((await j(await read(store, "/summary", {}, ok, now))).totals.landed, 2, "one entry per visitor");
});

test("the tables come back if the database is emptied while the portal is running", async () => {
  const db = await sqliteSiteDb(":memory:");
  const store = siteStore(db, "sqlite");
  assert.equal((await post(store, visit("heal-visitor-1"))).status, 204);

  await db.batch([db.prepare("DROP TABLE site_visitors"), db.prepare("DROP TABLE site_rate")]);
  assert.equal((await post(store, visit("heal-visitor-2"))).status, 204, "a visit is stored once the tables are made again");
  assert.equal((await j(await read(store, "/summary"))).totals.landed, 1);

  await db.prepare("DROP TABLE site_visitors").run();
  assert.equal((await j(await read(store, "/summary"))).totals.landed, 0, "reading makes them again too");

  await db.prepare("DROP TABLE site_rate").run();
  assert.equal((await post(store, visit("heal-visitor-3"), { headers: { "CF-Connecting-IP": "198.51.100.20" } })).status, 204, "only the counters were gone");
  assert.equal((await j(await read(store, "/summary"))).totals.landed, 1);

  // Production's flavour remembers "the tables are made" once per process. A second database still gets its own.
  const one = siteStore(await sqliteSiteDb(":memory:"), "d1");
  const two = siteStore(await sqliteSiteDb(":memory:"), "d1");
  assert.equal((await post(one, visit("heal-visitor-4"))).status, 204);
  assert.equal((await post(two, visit("heal-visitor-5"))).status, 204);
  assert.equal((await j(await read(two, "/visitors/heal-visitor-5"))).visitor.id, "heal-visitor-5");
});

test("a failure that is not a missing table is not retried or hidden", async () => {
  const db = await sqliteSiteDb(":memory:");
  let calls = 0;
  const broken: SiteDb = {
    prepare: (sql) => db.prepare(sql),
    batch: async (statements) => {
      // The schema batch passes; the next batch (the limit counters) fails.
      if (++calls > 1) throw new Error("D1_ERROR: database is locked");
      return db.batch(statements);
    },
  };
  const muted = console.error;
  const logged: unknown[][] = [];
  console.error = (...args: unknown[]) => void logged.push(args);
  try {
    const res = await post(siteStore(broken, "sqlite"), visit("broken-visitor-1"), { headers: { "CF-Connecting-IP": "198.51.100.30" } });
    assert.equal(res.status, 500);
    assert.deepEqual(await j(res), { message: "The visit could not be stored." });
  } finally {
    console.error = muted;
  }
  assert.equal(calls, 2, "tried once");
  assert.ok(!JSON.stringify(logged).includes("198.51.100.30"), "the address is not in the log line");
});

// ---------------------------------------------------------------- reading

/** Six visitors over three days: the fixed data set the summary numbers below are checked against. */
async function seeded(): Promise<SiteStore> {
  const store = await fresh();
  const say = async (iso: string, body: Record<string, unknown>, cf: Record<string, string> = { country: "IN", city: "Pune" }) => assert.equal((await post(store, body, { now: at(iso), cf })).status, 204);
  // 1. Landed only (phone, Google search).
  await say("2026-12-16T05:00:00.000Z", visit("seed-landed-01", { device: "phone", ref: "https://www.google.com/" }));
  // 2. Picked education → school, walked three stops, tapped two questions (desktop, Google Ads).
  await say("2026-12-16T06:00:00.000Z", visit("seed-school-02", { top: "education", topLabel: "Education institute", sub: "school", subLabel: "School", maxStop: 2, stopsSeen: ["marketing", "sales", "academics"], questions: ["Do you build our website too?", "Is AI calling included in the price?"], device: "desktop", utm: { utm_source: "google", utm_medium: "cpc" } }));
  // 3. Picked education → school, finished, tapped one question, typed one, left details (phone, Mumbai).
  await say("2026-12-17T07:00:00.000Z", visit("seed-school-03", { top: "education", topLabel: "Education institute", sub: "school", subLabel: "School", maxStop: 7, stopsSeen: ["marketing", "sales", "academics", "exams", "finance", "hr", "engagement", "owner"], finished: true, questions: ["Do you build our website too?"], asked: ["can it integrate with Tally?"], lead: { name: "Asha Rao", phone: "9876543210", organisation: "Sunrise School", where: "Plan form" }, device: "phone", utm: { utm_source: "google" } }), { country: "IN", city: "Mumbai" });
  // 4. Picked fitness → yoga, walked one stop, tapped one question (tablet, direct, Singapore).
  await say("2026-12-17T08:00:00.000Z", visit("seed-yoga-04", { top: "fitness", topLabel: "Fitness academy", sub: "yoga", subLabel: "Yoga studio", maxStop: 0, stopsSeen: ["marketing"], questions: ["Can trials be automatic?"], device: "tablet" }), { country: "SG", city: "Singapore" });
  // 5. Did not pick, but scrolled through five stops and typed a question (desktop, LinkedIn).
  await say("2026-12-18T09:00:00.000Z", visit("seed-scroll-05", { maxStop: 4, stopsSeen: ["marketing", "sales", "academics", "exams", "finance"], asked: ["do you have a mobile app?"], device: "desktop", ref: "https://www.linkedin.com/feed/" }));
  // 6. Picked something this page does not know, left an email (desktop, direct).
  await say("2026-12-18T10:00:00.000Z", visit("seed-other-06", { top: "museum", topLabel: "Museum", lead: { name: "Ravi Kumar", email: "ravi@example.com" }, device: "desktop" }));
  return store;
}
const NOW = at("2026-12-18T12:00:00.000Z");

test("summary: the funnel, who came, how far, what they asked and where from", async () => {
  const s: SiteSummary = await j(await read(await seeded(), "/summary?days=30", {}, ok, NOW));
  assert.equal(s.configured, true);
  assert.equal(s.days, 30);
  assert.deepEqual(s.totals, { landed: 6, picked: 4, walked: 4, finished: 1, asked: 4, leads: 2 });

  assert.deepEqual(
    s.segments.map((r) => [r.top, r.sub, r.subLabel, r.visitors, r.walked, r.finished, r.asked, r.leads]),
    [
      ["education", "school", "School", 2, 2, 1, 2, 1],
      ["fitness", "yoga", "Yoga studio", 1, 1, 0, 1, 0],
      ["museum", null, null, 1, 0, 0, 0, 1],
    ]
  );
  const groups = groupSegments(s.segments);
  assert.deepEqual(groups.map((g) => [g.key, g.name, g.visitors, g.leads]), [["education", "Education institute", 2, 1], ["fitness", "Fitness academy", 1, 0], ["other", "Other", 1, 1]]);
  assert.equal(groups[2].subs[0].name, "Museum");

  // Furthest stops were 2, 7, 0 and 4, so: 4 reached stop 1, 3 reached stops 2-3, 2 reached 4-5, 1 reached 6-8.
  assert.deepEqual(s.stops.map((x) => x.id), ["marketing", "sales", "academics", "exams", "finance", "hr", "engagement", "owner"]);
  assert.deepEqual(s.stops.map((x) => x.reached), [4, 3, 3, 2, 2, 1, 1, 1]);

  assert.deepEqual(s.questions, [
    { q: "Do you build our website too?", top: "education", n: 2 },
    { q: "Can trials be automatic?", top: "fitness", n: 1 },
    { q: "Is AI calling included in the price?", top: "education", n: 1 },
  ]);
  assert.deepEqual(topQuestions(s.questions, ""), [{ q: "Do you build our website too?", n: 2 }, { q: "Can trials be automatic?", n: 1 }, { q: "Is AI calling included in the price?", n: 1 }]);
  assert.deepEqual(topQuestions(s.questions, "fitness"), [{ q: "Can trials be automatic?", n: 1 }]);
  // A question tapped by someone who did not pick, and by someone with an unlisted choice, is counted apart.
  const mixed = [{ q: "A", top: null, n: 2 }, { q: "A", top: "museum", n: 1 }, { q: "B", top: "arts", n: 1 }];
  assert.deepEqual(topQuestions(mixed, ""), [{ q: "A", n: 3 }, { q: "B", n: 1 }]);
  assert.deepEqual(topQuestions(mixed, "none"), [{ q: "A", n: 2 }]);
  assert.deepEqual(topQuestions(mixed, "other"), [{ q: "A", n: 1 }]);
  assert.deepEqual(topQuestions(mixed, "arts"), [{ q: "B", n: 1 }]);
  assert.deepEqual(s.typed.map((t) => [t.q, t.id, t.top, t.subLabel]), [["do you have a mobile app?", "seed-scroll-05", null, null], ["can it integrate with Tally?", "seed-school-03", "education", "School"]], "newest first");

  assert.deepEqual(s.sources, [
    { source: "direct", visitors: 2, leads: 1 },
    { source: "google", visitors: 2, leads: 1 },
    { source: "google.com", visitors: 1, leads: 0 },
    { source: "linkedin.com", visitors: 1, leads: 0 },
  ]);
  assert.deepEqual(s.devices, [{ device: "desktop", visitors: 3 }, { device: "phone", visitors: 2 }, { device: "tablet", visitors: 1 }]);
  assert.deepEqual(s.countries, [{ country: "IN", visitors: 5, leads: 2 }, { country: "SG", visitors: 1, leads: 0 }]);
  assert.deepEqual(s.cities, [{ city: "Pune", country: "IN", visitors: 4 }, { city: "Mumbai", country: "IN", visitors: 1 }, { city: "Singapore", country: "SG", visitors: 1 }]);
  assert.deepEqual(s.byDay, [
    { day: "2026-12-16", landed: 2, picked: 1, leads: 0 },
    { day: "2026-12-17", landed: 2, picked: 2, leads: 1 },
    { day: "2026-12-18", landed: 2, picked: 1, leads: 1 },
  ]);
});

test("summary: the range, the viewer's time zone and an empty store", async () => {
  const store = await seeded();
  // One day back from noon on the 18th: only the two visits of the 18th.
  const day: SiteSummary = await j(await read(store, "/summary?days=1", {}, ok, NOW));
  assert.deepEqual(day.totals, { landed: 2, picked: 1, walked: 1, finished: 0, asked: 1, leads: 1 });
  assert.equal(day.from, "2026-12-17T12:00:00.000Z");
  // Seen from Los Angeles (UTC-8) the two visits of the 16th fall on the 15th, and 07:00 UTC on the 17th is still the 16th.
  const west: SiteSummary = await j(await read(store, "/summary?days=30&tz=-480", {}, ok, NOW));
  assert.deepEqual(west.byDay.map((d) => [d.day, d.landed]), [["2026-12-15", 2], ["2026-12-16", 1], ["2026-12-17", 1], ["2026-12-18", 2]]);
  // Seen from India (UTC+5:30) every visit stays on its own day.
  const india: SiteSummary = await j(await read(store, "/summary?days=30&tz=330", {}, ok, NOW));
  assert.deepEqual(india.byDay.map((d) => [d.day, d.landed]), [["2026-12-16", 2], ["2026-12-17", 2], ["2026-12-18", 2]]);
  assert.equal((await j(await read(store, "/summary?days=99999&tz=abc", {}, ok, NOW))).days, 365, "the range is capped at a year");

  const empty: SiteSummary = await j(await read(await fresh(), "/summary", {}, ok, NOW));
  assert.deepEqual(empty.totals, { landed: 0, picked: 0, walked: 0, finished: 0, asked: 0, leads: 0 });
  assert.deepEqual(empty.stops.map((x) => x.reached), [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual([empty.segments, empty.questions, empty.typed, empty.sources, empty.byDay], [[], [], [], [], []]);
  assert.equal(share(0, 0), "—");
  assert.equal(share(1, 3), "33%");
  assert.equal(share(5, 4), "100%", "never above 100%");
});

test("list: newest first, filters, search and paging", async () => {
  const store = await seeded();
  const ids = async (query: string) => ((await j(await read(store, `/visitors?${query}`, {}, ok, NOW))) as VisitorList).items.map((v) => v.id);
  assert.deepEqual(await ids("days=30"), ["seed-other-06", "seed-scroll-05", "seed-yoga-04", "seed-school-03", "seed-school-02", "seed-landed-01"]);
  assert.deepEqual(await ids("days=30&top=education"), ["seed-school-03", "seed-school-02"]);
  assert.deepEqual(await ids("days=30&top=education&sub=school&lead=1"), ["seed-school-03"]);
  assert.deepEqual(await ids("days=30&top=none"), ["seed-scroll-05", "seed-landed-01"]);
  assert.deepEqual(await ids("days=30&top=other"), ["seed-other-06"]);
  assert.deepEqual(await ids("days=30&lead=1"), ["seed-other-06", "seed-school-03"]);
  assert.deepEqual(await ids("days=1"), ["seed-other-06", "seed-scroll-05"]);
  // Search looks through names, phone numbers, emails, organisations, segments, typed questions, source and place.
  assert.deepEqual(await ids("days=30&q=asha"), ["seed-school-03"]);
  assert.deepEqual(await ids("days=30&q=98765"), ["seed-school-03"]);
  assert.deepEqual(await ids("days=30&q=SUNRISE"), ["seed-school-03"]);
  assert.deepEqual(await ids("days=30&q=ravi%40example"), ["seed-other-06"]);
  assert.deepEqual(await ids("days=30&q=tally"), ["seed-school-03"]);
  assert.deepEqual(await ids("days=30&q=yoga"), ["seed-yoga-04"]);
  assert.deepEqual(await ids("days=30&q=mumbai"), ["seed-school-03"]);
  assert.deepEqual(await ids("days=30&q=linkedin"), ["seed-scroll-05"]);
  assert.deepEqual(await ids("days=30&q=100%25"), [], "% is searched for as text, not as a wildcard");
  assert.deepEqual(await ids("days=30&q=_"), []);

  const page = async (n: number): Promise<VisitorList> => j(await read(store, `/visitors?days=30&size=4&page=${n}`, {}, ok, NOW));
  const [p0, p1, p2] = [await page(0), await page(1), await page(2)];
  assert.deepEqual([p0.total, p0.size, p0.page, p0.items.length], [6, 4, 0, 4]);
  assert.deepEqual(p1.items.map((v) => v.id), ["seed-school-02", "seed-landed-01"]);
  assert.deepEqual([p2.total, p2.items.length], [6, 0]);
  assert.equal(((await j(await read(store, "/visitors?size=5000", {}, ok, NOW))) as VisitorList).size, 100, "at most 100 a page");

  const row = p0.items.find((v) => v.id === "seed-school-03")!;
  assert.deepEqual(
    [row.topLabel, row.subLabel, row.maxStop, row.stops, row.questions, row.asked, row.finished, row.hasLead, row.leadName, row.leadPhone, row.leadOrganisation, row.source, row.country, row.city, row.device],
    ["Education institute", "School", 7, 8, 1, 1, true, true, "Asha Rao", "9876543210", "Sunrise School", "google", "IN", "Mumbai", "phone"]
  );
});

test("one visitor's whole journey, and deleting an entry", async () => {
  const store = await seeded();
  const one = await j(await read(store, "/visitors/seed-school-03"));
  assert.equal(one.visitor.snapshot.asked[0], "can it integrate with Tally?");
  assert.equal(one.visitor.snapshot.lead.where, "Plan form");
  assert.equal((await read(store, "/visitors/nobody-here")).status, 404);

  const del = await read(store, "/visitors/seed-school-03", { method: "DELETE" });
  assert.deepEqual(await j(del), { deleted: true });
  assert.deepEqual(await j(await read(store, "/visitors/seed-school-03", { method: "DELETE" })), { deleted: false }, "deleting twice is harmless");
  assert.equal((await read(store, "/visitors/seed-school-03")).status, 404);
  const after: SiteSummary = await j(await read(store, "/summary?days=30", {}, ok, NOW));
  assert.deepEqual([after.totals.landed, after.totals.leads, after.totals.finished], [5, 1, 0]);
  assert.equal((await read(store, "/nonsense")).status, 404);
});

test("the read routes refuse a caller who is not signed in", async () => {
  const store = await seeded();
  for (const route of ["/status", "/summary", "/visitors", "/visitors/seed-school-03"]) {
    assert.equal((await handleSiteRead(new Request(`${BASE}${route}`), store, ok, "x")).status, 401, `${route} with no token`);
    assert.equal((await read(store, route, {}, async () => false)).status, 401, `${route} with a token the backend rejects`);
    assert.equal((await read(store, route, {}, async () => { throw new Error("timeout"); })).status, 503, `${route} when the backend cannot be asked`);
  }
  assert.equal((await read(store, "/visitors/seed-school-03", { method: "DELETE" }, async () => false)).status, 401);
  assert.equal((await j(await read(store, "/visitors", {}, ok, NOW))).total, 6, "nothing was deleted by the refused caller");
});

test("without a store: reads say not connected, the ingest answers 503", async () => {
  const status = await j(await read(null, "/status"));
  assert.deepEqual([status.configured, status.store], [false, null]);
  assert.match(status.message, /SITE_VISITORS_SETUP\.md/);
  const summary: SiteSummary = await j(await read(null, "/summary"));
  assert.equal(summary.configured, false);
  assert.equal(summary.totals.landed, 0);
  assert.equal((await j(await read(null, "/visitors"))).configured, false);
  assert.equal((await read(null, "/visitors/x", { method: "DELETE" })).status, 503);
  const refused = await post(null, visit("visitor-0009"));
  assert.equal(refused.status, 503);
  assert.deepEqual(await j(refused), { message: "Visits are not being kept right now." }, "the public caller is not told how the portal is set up");
  assert.deepEqual([(await j(await read(await fresh(), "/status"))).configured, (await j(await read(await fresh(), "/status"))).store], [true, "sqlite"]);
});

// ---------------------------------------------------------------- wiring

test("the Pages Function: the ingest is public, everything else is behind the allowlist, and nothing is proxied", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const fn = readFileSync(path.join(root, "functions/[[route]].ts"), "utf8");
  const block = /if \(path === SITE_ROUTE_PREFIX[\s\S]*?\n {2}\}\n/.exec(fn)?.[0] ?? "";
  assert.ok(block, "the /site-api block exists");
  const ingest = block.indexOf("handleSiteIngest(");
  const gate = block.indexOf("portalUser(context)");
  const readAt = block.indexOf("handleSiteRead(");
  assert.ok(ingest > 0 && gate > ingest && readAt > gate, "ingest first (public), then the allowlist, then the read routes");
  assert.match(block, /SITE_DB \|\| context\.env\.PM_DB/);
  const services = /const SERVICES = \[([\s\S]*?)\]/.exec(fn)?.[1] ?? "";
  assert.ok(!services.includes("/site-api"), "the visitor store must not be proxied to the platform backend");
  assert.ok(!fn.includes("site-visitors-sqlite"), "the Node-only SQLite adapter must not reach the Pages Function");
  const server = readFileSync(path.join(root, "server/site-visitors.ts"), "utf8");
  assert.ok(!/node:|site-visitors-sqlite/.test(server.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")), "server/site-visitors.ts must stay free of Node-only imports");
  const lib = readFileSync(path.join(root, "src/lib/site-visitors.ts"), "utf8");
  assert.ok(!/^import /m.test(lib), "the shared module imports nothing");
});
