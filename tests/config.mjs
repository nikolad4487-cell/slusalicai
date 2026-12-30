import assert from "node:assert/strict";
import handler from "../api/portal.js";

process.env.VERCEL = "1";
process.env.SUPABASE_DB_CA = "invalid";
for (const [url, code] of [
  ["", "DB_URL_MISSING"],
  ["invalid", "DB_URL_INVALID"],
  ["postgresql://postgres:test@example.org:6543/postgres", "DB_CA_INVALID"],
  ["https://example.supabase.co", "DB_URL_INVALID"],
  [
    "postgresql://postgres:[YOUR-PASSWORD]@example.org:6543/postgres",
    "DB_URL_INVALID",
  ],
  [
    "postgresql://postgres:private%ZZ@example.org:6543/postgres",
    "DB_URL_INVALID",
  ],
]) {
  process.env.SUPABASE_DB_URL = url;
  const res = {
    setHeader() {},
    end(body) {
      this.body = body;
    },
  };
  await handler({ method: "GET", headers: {} }, res);
  assert.equal(res.statusCode, 503);
  assert.equal(JSON.parse(res.body).code, code);
  assert.ok(!res.body.includes("private"));
}
console.log("Configuration errors PASS");
