/**
 * Website visitors store: what the vacademy.io homepage reports about each visit (who the visitor
 * says they are, how far they followed the walk, what they asked, the details they left).
 *
 * Like the PM store it is SEPARATE from the Vacademy platform backend: nothing here reads or
 * writes platform databases, and no platform service reads this store.
 *
 * Two doors:
 *   POST /site-api/v1/visits   public. The homepage posts a snapshot; nobody signs in.
 *   everything else            portal users only (allowlist + the backend accepts the token).
 *
 * Runs server-side only:
 *   production  Cloudflare Pages Function (functions/[[route]].ts) on a D1 database
 *               (binding SITE_DB, or PM_DB when SITE_DB is not bound)
 *   pnpm dev    Vite middleware (vite.config.ts) on a SQLite file in .pm-data/ (git-ignored)
 *
 * The same SQL serves both, and every count is worked out by the database: a Pages Function has
 * a small CPU budget, so it never parses thousands of rows.
 *
 * Setup guide: docs/command-center/SITE_VISITORS_SETUP.md
 */
import { checkSignIn, SIGN_IN_UNAVAILABLE } from "./ga-report.ts";
import {
  EMPTY_TOTALS,
  SITE_LIMITS,
  SITE_STOPS,
  SITE_TOPS,
  cleanSnapshot,
  cleanText,
  isAllowedOrigin,
  isBot,
  isLead,
  mergeSnapshot,
  sourceOf,
  type SiteLimits,
  type SiteSummary,
  type VisitSnapshot,
  type VisitorDetail,
  type VisitorList,
  type VisitorRow,
} from "../src/lib/site-visitors.ts";

export const SITE_ROUTE_PREFIX = "/site-api/v1";
export const SITE_INGEST_PATH = `${SITE_ROUTE_PREFIX}/visits`;

// ---------------------------------------------------------------- the database

type Bind = string | number | null;

/** The slice of Cloudflare's D1 binding this file uses (server/site-visitors-sqlite.ts copies it for dev and tests). */
export interface SiteDb {
  prepare(sql: string): SiteStatement;
  batch(statements: SiteStatement[]): Promise<{ results?: unknown[] }[]>;
}
export interface SiteStatement {
  bind(...values: Bind[]): SiteStatement;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  run(): Promise<unknown>;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS site_visitors (
    id TEXT PRIMARY KEY,
    first_at TEXT NOT NULL,
    first_day TEXT NOT NULL,
    last_at TEXT NOT NULL,
    updates INTEGER NOT NULL DEFAULT 1,
    updates_day TEXT NOT NULL DEFAULT '',
    updates_today INTEGER NOT NULL DEFAULT 0,
    top TEXT,
    top_label TEXT,
    sub TEXT,
    sub_label TEXT,
    max_stop INTEGER NOT NULL DEFAULT -1,
    stops INTEGER NOT NULL DEFAULT 0,
    questions INTEGER NOT NULL DEFAULT 0,
    asked INTEGER NOT NULL DEFAULT 0,
    finished INTEGER NOT NULL DEFAULT 0,
    has_lead INTEGER NOT NULL DEFAULT 0,
    lead_name TEXT,
    lead_phone TEXT,
    lead_email TEXT,
    lead_org TEXT,
    country TEXT,
    region TEXT,
    city TEXT,
    device TEXT,
    source TEXT,
    search TEXT,
    data TEXT NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS site_visitors_last ON site_visitors (last_at)",
  "CREATE INDEX IF NOT EXISTS site_visitors_first_day ON site_visitors (first_day)",
  "CREATE INDEX IF NOT EXISTS site_visitors_top ON site_visitors (top, sub, last_at)",
  "CREATE INDEX IF NOT EXISTS site_visitors_lead ON site_visitors (has_lead, last_at)",
  // Counters for the limits. `key` is a salted hash of network + day (or "all:<day>"); never an address.
  "CREATE TABLE IF NOT EXISTS site_rate (key TEXT PRIMARY KEY, day TEXT NOT NULL, updates INTEGER NOT NULL DEFAULT 0, fresh INTEGER NOT NULL DEFAULT 0)",
  "CREATE INDEX IF NOT EXISTS site_rate_day ON site_rate (day)",
];

const ROW_COLS =
  "id, first_at, last_at, updates, top, top_label, sub, sub_label, max_stop, stops, questions, asked, finished, has_lead, lead_name, lead_phone, lead_email, lead_org, source, country, region, city, device";

interface DbRow {
  id: string;
  first_at: string;
  last_at: string;
  updates: number;
  top: string | null;
  top_label: string | null;
  sub: string | null;
  sub_label: string | null;
  max_stop: number;
  stops: number;
  questions: number;
  asked: number;
  finished: number;
  has_lead: number;
  lead_name: string | null;
  lead_phone: string | null;
  lead_email: string | null;
  lead_org: string | null;
  source: string | null;
  country: string | null;
  region: string | null;
  city: string | null;
  device: string | null;
}

const int = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

function toRow(r: DbRow): VisitorRow {
  return {
    id: String(r.id),
    firstAt: String(r.first_at),
    lastAt: String(r.last_at),
    updates: int(r.updates),
    top: text(r.top),
    topLabel: text(r.top_label),
    sub: text(r.sub),
    subLabel: text(r.sub_label),
    maxStop: int(r.max_stop),
    stops: int(r.stops),
    questions: int(r.questions),
    asked: int(r.asked),
    finished: int(r.finished) > 0,
    hasLead: int(r.has_lead) > 0,
    leadName: text(r.lead_name),
    leadPhone: text(r.lead_phone),
    leadEmail: text(r.lead_email),
    leadOrganisation: text(r.lead_org),
    source: text(r.source) ?? "direct",
    country: text(r.country),
    region: text(r.region),
    city: text(r.city),
    device: text(r.device),
  };
}

export interface Geo {
  country: string | null;
  region: string | null;
  city: string | null;
}

export interface IngestContext {
  /** Salted hash of the caller's network for today, or null when the address is unknown. */
  net: string | null;
  /** Today, YYYY-MM-DD (UTC). */
  day: string;
  nowIso: string;
  geo: Geo;
  limits: SiteLimits;
}

export interface ListQuery {
  fromIso: string;
  /** A segment slug, "none" (did not pick) or "other" (a slug we do not know). */
  top?: string;
  sub?: string;
  leadOnly?: boolean;
  search?: string;
  page: number;
  size: number;
}

export interface SiteStore {
  kind: "d1" | "sqlite";
  /** Stores one cleaned snapshot. "limited" when one of the caps refused it. */
  ingest(snapshot: VisitSnapshot, ctx: IngestContext): Promise<"stored" | "limited">;
  summary(fromIso: string, tzMinutes: number): Promise<Pick<SiteSummary, "totals" | "segments" | "byDay" | "stops" | "questions" | "typed" | "sources" | "devices" | "countries" | "cities">>;
  list(query: ListQuery): Promise<{ items: VisitorRow[]; total: number }>;
  get(id: string): Promise<VisitorDetail | null>;
  remove(id: string): Promise<boolean>;
  /** Forgets the limit counters of earlier days. */
  purgeRates(day: string): Promise<void>;
}

// One schema check per database per process. D1 hands the same database to every request of an
// isolate, so production pays for it once; tests open many databases, hence the map.
let d1Ready: Promise<unknown> | null = null;
const readyByDb = new WeakMap<object, Promise<unknown>>();

function ensureSchema(db: SiteDb, kind: SiteStore["kind"]): Promise<unknown> {
  const create = () => db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  if (kind === "d1")
    return (d1Ready ??= create().catch((e) => {
      d1Ready = null;
      throw e;
    }));
  let ready = readyByDb.get(db);
  if (!ready) {
    ready = create().catch((e) => {
      readyByDb.delete(db);
      throw e;
    });
    readyByDb.set(db, ready);
  }
  return ready;
}

function forgetSchema(db: SiteDb, kind: SiteStore["kind"]): void {
  if (kind === "d1") d1Ready = null;
  else readyByDb.delete(db);
}

/**
 * Runs `work` once the tables exist. If it still fails with "no such table" (the database was
 * emptied or swapped while this process was running), the tables are made again and `work` runs
 * once more. Nothing had been written: the statement that failed is the first to touch the table.
 */
async function withSchema<T>(db: SiteDb, kind: SiteStore["kind"], work: () => Promise<T>): Promise<T> {
  await ensureSchema(db, kind);
  try {
    return await work();
  } catch (e) {
    if (!/no such table/i.test(e instanceof Error ? e.message : String(e))) throw e;
    forgetSchema(db, kind);
    await ensureSchema(db, kind);
    return work();
  }
}

const likeTerm = (s: string) => `%${s.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Everything the list's search box looks through, lower-cased. */
function searchText(s: VisitSnapshot, source: string, geo: Geo): string {
  const lead = s.lead;
  const parts = [s.topLabel, s.top, s.subLabel, s.sub, lead?.name, lead?.phone, lead?.phone.replace(/\D/g, ""), lead?.email, lead?.organisation, source, geo.city, geo.region, geo.country, ...s.asked];
  return parts
    .filter((p): p is string => !!p)
    .join(" ")
    .toLowerCase()
    .slice(0, 3000);
}

const KNOWN_TOPS_SQL = SITE_TOPS.map((t) => `'${t}'`).join(", ");

/** The statements themselves. Callers go through siteStore(), which sees to the tables. */
function statements(db: SiteDb, kind: SiteStore["kind"]): SiteStore {
  const rows = async <T>(stmt: SiteStatement): Promise<T[]> => ((await stmt.all<T>()).results ?? []) as T[];

  return {
    kind,

    async ingest(snapshot, ctx) {
      type Stored = { updates: number; updates_day: string; updates_today: number; country: string | null; region: string | null; city: string | null; data: string };
      const read = async () =>
        (await rows<Stored>(db.prepare("SELECT updates, updates_day, updates_today, country, region, city, data FROM site_visitors WHERE id = ?").bind(snapshot.id)))[0];
      // The per-visitor limit is for one day: someone who keeps coming back is never cut off for good.
      const atLimit = (e: Stored | undefined) => !!e && e.updates_day === ctx.day && int(e.updates_today) >= ctx.limits.updatesPerVisitor;

      let existing = await read();
      if (atLimit(existing)) return "limited";
      const isNew = !existing;

      // Yesterday's counters go, then this network's counter moves up, unless it is already full.
      const steps: SiteStatement[] = [db.prepare("DELETE FROM site_rate WHERE day < ?").bind(ctx.day)];
      if (ctx.net)
        steps.push(
          db
            .prepare(
              `INSERT INTO site_rate (key, day, updates, fresh) VALUES (?, ?, 1, ?)
               ON CONFLICT(key) DO UPDATE SET updates = site_rate.updates + 1, fresh = site_rate.fresh + excluded.fresh
               WHERE site_rate.updates < ? AND (excluded.fresh = 0 OR site_rate.fresh < ?)
               RETURNING updates`
            )
            .bind(ctx.net, ctx.day, isNew ? 1 : 0, ctx.limits.updatesPerNetworkPerDay, ctx.limits.newPerNetworkPerDay)
        );
      const counted = await db.batch(steps);
      if (ctx.net && !(counted[1]?.results ?? []).length) return "limited";

      if (isNew) {
        const all = await rows(
          db
            .prepare(
              `INSERT INTO site_rate (key, day, updates, fresh) VALUES (?, ?, 0, 1)
               ON CONFLICT(key) DO UPDATE SET fresh = site_rate.fresh + 1 WHERE site_rate.fresh < ?
               RETURNING fresh`
            )
            .bind(`all:${ctx.day}`, ctx.day, ctx.limits.newPerDay)
        );
        if (!all.length) return "limited";
      }

      // Two snapshots of one visitor can arrive together (one still on its way when the tab is
      // hidden and the last one is sent). So each write names the version of the entry it was
      // merged with (its count of updates). If another snapshot got in first, nothing is written:
      // read again and merge with what is there now, so neither one's progress or details are lost.
      for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt > 0) {
          existing = await read();
          if (atLimit(existing)) return "limited";
        }
        let previous: VisitSnapshot | null = null;
        if (existing) {
          try {
            previous = JSON.parse(existing.data) as VisitSnapshot;
          } catch {
            previous = null;
          }
        }
        const s = mergeSnapshot(previous, snapshot);
        const geo: Geo = {
          country: ctx.geo.country ?? text(existing?.country),
          region: ctx.geo.region ?? text(existing?.region),
          city: ctx.geo.city ?? text(existing?.city),
        };
        const source = sourceOf(s);
        const lead = isLead(s.lead) ? s.lead : null;
        const saved = await rows(
          db
            .prepare(
              `INSERT INTO site_visitors (id, first_at, first_day, last_at, updates, updates_day, updates_today, top, top_label, sub, sub_label,
                 max_stop, stops, questions, asked, finished, has_lead, lead_name, lead_phone, lead_email, lead_org, country, region, city, device,
                 source, search, data)
               VALUES (?, ?, ?, ?, 1, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 last_at = excluded.last_at, updates = site_visitors.updates + 1,
                 updates_today = CASE WHEN site_visitors.updates_day = excluded.updates_day THEN site_visitors.updates_today + 1 ELSE 1 END,
                 updates_day = excluded.updates_day,
                 top = excluded.top, top_label = excluded.top_label, sub = excluded.sub, sub_label = excluded.sub_label,
                 max_stop = excluded.max_stop, stops = excluded.stops, questions = excluded.questions, asked = excluded.asked,
                 finished = excluded.finished, has_lead = excluded.has_lead,
                 lead_name = excluded.lead_name, lead_phone = excluded.lead_phone, lead_email = excluded.lead_email, lead_org = excluded.lead_org,
                 country = excluded.country, region = excluded.region, city = excluded.city,
                 device = excluded.device, source = excluded.source, search = excluded.search, data = excluded.data
               WHERE site_visitors.updates = ? AND (site_visitors.updates_day <> excluded.updates_day OR site_visitors.updates_today < ?)
               RETURNING updates`
            )
            .bind(
              s.id,
              ctx.nowIso,
              ctx.day,
              ctx.nowIso,
              ctx.day,
              s.top,
              s.topLabel,
              s.sub,
              s.subLabel,
              s.maxStop,
              s.stopsSeen.length,
              s.questions.length,
              s.asked.length,
              s.finished ? 1 : 0,
              lead ? 1 : 0,
              s.lead?.name || null,
              s.lead?.phone || null,
              s.lead?.email || null,
              s.lead?.organisation || null,
              geo.country,
              geo.region,
              geo.city,
              s.device,
              source,
              searchText(s, source, geo),
              JSON.stringify(s),
              // The version this was merged with: 0 for "there was no entry".
              existing ? int(existing.updates) : 0,
              ctx.limits.updatesPerVisitor
            )
        );
        if (saved.length) return "stored";
      }
      return "limited";
    },

    async summary(fromIso, tzMinutes) {
      const shift = `${tzMinutes < 0 ? "-" : "+"}${Math.abs(Math.trunc(tzMinutes))} minutes`;
      const q = (sql: string, ...binds: Bind[]) => db.prepare(sql).bind(...binds);
      const [totals, segments, byDay, furthest, questions, typed, sources, devices, countries, cities] = await db.batch([
        q(
          `SELECT count(*) AS landed, coalesce(sum(top IS NOT NULL), 0) AS picked, coalesce(sum(max_stop >= 0), 0) AS walked,
                  coalesce(sum(finished), 0) AS finished, coalesce(sum(questions + asked > 0), 0) AS asked, coalesce(sum(has_lead), 0) AS leads
             FROM site_visitors WHERE last_at >= ?`,
          fromIso
        ),
        q(
          `SELECT top, sub, max(top_label) AS top_label, max(sub_label) AS sub_label, count(*) AS visitors,
                  coalesce(sum(max_stop >= 0), 0) AS walked, coalesce(sum(finished), 0) AS finished,
                  coalesce(sum(questions + asked > 0), 0) AS asked, coalesce(sum(has_lead), 0) AS leads
             FROM site_visitors WHERE last_at >= ? AND top IS NOT NULL
            GROUP BY top, sub ORDER BY visitors DESC, top, sub LIMIT 200`,
          fromIso
        ),
        q(
          `SELECT date(last_at, ?) AS day, count(*) AS landed, coalesce(sum(top IS NOT NULL), 0) AS picked, coalesce(sum(has_lead), 0) AS leads
             FROM site_visitors WHERE last_at >= ? GROUP BY date(last_at, ?) ORDER BY day`,
          shift,
          fromIso,
          shift
        ),
        q("SELECT max_stop AS stop, count(*) AS n FROM site_visitors WHERE last_at >= ? AND max_stop >= 0 GROUP BY max_stop", fromIso),
        q(
          `SELECT j.value AS q, v.top AS top, count(*) AS n
             FROM site_visitors v, json_each(v.data, '$.questions') j
            WHERE v.last_at >= ? AND v.questions > 0
            GROUP BY j.value, v.top ORDER BY n DESC, q LIMIT 300`,
          fromIso
        ),
        q(
          `SELECT j.value AS q, v.last_at AS at, v.id AS id, v.top AS top, v.top_label AS top_label, v.sub AS sub, v.sub_label AS sub_label
             FROM site_visitors v, json_each(v.data, '$.asked') j
            WHERE v.last_at >= ? AND v.asked > 0
            ORDER BY v.last_at DESC, v.id, j.key DESC LIMIT 100`,
          fromIso
        ),
        q(
          `SELECT coalesce(source, 'direct') AS source, count(*) AS visitors, coalesce(sum(has_lead), 0) AS leads
             FROM site_visitors WHERE last_at >= ? GROUP BY coalesce(source, 'direct') ORDER BY visitors DESC, source LIMIT 25`,
          fromIso
        ),
        q(
          `SELECT coalesce(device, 'unknown') AS device, count(*) AS visitors
             FROM site_visitors WHERE last_at >= ? GROUP BY coalesce(device, 'unknown') ORDER BY visitors DESC, device`,
          fromIso
        ),
        q(
          `SELECT coalesce(country, 'unknown') AS country, count(*) AS visitors, coalesce(sum(has_lead), 0) AS leads
             FROM site_visitors WHERE last_at >= ? GROUP BY coalesce(country, 'unknown') ORDER BY visitors DESC, country LIMIT 25`,
          fromIso
        ),
        q(
          `SELECT city, max(country) AS country, count(*) AS visitors
             FROM site_visitors WHERE last_at >= ? AND city IS NOT NULL GROUP BY city ORDER BY visitors DESC, city LIMIT 15`,
          fromIso
        ),
      ]);
      const list = <T>(r: { results?: unknown[] } | undefined) => (r?.results ?? []) as T[];
      const t = list<Record<string, unknown>>(totals)[0] ?? {};
      // "Reached stop i" = got at least that far, so each stop counts everyone whose furthest stop is i or later.
      const byFurthest = new Map(list<{ stop: number; n: number }>(furthest).map((r) => [int(r.stop), int(r.n)]));
      let running = 0;
      const reached: number[] = [];
      for (let i = SITE_STOPS.length - 1; i >= 0; i--) {
        running += byFurthest.get(i) ?? 0;
        reached[i] = running;
      }
      return {
        totals: { landed: int(t.landed), picked: int(t.picked), walked: int(t.walked), finished: int(t.finished), asked: int(t.asked), leads: int(t.leads) },
        segments: list<Record<string, unknown>>(segments).map((r) => ({
          top: String(r.top),
          topLabel: text(r.top_label),
          sub: text(r.sub),
          subLabel: text(r.sub_label),
          visitors: int(r.visitors),
          walked: int(r.walked),
          finished: int(r.finished),
          asked: int(r.asked),
          leads: int(r.leads),
        })),
        byDay: list<Record<string, unknown>>(byDay).map((r) => ({ day: String(r.day), landed: int(r.landed), picked: int(r.picked), leads: int(r.leads) })),
        stops: SITE_STOPS.map((id, i) => ({ id, reached: reached[i] ?? 0 })),
        questions: list<Record<string, unknown>>(questions).map((r) => ({ q: String(r.q), top: text(r.top), n: int(r.n) })),
        typed: list<Record<string, unknown>>(typed).map((r) => ({ q: String(r.q), at: String(r.at), id: String(r.id), top: text(r.top), topLabel: text(r.top_label), sub: text(r.sub), subLabel: text(r.sub_label) })),
        sources: list<Record<string, unknown>>(sources).map((r) => ({ source: String(r.source), visitors: int(r.visitors), leads: int(r.leads) })),
        devices: list<Record<string, unknown>>(devices).map((r) => ({ device: String(r.device), visitors: int(r.visitors) })),
        countries: list<Record<string, unknown>>(countries).map((r) => ({ country: String(r.country), visitors: int(r.visitors), leads: int(r.leads) })),
        cities: list<Record<string, unknown>>(cities).map((r) => ({ city: String(r.city), country: text(r.country), visitors: int(r.visitors) })),
      };
    },

    async list(query) {
      const where = ["last_at >= ?"];
      const binds: Bind[] = [query.fromIso];
      if (query.top === "none") where.push("top IS NULL");
      else if (query.top === "other") where.push(`top IS NOT NULL AND top NOT IN (${KNOWN_TOPS_SQL})`);
      else if (query.top) {
        where.push("top = ?");
        binds.push(query.top);
      }
      if (query.sub) {
        where.push("sub = ?");
        binds.push(query.sub);
      }
      if (query.leadOnly) where.push("has_lead = 1");
      if (query.search) {
        where.push("search LIKE ? ESCAPE '\\'");
        binds.push(likeTerm(query.search));
      }
      const cond = where.join(" AND ");
      const [count, page] = await db.batch([
        db.prepare(`SELECT count(*) AS n FROM site_visitors WHERE ${cond}`).bind(...binds),
        db.prepare(`SELECT ${ROW_COLS} FROM site_visitors WHERE ${cond} ORDER BY last_at DESC, id LIMIT ? OFFSET ?`).bind(...binds, query.size, query.page * query.size),
      ]);
      return {
        total: int(((count?.results ?? []) as { n: number }[])[0]?.n),
        items: ((page?.results ?? []) as DbRow[]).map(toRow),
      };
    },

    async get(id) {
      const r = (await rows<DbRow & { data: string }>(db.prepare(`SELECT ${ROW_COLS}, data FROM site_visitors WHERE id = ?`).bind(id)))[0];
      if (!r) return null;
      let snapshot: VisitSnapshot | null = null;
      try {
        snapshot = cleanSnapshot(JSON.parse(r.data));
      } catch {
        snapshot = null;
      }
      return snapshot ? { ...toRow(r), snapshot } : null;
    },

    async remove(id) {
      return (await rows(db.prepare("DELETE FROM site_visitors WHERE id = ? RETURNING id").bind(id))).length > 0;
    },

    async purgeRates(day) {
      await db.prepare("DELETE FROM site_rate WHERE day < ?").bind(day).run();
    },
  };
}

export function siteStore(db: SiteDb, kind: SiteStore["kind"]): SiteStore {
  const inner = statements(db, kind);
  const run = <T>(work: () => Promise<T>) => withSchema(db, kind, work);
  return {
    kind,
    ingest: (snapshot, ctx) => run(() => inner.ingest(snapshot, ctx)),
    summary: (fromIso, tzMinutes) => run(() => inner.summary(fromIso, tzMinutes)),
    list: (query) => run(() => inner.list(query)),
    get: (id) => run(() => inner.get(id)),
    remove: (id) => run(() => inner.remove(id)),
    purgeRates: (day) => run(() => inner.purgeRates(day)),
  };
}

/** The production store: a D1 database (SITE_DB, or PM_DB when that is the only one bound). */
export const d1SiteStore = (db: SiteDb): SiteStore => siteStore(db, "d1");

// ---------------------------------------------------------------- shared by both handlers

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } });

const NOT_CONFIGURED =
  "The visitor store isn't connected, so homepage visits aren't being kept yet. Bind a D1 database to the portal's Pages project as SITE_DB (or PM_DB) and redeploy (docs/command-center/SITE_VISITORS_SETUP.md).";

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

// ---------------------------------------------------------------- POST /visits (public)

export interface IngestOptions {
  /** SITE_VISITS_SALT: mixes into the network hash so it cannot be matched against a list of addresses. */
  salt?: string | null;
  /** Cloudflare's `request.cf` (country, region, city). */
  cf?: unknown;
  now?: () => Date;
  limits?: Partial<SiteLimits>;
}

const DEFAULT_SALT = "vacademy-site-visits-v1";

/** A hash of network + day + salt that stands in for the address in the limit counters. */
export async function networkKey(ip: string, day: string, salt: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}|${day}|${ip}`));
  return (
    "n:" +
    Array.from(new Uint8Array(digest).slice(0, 16))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
  );
}

function geoFrom(cf: unknown): Geo {
  const c = (cf && typeof cf === "object" ? cf : {}) as Record<string, unknown>;
  const country = cleanText(c.country, 2).toUpperCase();
  return {
    // Cloudflare's "XX" (unknown) and "T1" (Tor) are not countries.
    country: /^[A-Z]{2}$/.test(country) && country !== "XX" ? country : null,
    region: cleanText(c.region, 60) || null,
    city: cleanText(c.city, 60) || null,
  };
}

/** The request body as text, or null when it is larger than `cap` bytes. Stops reading at the cap. */
async function readCapped(request: Request, cap: number): Promise<string | null> {
  const declared = Number(request.headers.get("Content-Length") ?? "");
  if (Number.isFinite(declared) && declared > cap) return null;
  const body = request.body;
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

/**
 * Answers POST /site-api/v1/visits (and its OPTIONS preflight). Public: the homepage posts one
 * snapshot per update with no sign-in, so every field is cleaned and every caller is limited.
 * 204 stored · 400 unreadable · 403 wrong site · 413 too large · 429 too many · 503 no store.
 */
export async function handleSiteIngest(request: Request, store: SiteStore | null, opts: IngestOptions = {}): Promise<Response> {
  const origin = request.headers.get("Origin");
  const allowed = isAllowedOrigin(origin);
  const cors: Record<string, string> = origin && allowed ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : { Vary: "Origin" };
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") {
    if (origin && !allowed) return json(403, { message: "This site cannot post visits." }, { Vary: "Origin" });
    return new Response(null, {
      status: 204,
      headers: { ...cors, Allow: "POST, OPTIONS", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400" },
    });
  }
  if (method !== "POST") return json(405, { message: "Post a visit snapshot here." }, { ...cors, Allow: "POST, OPTIONS" });
  // A browser on another site is refused. No Origin at all (a server, a test) is let through: the
  // header is not a lock, the limits below are.
  if (origin && !allowed) return json(403, { message: "This site cannot post visits." }, { Vary: "Origin" });
  // Crawlers, link previews and test browsers are not visitors: thank them and keep nothing.
  if (isBot(request.headers.get("User-Agent"))) return new Response(null, { status: 204, headers: cors });
  // The public caller is told only that it did not work; how to connect the store is for signed-in readers.
  if (!store) return json(503, { message: "Visits are not being kept right now." }, cors);

  const limits: SiteLimits = { ...SITE_LIMITS, ...(opts.limits ?? {}) };
  const raw = await readCapped(request, limits.bodyBytes).catch(() => "");
  if (raw === null) return json(413, { message: `A visit snapshot is at most ${limits.bodyBytes} bytes.` }, cors);
  const now = opts.now ? opts.now() : new Date();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return json(400, { message: "The body is not JSON." }, cors);
  }
  const snapshot = cleanSnapshot(parsed, now.getTime());
  if (!snapshot) return json(400, { message: "Not a version 1 visit snapshot with a visitor id." }, cors);

  try {
    const day = dayOf(now);
    // The address is used for this one hash and then dropped; it is never stored or logged.
    const ip = (request.headers.get("CF-Connecting-IP") ?? "").trim();
    const net = ip ? await networkKey(ip, day, opts.salt || DEFAULT_SALT) : null;
    const outcome = await store.ingest(snapshot, { net, day, nowIso: now.toISOString(), geo: geoFrom(opts.cf), limits });
    if (outcome === "limited") return json(429, { message: "Too many updates." }, cors);
    return new Response(null, { status: 204, headers: cors });
  } catch (e) {
    console.error("site-visitors: could not store a visit:", e instanceof Error ? e.message : e);
    return json(500, { message: "The visit could not be stored." }, cors);
  }
}

// ---------------------------------------------------------------- everything else (portal users)

const DAY_MS = 86_400_000;
const clampInt = (raw: string | null, fallback: number, min: number, max: number) => {
  const n = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
};
const SLUG_OR_KEYWORD = /^[a-z0-9-]{1,40}$/;

/**
 * Answers /site-api/v1/* except the public ingest. `verify` must confirm the bearer token belongs
 * to a portal user (the caller checks the allowlist and asks the backend to accept the token).
 * `actor` is the portal username, logged when an entry is deleted.
 */
export async function handleSiteRead(
  request: Request,
  store: SiteStore | null,
  verify: (bearer: string, clientId: string | null) => Promise<boolean>,
  actor: string,
  now: () => Date = () => new Date()
): Promise<Response> {
  const auth = request.headers.get("Authorization") ?? "";
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  const signIn = await checkSignIn(verify, bearer, request.headers.get("clientId"));
  if (signIn === "denied") return json(401, { message: "Sign in to the portal to see website visitors." });
  if (signIn === "unavailable") return json(503, { message: SIGN_IN_UNAVAILABLE });

  const url = new URL(request.url);
  const path = url.pathname.slice(SITE_ROUTE_PREFIX.length).replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();
  const at = now();
  const days = clampInt(url.searchParams.get("days"), 30, 1, 365);
  const fromIso = new Date(at.getTime() - days * DAY_MS).toISOString();

  if (path === "/status" && method === "GET") return json(200, { configured: !!store, store: store?.kind ?? null, message: store ? null : NOT_CONFIGURED });

  try {
    if (path === "/summary" && method === "GET") {
      const empty: SiteSummary = {
        configured: false,
        store: null,
        message: NOT_CONFIGURED,
        days,
        from: fromIso,
        to: at.toISOString(),
        totals: { ...EMPTY_TOTALS },
        segments: [],
        byDay: [],
        stops: SITE_STOPS.map((id) => ({ id, reached: 0 })),
        questions: [],
        typed: [],
        sources: [],
        devices: [],
        countries: [],
        cities: [],
      };
      if (!store) return json(200, empty);
      await store.purgeRates(dayOf(at));
      const tz = clampInt(url.searchParams.get("tz"), 0, -720, 840);
      return json(200, { ...empty, configured: true, store: store.kind, message: null, ...(await store.summary(fromIso, tz)) } satisfies SiteSummary);
    }

    if (path === "/visitors" && method === "GET") {
      const page = clampInt(url.searchParams.get("page"), 0, 0, 100_000);
      const size = clampInt(url.searchParams.get("size"), 50, 1, 100);
      if (!store) return json(200, { configured: false, message: NOT_CONFIGURED, items: [], page, size, total: 0 } satisfies VisitorList);
      const top = (url.searchParams.get("top") ?? "").trim().toLowerCase();
      const sub = (url.searchParams.get("sub") ?? "").trim().toLowerCase();
      const found = await store.list({
        fromIso,
        top: SLUG_OR_KEYWORD.test(top) ? top : undefined,
        sub: SLUG_OR_KEYWORD.test(sub) ? sub : undefined,
        leadOnly: ["1", "true", "yes"].includes((url.searchParams.get("lead") ?? "").toLowerCase()),
        search: cleanText(url.searchParams.get("q") ?? "", 80) || undefined,
        page,
        size,
      });
      return json(200, { configured: true, message: null, ...found, page, size } satisfies VisitorList);
    }

    const one = /^\/visitors\/([^/]+)$/.exec(path);
    if (one) {
      let id = one[1];
      try {
        id = decodeURIComponent(one[1]);
      } catch {
        return json(400, { message: "Unreadable visitor id." });
      }
      if (!store) return json(method === "GET" ? 404 : 503, { configured: false, message: NOT_CONFIGURED });
      if (method === "GET") {
        const visitor = await store.get(id);
        return visitor ? json(200, { visitor }) : json(404, { message: "No such visitor. The entry may have been deleted." });
      }
      if (method === "DELETE") {
        const deleted = await store.remove(id);
        if (deleted) console.log(`site-visitors: entry ${id} deleted by ${actor}`);
        return json(200, { deleted });
      }
    }

    return json(404, { message: "Unknown website visitors route." });
  } catch (e) {
    return json(500, { message: e instanceof Error ? e.message : String(e) });
  }
}
