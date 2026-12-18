// Website visitors: what the vacademy.io homepage reports about one browser's visit.
// Shared by the browser (the Website visitors page) and the server (server/site-visitors.ts),
// so it imports nothing. The wire format is fixed by docs/command-center/SITE_VISITORS_SETUP.md.

/** The eight stops of the homepage walk, in order. */
export const SITE_STOPS = ["marketing", "sales", "academics", "exams", "finance", "hr", "engagement", "owner"] as const;
export type SiteStop = (typeof SITE_STOPS)[number];
export const SITE_STOP_LABEL: Record<SiteStop, string> = {
  marketing: "Marketing",
  sales: "Sales",
  academics: "Academics",
  exams: "Exams",
  finance: "Finance",
  hr: "HR",
  engagement: "Engagement",
  owner: "You",
};

/** The first question on the homepage: what the visitor runs. */
export const SITE_TOPS = ["education", "publishing", "arts", "fitness", "corporate"] as const;
export type SiteTop = (typeof SITE_TOPS)[number];
export const SITE_TOP_LABEL: Record<SiteTop, string> = {
  education: "Education institute",
  publishing: "Publishing house",
  arts: "Performing arts academy",
  fitness: "Fitness academy",
  corporate: "Corporate training",
};
export const isKnownTop = (top: string | null | undefined): top is SiteTop => !!top && (SITE_TOPS as readonly string[]).includes(top);
/** The name shown for a segment: ours for the five we know, "Other" for anything else. */
export const topName = (top: string | null | undefined): string => (isKnownTop(top) ? SITE_TOP_LABEL[top] : top ? "Other" : "Did not pick");

export const SITE_DEVICES = ["phone", "tablet", "desktop"] as const;
export type SiteDevice = (typeof SITE_DEVICES)[number];

export const SITE_LIMITS = {
  /** Largest request body, in bytes. */
  bodyBytes: 8 * 1024,
  /** Updates accepted for one visitor id in a day. */
  updatesPerVisitor: 80,
  /** Updates accepted from one network in a day. */
  updatesPerNetworkPerDay: 400,
  /** New visitor ids accepted from one network in a day. */
  newPerNetworkPerDay: 60,
  /** New visitors accepted in a day, from everyone. */
  newPerDay: 20_000,
} as const;
export type SiteLimits = { [K in keyof typeof SITE_LIMITS]: number };

export interface VisitLead {
  name: string;
  phone: string;
  email: string;
  organisation: string;
  /** Which form on the page they used. */
  where: string;
}

/** One visit, after cleaning. Every field is always present; "not given" is null, "" or an empty list. */
export interface VisitSnapshot {
  v: 1;
  id: string;
  page: string;
  top: string | null;
  topLabel: string | null;
  sub: string | null;
  subLabel: string | null;
  /** Index of the furthest stop reached (0–7), or -1. */
  maxStop: number;
  stopsSeen: SiteStop[];
  finished: boolean;
  /** Questions tapped. */
  questions: string[];
  /** Questions typed in the visitor's own words. */
  asked: string[];
  lead: VisitLead | null;
  ref: string | null;
  utm: Record<string, string>;
  device: SiteDevice | null;
  lang: string | null;
  tz: string | null;
  startedAt: number | null;
  /** Time on the page so far, in milliseconds. */
  ms: number;
}

// ---------------------------------------------------------------- cleaning

const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const SLUG_RE = /^[a-z0-9-]{1,40}$/;
const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid"] as const;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const MAX_MS = 86_400_000;
const EARLIEST_START = Date.UTC(2020, 0, 1);

/** Plain text: control characters removed, white space collapsed, at most `max` characters. "" when not text. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== "string" && typeof v !== "number") return "";
  // eslint-disable-next-line no-control-regex
  const s = String(v).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return s.length > max ? Array.from(s).slice(0, max).join("").trim() : s;
}

function slug(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  return SLUG_RE.test(s) ? s : null;
}

function textList(v: unknown, maxItems: number, maxChars: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    const s = cleanText(item, maxChars);
    if (s && !out.includes(s)) out.push(s);
    if (out.length === maxItems) break;
  }
  return out;
}

function cleanLead(v: unknown): VisitLead | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const raw = v as Record<string, unknown>;
  const rawPhone = cleanText(raw.phone, 40);
  const digits = rawPhone.replace(/\D/g, "");
  const phone = digits.length >= 7 ? ((rawPhone.startsWith("+") ? "+" : "") + digits).slice(0, 20) : "";
  const rawEmail = cleanText(raw.email, 190).toLowerCase();
  const lead: VisitLead = {
    name: cleanText(raw.name, 120),
    phone,
    email: EMAIL_RE.test(rawEmail) ? rawEmail : "",
    organisation: cleanText(raw.organisation ?? raw.organization, 200),
    where: cleanText(raw.where, 80),
  };
  return lead.name || lead.phone || lead.email || lead.organisation ? lead : null;
}

/** A visitor counts as a lead once we have a name and a way to reach them. */
export function isLead(lead: VisitLead | null | undefined): boolean {
  return !!lead && !!lead.name && (!!lead.phone || !!lead.email);
}

function cleanUrl(v: unknown, max: number): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  try {
    const u = new URL(v.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    // The address without its query or fragment: search terms and tokens are not ours to keep.
    return `${u.origin}${u.pathname}`.slice(0, max);
  } catch {
    return null;
  }
}

function cleanPage(v: unknown): string {
  if (typeof v !== "string") return "/";
  const s = cleanText(v.split(/[?#]/)[0], 120);
  return s.startsWith("/") ? s : "/";
}

/**
 * The body the homepage posted, cleaned field by field. Null when it is not a version 1 snapshot
 * with a usable visitor id; anything the contract does not name is dropped.
 */
export function cleanSnapshot(raw: unknown, now: number = Date.now()): VisitSnapshot | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1) return null;
  if (typeof r.id !== "string" || !ID_RE.test(r.id)) return null;

  const top = slug(r.top);
  const sub = top ? slug(r.sub) : null;
  const stopsSeen: SiteStop[] = [];
  if (Array.isArray(r.stopsSeen))
    for (const s of r.stopsSeen) {
      if (typeof s === "string" && (SITE_STOPS as readonly string[]).includes(s) && !stopsSeen.includes(s as SiteStop)) stopsSeen.push(s as SiteStop);
    }
  let maxStop = typeof r.maxStop === "number" && Number.isInteger(r.maxStop) ? Math.max(-1, Math.min(SITE_STOPS.length - 1, r.maxStop)) : -1;
  for (const s of stopsSeen) maxStop = Math.max(maxStop, SITE_STOPS.indexOf(s));

  const utm: Record<string, string> = {};
  if (r.utm && typeof r.utm === "object" && !Array.isArray(r.utm))
    for (const k of UTM_KEYS) {
      const value = cleanText((r.utm as Record<string, unknown>)[k], 120);
      if (value) utm[k] = value;
    }

  const lang = cleanText(r.lang, 16);
  const tz = cleanText(r.tz, 64);
  const startedAt = typeof r.startedAt === "number" && Number.isFinite(r.startedAt) && r.startedAt >= EARLIEST_START && r.startedAt <= now + MAX_MS ? Math.round(r.startedAt) : null;

  return {
    v: 1,
    id: r.id,
    page: cleanPage(r.page),
    top,
    topLabel: top ? cleanText(r.topLabel, 60) || null : null,
    sub,
    subLabel: sub ? cleanText(r.subLabel, 60) || null : null,
    maxStop,
    stopsSeen,
    finished: r.finished === true,
    questions: textList(r.questions, 20, 160),
    asked: textList(r.asked, 10, 200),
    lead: cleanLead(r.lead),
    ref: cleanUrl(r.ref, 200),
    utm,
    device: (SITE_DEVICES as readonly string[]).includes(r.device as string) ? (r.device as SiteDevice) : null,
    lang: /^[A-Za-z0-9-]+$/.test(lang) ? lang : null,
    tz: /^[A-Za-z0-9_+/-]+$/.test(tz) ? tz : null,
    startedAt,
    ms: typeof r.ms === "number" && Number.isFinite(r.ms) ? Math.max(0, Math.min(MAX_MS, Math.round(r.ms))) : 0,
  };
}

const union = <T>(a: T[], b: T[], max: number): T[] => [...a, ...b.filter((x) => !a.includes(x))].slice(0, max);

/**
 * A new snapshot on top of the one already stored for the same visitor id.
 *
 * - Details left are never erased: the browser forgets them after the page view they were given
 *   in, so later snapshots arrive without a lead. Only a new valid lead replaces a stored one.
 * - Progress never goes backwards: the furthest stop keeps the larger value, stops and questions
 *   are unions (in the order first seen), and a finished walk stays finished.
 * - Who they are follows the latest snapshot that says so (a visitor may change their mind); a
 *   snapshot that says nothing keeps what is stored.
 */
export function mergeSnapshot(prev: VisitSnapshot | null, next: VisitSnapshot): VisitSnapshot {
  if (!prev) return next;
  const keepSegment = !next.top && !!prev.top;
  const sameTop = !!next.top && next.top === prev.top;
  const keepSub = keepSegment || (sameTop && !next.sub && !!prev.sub);
  const lead = isLead(next.lead) ? next.lead : isLead(prev.lead) ? prev.lead : (next.lead ?? prev.lead ?? null);
  return {
    ...next,
    top: keepSegment ? prev.top : next.top,
    topLabel: keepSegment ? prev.topLabel : (next.topLabel ?? (sameTop ? prev.topLabel : null)),
    sub: keepSub ? prev.sub : next.sub,
    subLabel: keepSub ? prev.subLabel : (next.subLabel ?? (sameTop && next.sub === prev.sub ? prev.subLabel : null)),
    maxStop: Math.max(prev.maxStop ?? -1, next.maxStop),
    stopsSeen: SITE_STOPS.filter((s) => (prev.stopsSeen ?? []).includes(s) || next.stopsSeen.includes(s)),
    finished: !!prev.finished || next.finished,
    questions: union(prev.questions ?? [], next.questions, 20),
    asked: union(prev.asked ?? [], next.asked, 10),
    lead,
    ref: next.ref ?? prev.ref ?? null,
    utm: Object.keys(next.utm).length ? next.utm : (prev.utm ?? {}),
    device: next.device ?? prev.device ?? null,
    lang: next.lang ?? prev.lang ?? null,
    tz: next.tz ?? prev.tz ?? null,
    startedAt: prev.startedAt && next.startedAt ? Math.min(prev.startedAt, next.startedAt) : (next.startedAt ?? prev.startedAt ?? null),
    ms: Math.max(prev.ms ?? 0, next.ms),
  };
}

// ---------------------------------------------------------------- where a visit came from

const OWN_HOSTS = ["vacademy.io", "preview.landing-page-1m9.pages.dev", "localhost", "127.0.0.1"];

/** One word for where the visit came from: the campaign's source, else the referring site, else "direct". */
export function sourceOf(s: Pick<VisitSnapshot, "utm" | "ref">): string {
  const tagged = (s.utm.utm_source ?? "").toLowerCase().slice(0, 60);
  if (tagged) return tagged;
  if (s.utm.gclid) return "google ads";
  if (s.utm.fbclid) return "meta ads";
  if (s.ref) {
    try {
      const host = new URL(s.ref).hostname.toLowerCase().replace(/^www\./, "");
      if (host) return OWN_HOSTS.includes(host) ? "internal" : host.slice(0, 60);
    } catch {
      // not a URL: fall through
    }
  }
  return "direct";
}

/** `sourceOf` in words for the page. */
export function sourceName(source: string | null | undefined): string {
  if (!source || source === "direct") return "Direct (typed the address or a bookmark)";
  if (source === "internal") return "Another page on our site";
  return source;
}

/** The same in a word or two, for a table row. */
export function sourceShort(source: string | null | undefined): string {
  if (!source || source === "direct") return "Direct";
  if (source === "internal") return "Our own site";
  return source;
}

// ---------------------------------------------------------------- who may post

const ALLOWED_ORIGINS = ["https://vacademy.io", "https://www.vacademy.io", "https://preview.landing-page-1m9.pages.dev"];

/** True for the sites that may post visits: vacademy.io, its preview, and a developer's localhost. */
export function isAllowedOrigin(origin: string | null | undefined): boolean {
  if (!origin) return false;
  const o = origin.trim().toLowerCase().replace(/\/+$/, "");
  return ALLOWED_ORIGINS.includes(o) || /^http:\/\/localhost(:\d{1,5})?$/.test(o);
}

const BOT_RE = /bot\b|bot\/|crawl|spider|slurp|headless|lighthouse|pagespeed|pingdom|uptime|monitor|preview|facebookexternalhit|whatsapp|curl\/|wget\/|python-|okhttp|axios\/|node-fetch|go-http-client|java\/|scrapy|phantomjs|selenium|playwright|puppeteer/i;

/** True for crawlers, link previewers, uptime checks, scripts and browsers driven by a test tool. */
export function isBot(userAgent: string | null | undefined): boolean {
  const ua = (userAgent ?? "").trim();
  return !ua || BOT_RE.test(ua);
}

// ---------------------------------------------------------------- what the page reads

/** One visitor in the list. */
export interface VisitorRow {
  id: string;
  firstAt: string;
  lastAt: string;
  updates: number;
  top: string | null;
  topLabel: string | null;
  sub: string | null;
  subLabel: string | null;
  maxStop: number;
  stops: number;
  questions: number;
  asked: number;
  finished: boolean;
  hasLead: boolean;
  leadName: string | null;
  leadPhone: string | null;
  leadEmail: string | null;
  leadOrganisation: string | null;
  source: string;
  country: string | null;
  region: string | null;
  city: string | null;
  device: string | null;
}

export interface VisitorDetail extends VisitorRow {
  snapshot: VisitSnapshot;
}

export interface VisitorList {
  configured: boolean;
  message?: string | null;
  items: VisitorRow[];
  page: number;
  size: number;
  total: number;
}

export interface SiteTotals {
  /** Opened the homepage. */
  landed: number;
  /** Said what they run. */
  picked: number;
  /** Reached at least one stop of the walk. */
  walked: number;
  /** Reached the end of the walk. */
  finished: number;
  /** Tapped or typed at least one question. */
  asked: number;
  /** Left a name and a phone number or email. */
  leads: number;
}

export interface SegmentRow {
  top: string;
  topLabel: string | null;
  sub: string | null;
  subLabel: string | null;
  visitors: number;
  walked: number;
  finished: number;
  asked: number;
  leads: number;
}

export interface SiteSummary {
  configured: boolean;
  store?: string | null;
  message?: string | null;
  days: number;
  from: string;
  to: string;
  totals: SiteTotals;
  segments: SegmentRow[];
  byDay: { day: string; landed: number; picked: number; leads: number }[];
  /** One entry per stop, in order: how many visitors got at least that far. */
  stops: { id: SiteStop; reached: number }[];
  /** Questions tapped, counted per question and segment. */
  questions: { q: string; top: string | null; n: number }[];
  /** Questions typed, newest first. */
  typed: { q: string; at: string; id: string; top: string | null; topLabel: string | null; sub: string | null; subLabel: string | null }[];
  sources: { source: string; visitors: number; leads: number }[];
  devices: { device: string; visitors: number }[];
  countries: { country: string; visitors: number; leads: number }[];
  cities: { city: string; country: string | null; visitors: number }[];
}

export const EMPTY_TOTALS: SiteTotals = { landed: 0, picked: 0, walked: 0, finished: 0, asked: 0, leads: 0 };

/** "38%" of `whole`, or "—" when there is nothing to compare with. Never above 100%. */
export function share(part: number, whole: number): string {
  if (!(whole > 0)) return "—";
  const p = Math.min(100, (part / whole) * 100);
  return `${p >= 10 || p === 0 ? Math.round(p) : p.toFixed(1)}%`;
}

export interface SegmentGroup {
  key: string;
  name: string;
  visitors: number;
  walked: number;
  finished: number;
  asked: number;
  leads: number;
  subs: { key: string; name: string; visitors: number; walked: number; finished: number; asked: number; leads: number }[];
}

/** Segment rows grouped under their first-level choice, biggest first. Unknown choices fall under "Other". */
export function groupSegments(rows: SegmentRow[]): SegmentGroup[] {
  const groups = new Map<string, SegmentGroup>();
  for (const r of rows) {
    const key = isKnownTop(r.top) ? r.top : "other";
    const g = groups.get(key) ?? { key, name: topName(r.top), visitors: 0, walked: 0, finished: 0, asked: 0, leads: 0, subs: [] };
    g.visitors += r.visitors;
    g.walked += r.walked;
    g.finished += r.finished;
    g.asked += r.asked;
    g.leads += r.leads;
    const subKey = isKnownTop(r.top) ? (r.sub ?? "") : `${r.top}/${r.sub ?? ""}`;
    const subName = isKnownTop(r.top) ? r.subLabel || r.sub || "Not chosen yet" : [r.topLabel || r.top, r.subLabel || r.sub].filter(Boolean).join(" → ");
    const existing = g.subs.find((s) => s.key === subKey);
    if (existing) {
      existing.visitors += r.visitors;
      existing.walked += r.walked;
      existing.finished += r.finished;
      existing.asked += r.asked;
      existing.leads += r.leads;
    } else g.subs.push({ key: subKey, name: subName, visitors: r.visitors, walked: r.walked, finished: r.finished, asked: r.asked, leads: r.leads });
    groups.set(key, g);
  }
  const out = [...groups.values()].sort((a, b) => b.visitors - a.visitors || a.name.localeCompare(b.name));
  for (const g of out) g.subs.sort((a, b) => b.visitors - a.visitors || a.name.localeCompare(b.name));
  return out;
}

/** Tapped questions for one segment ("" = everyone, "none" = did not pick, "other" = an unlisted choice), most tapped first. */
export function topQuestions(rows: SiteSummary["questions"], top: string, limit = 12): { q: string; n: number }[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const key = isKnownTop(r.top) ? r.top : r.top ? "other" : "none";
    if (top && key !== top) continue;
    counts.set(r.q, (counts.get(r.q) ?? 0) + r.n);
  }
  return [...counts.entries()]
    .map(([q, n]) => ({ q, n }))
    .sort((a, b) => b.n - a.n || a.q.localeCompare(b.q))
    .slice(0, limit);
}
