// Run: npm test
// The PM View's side routes must never sign the user out on a 401 (src/lib/axios.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

test("401 from the analytics proxy, PM store or GA route does not sign out", () => {
  const src = readFileSync(path.resolve(import.meta.dirname, "../src/lib/axios.ts"), "utf8");
  const m = /const sideRoute = (\/.*\/)\.test\(/.exec(src);
  assert.ok(m, "axios.ts must define sideRoute");
  const re = eval(m[1]) as RegExp;
  for (const url of ["/analytics-api/query", "/pm-api/v1/records", "/ga-api/v1/report", "analytics-api/query"]) assert.ok(re.test(url), url);
  for (const url of ["/admin-core-service/super-admin/v1/institutes", "/auth-service/v1/refresh-token"]) assert.ok(!re.test(url), url);
  assert.match(src, /!sideRoute && \(status === 401/);
});
