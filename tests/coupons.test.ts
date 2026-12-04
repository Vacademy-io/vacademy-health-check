// Run: npm test  (node --test with native TypeScript stripping; no extra deps)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  toWire,
  couponProblem,
  couponStatus,
  discountLabel,
  istInputToIso,
  isoToIstInput,
  usesLabel,
  type CouponInput,
} from "../src/components/coupons/coupons.ts";

const good: CouponInput = {
  code: "LAUNCH20",
  description: null,
  product_key: "evalezy",
  discount_type: "PERCENT",
  discount_value: 20,
  applies_plans: true,
  applies_pages: false,
  applies_setup: false,
  plan_keys: null,
  min_order_inr: null,
  max_redemptions: null,
  once_per_account: true,
  starts_at: "2026-12-01T00:00:00.000Z",
  ends_at: "2026-12-31T00:00:00.000Z",
  active: true,
};

test("IST inputs convert to UTC instants and back", () => {
  assert.equal(istInputToIso("2026-12-04T05:30"), "2026-12-04T00:00:00.000Z");
  assert.equal(istInputToIso("2026-12-01T00:00"), "2026-11-30T18:30:00.000Z");
  assert.equal(isoToIstInput("2026-11-30T18:30:00Z"), "2026-12-01T00:00");
  assert.equal(istInputToIso(""), null);
});

test("status comes from active and the window", () => {
  const now = Date.parse("2026-12-10T00:00:00Z");
  assert.equal(couponStatus(good, now), "Active");
  assert.equal(couponStatus({ ...good, active: false }, now), "Stopped");
  assert.equal(couponStatus(good, Date.parse("2026-11-01T00:00:00Z")), "Scheduled");
  assert.equal(couponStatus(good, Date.parse("2027-01-01T00:00:00Z")), "Expired");
});

test("labels", () => {
  assert.equal(discountLabel(good), "20%");
  assert.equal(discountLabel({ discount_type: "FLAT", discount_value: 5000 }), "₹5,000 off");
  assert.equal(usesLabel({ redeemed: 3, max_redemptions: 50 }), "3 of 50");
  assert.equal(usesLabel({ redeemed: 3, max_redemptions: null }), "3");
});

test("bad coupons say why", () => {
  assert.equal(couponProblem(good), null);
  assert.match(couponProblem({ ...good, code: "A!" }) ?? "", /Code/);
  assert.match(couponProblem({ ...good, discount_value: 120 }) ?? "", /100/);
  assert.match(couponProblem({ ...good, discount_value: 0 }) ?? "", /more than 0/);
  assert.match(couponProblem({ ...good, discount_value: Number.NaN }) ?? "", /more than 0/);
  assert.match(couponProblem({ ...good, applies_plans: false }) ?? "", /at least one/);
  assert.match(couponProblem({ ...good, ends_at: good.starts_at }) ?? "", /end time/);
  assert.match(couponProblem({ ...good, max_redemptions: 0 }) ?? "", /cap/);
  assert.equal(couponProblem({ ...good, discount_type: "FLAT", discount_value: 5000 }), null);
});

test("toWire sends cleared fields in their empty form and leaves unsent fields out", () => {
  assert.deepEqual(
    toWire({ description: null, product_key: null, plan_keys: null, min_order_inr: null, max_redemptions: null }),
    { description: "", product_key: "", plan_keys: [], min_order_inr: 0, max_redemptions: 0 },
  );
  assert.deepEqual(toWire({ active: false }), { active: false });
  assert.deepEqual(toWire({ max_redemptions: 25, description: "Diwali" }), { max_redemptions: 25, description: "Diwali" });
});
