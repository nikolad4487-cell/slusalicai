import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import handler from "../api/portal.js";

Object.assign(process.env, {
  ADMIN_PASSWORD: randomUUID(),
  PORTAL_TEST_MEMORY: "1",
  SUPABASE_DB_URL: "",
  VERCEL: "",
});
let clock = Date.now();
Date.now = () => clock;
let cookie;
async function call(mode) {
  const req = {
    method: mode === "read" ? "GET" : "POST",
    headers: {
      "x-admin-session": mode,
      cookie,
      ...(mode === "login"
        ? { authorization: "Bearer " + process.env.ADMIN_PASSWORD }
        : {}),
    },
  };
  const res = {
    setHeader(name, value) {
      if (name === "Set-Cookie") this.cookie = value;
    },
    end() {},
  };
  await handler(req, res);
  if (mode === "login") {
    assert.match(
      res.cookie,
      /HttpOnly; SameSite=Strict; Path=\/api\/portal; Max-Age=1200/,
    );
    cookie = res.cookie.split(";")[0];
  }
  return res.statusCode;
}
assert.equal(await call("resume"), 401);
assert.equal(await call("login"), 200);
clock += 1199000;
assert.equal(await call("touch"), 200);
clock += 1199000;
assert.equal(await call("read"), 200);
assert.equal(await call("resume"), 200);
clock += 1000;
assert.equal(await call("touch"), 401);
assert.equal(await call("read"), 401);
assert.equal(await call("login"), 200);
assert.equal(await call("logout"), 200);
assert.equal(await call("resume"), 401);
console.log("Session expiration and revocation PASS");
