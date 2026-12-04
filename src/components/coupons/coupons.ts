/** A discount code customers enter when they pay (plans, pay-as-you-go pages or the setup charge). */
export interface Coupon {
  id: string;
  code: string;
  description: string | null;
  /** null = every product. */
  product_key: string | null;
  discount_type: DiscountType;
  /** Percent 1-100, or rupees before GST. */
  discount_value: number;
  applies_plans: boolean;
  applies_pages: boolean;
  applies_setup: boolean;
  /** Website plan keys like starter; null = every plan. */
  plan_keys: string[] | null;
  min_order_inr: number | null;
  /** null = no cap. */
  max_redemptions: number | null;
  once_per_account: boolean;
  starts_at: string;
  ends_at: string;
  active: boolean;
  /** Paid uses. */
  redeemed: number;
  discount_given_inr: number;
  created_by: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export type DiscountType = "PERCENT" | "FLAT";

/** What the create and update calls take. */
export type CouponInput = Omit<
  Coupon,
  "id" | "redeemed" | "discount_given_inr" | "created_by" | "created_at" | "updated_at"
>;

export type CouponStatus = "Active" | "Scheduled" | "Expired" | "Stopped";

const CODE = /^[A-Z0-9_-]{3,40}$/;
const IST_OFFSET_MS = 330 * 60 * 1000;
const MAX_RUPEES = 10_000_000;

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** Stopped beats the window: a stopped coupon never applies. */
export function couponStatus(c: Pick<Coupon, "active" | "starts_at" | "ends_at">, now = Date.now()): CouponStatus {
  if (!c.active) return "Stopped";
  if (now < Date.parse(c.starts_at)) return "Scheduled";
  if (now >= Date.parse(c.ends_at)) return "Expired";
  return "Active";
}

export function discountLabel(c: Pick<Coupon, "discount_type" | "discount_value">): string {
  return c.discount_type === "PERCENT" ? `${c.discount_value}%` : `${rupees(c.discount_value)} off`;
}

export function appliesLabel(c: Pick<Coupon, "applies_plans" | "applies_pages" | "applies_setup">): string {
  const parts = [c.applies_plans && "Plans", c.applies_pages && "Pages", c.applies_setup && "Setup"].filter(Boolean);
  return parts.length ? parts.join(", ") : "Nothing";
}

export function usesLabel(c: Pick<Coupon, "redeemed" | "max_redemptions">): string {
  return c.max_redemptions != null ? `${c.redeemed} of ${c.max_redemptions}` : String(c.redeemed);
}

/** A UTC instant as the value of a datetime-local input, in IST. */
export function isoToIstInput(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  return new Date(t + IST_OFFSET_MS).toISOString().slice(0, 16);
}

/** A datetime-local value read as IST, as a UTC ISO instant, or null if it is not a date. */
export function istInputToIso(value: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  const t = Date.UTC(y, mo - 1, d, h, mi) - IST_OFFSET_MS;
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** Readable IST time, like "4 Dec 2026, 3:30 pm". */
export function istLabel(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "—";
  return new Date(t).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Why the coupon cannot be saved, or null. Same rules as the server. */
export function couponProblem(c: CouponInput): string | null {
  if (!CODE.test(c.code.trim().toUpperCase())) return "Code: 3 to 40 letters, numbers, - or _.";
  if (!(c.discount_value > 0)) return "The discount must be more than 0.";
  if (c.discount_type === "PERCENT" && c.discount_value > 100) return "A percent discount can be at most 100.";
  if (c.discount_type === "FLAT" && c.discount_value > MAX_RUPEES) return "The flat discount is too large.";
  if (!c.applies_plans && !c.applies_pages && !c.applies_setup)
    return "Pick at least one of plans, pages or the setup charge.";
  if (c.min_order_inr != null && !(c.min_order_inr >= 0 && c.min_order_inr <= MAX_RUPEES))
    return "The minimum order must be 0 or more.";
  if (c.max_redemptions != null && !(Number.isInteger(c.max_redemptions) && c.max_redemptions >= 1))
    return "The uses cap must be a whole number of at least 1.";
  const start = Date.parse(c.starts_at);
  const end = Date.parse(c.ends_at);
  if (Number.isNaN(start) || Number.isNaN(end)) return "Enter a start and an end time.";
  if (end <= start) return "The end time must be after the start time.";
  return null;
}

/**
 * The server keeps a field sent as null ("not given") on an update, so a cleared field goes out
 * as its empty form instead: "" description or product, no plan keys, 0 minimum, 0 uses (= no cap).
 */
const CLEARED: Partial<Record<keyof CouponInput, unknown>> = {
  description: "",
  product_key: "",
  plan_keys: [],
  min_order_inr: 0,
  max_redemptions: 0,
};

export function toWire(patch: Partial<CouponInput>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...patch };
  for (const [key, empty] of Object.entries(CLEARED)) {
    if (key in out && out[key] == null) out[key] = empty;
  }
  return out;
}
