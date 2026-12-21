// How the Website visitors page words what it shows. Browser-side only (uses Intl and the viewer's locale).
import { SITE_STOPS, topName, type VisitorRow } from "./site-visitors.ts";

export const num = (v: number) => v.toLocaleString("en-IN");

/** "18 Dec, 2:35 pm" in the viewer's own time zone. */
export function whenText(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

/** "16 Dec" for a YYYY-MM-DD day. */
export const dayText = (day: string) => new Date(`${day.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** "1 min 24 s" */
export function durationText(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 1) return "—";
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

let regionNames: Intl.DisplayNames | null | undefined;
/** "India" for "IN"; the code itself when the browser cannot name it. */
export function countryName(code: string | null | undefined): string {
  if (!code || code === "unknown") return "Unknown";
  if (regionNames === undefined) {
    try {
      regionNames = new Intl.DisplayNames(["en"], { type: "region" });
    } catch {
      regionNames = null;
    }
  }
  try {
    return regionNames?.of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

const DEVICE_NAME: Record<string, string> = { phone: "Phone", tablet: "Tablet", desktop: "Computer" };
export const deviceName = (device: string | null | undefined) => DEVICE_NAME[device ?? ""] ?? "Unknown";

type Who = Pick<VisitorRow, "top" | "topLabel" | "sub" | "subLabel">;

/** The first answer: "Education institute", "Other: Museum", or "Did not pick". */
export function whoTop(v: Who): string {
  if (!v.top) return "Did not pick";
  return topName(v.top) === "Other" ? `Other: ${v.topLabel || v.top}` : topName(v.top);
}

/** The second answer ("School"), or "" when they gave none. */
export const whoSub = (v: Who): string => (v.top ? v.subLabel || v.sub || "" : "");

/** "Education institute → School", "Other: Museum", or "Did not pick". */
export const whoText = (v: Who): string => (whoSub(v) ? `${whoTop(v)} → ${whoSub(v)}` : whoTop(v));

/**
 * How many of the eight stops they read. The homepage counts a stop once the visitor has stayed on
 * it for a moment. Falls back to the furthest stop when the page sent no list; 0 when they never started.
 */
export const stopsRead = (v: Pick<VisitorRow, "stops" | "maxStop">) => Math.min(SITE_STOPS.length, v.stops > 0 ? v.stops : v.maxStop >= 0 ? v.maxStop + 1 : 0);

/** "3 of 8" stops read, or "—". */
export const stopsText = (v: Pick<VisitorRow, "stops" | "maxStop">) => (stopsRead(v) > 0 ? `${stopsRead(v)} of ${SITE_STOPS.length}` : "—");

/** "Pune, India" */
export function placeText(v: Pick<VisitorRow, "city" | "region" | "country">): string {
  const parts = [v.city, v.city ? null : v.region, v.country ? countryName(v.country) : null].filter(Boolean);
  return parts.length ? parts.join(", ") : "—";
}
