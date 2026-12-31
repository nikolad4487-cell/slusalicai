import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import handler from "../api/portal.js";
const key = randomUUID();
Object.assign(process.env, {
  PORTAL_TEST_MEMORY: "1",
  SUPABASE_DB_URL: process.env.TEST_PG_PORT
    ? "postgresql://postgres@127.0.0.1:" +
      Number(process.env.TEST_PG_PORT) +
      "/postgres"
    : "",
  ADMIN_PASSWORD: key,
  ACE_MODAL_URL: "",
  ACE_DAILY_LIMIT: "1",
  VERCEL: "",
});
async function invoke(body, auth = true) {
  const req = {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(auth ? { authorization: "Bearer " + key } : {}),
    },
    body,
  };
  const res = {
    setHeader() {},
    end(s) {
      this.body = JSON.parse(s);
    },
  };
  await handler(req, res);
  return res;
}
const sample = {
  action: "ace.create",
  genre: "Pop",
  duration: 180,
  prompt: "Proba",
  title: "Test",
  lyrics: "Nebo je plavo",
  voice: "male",
  language: "hr",
  format: "wav",
};
for (const action of ["ace.create", "ace.history", "ace.status"])
  assert.equal((await invoke({ ...sample, action }, false)).statusCode, 401);
assert.equal((await invoke(sample)).statusCode, 503);
Object.assign(process.env, {
  ACE_MODAL_URL: "https://test.modal.run",
  ACE_MODAL_KEY: "token",
  ACE_MODAL_SECRET: "test",
});
let starts = 0;
global.fetch = async (url, options) => {
  assert.equal(options.headers["Modal-Secret"], "test");
  const p = JSON.parse(options.body);
  if (p.action === "generate") {
    starts++;
    assert.equal(p.lyrics, sample.lyrics);
    return Response.json({ job: "fake" });
  }
  assert.equal(p.job, "fake");
  const link = `https://test.storage.supabase.co/storage/v1/s3/songs/tracks/${p.id}.${p.format}?X-Amz-Signature=test`;
  return Response.json({
    state: "ready",
    url: link,
    download: link,
  });
};
assert.equal(
  (await invoke({ ...sample, lyrics: "x".repeat(4096) })).statusCode,
  400,
);
const result = await invoke(sample);
assert.equal(result.statusCode, 200, JSON.stringify(result.body));
assert.equal((await invoke(sample)).statusCode, 429);
assert.equal(starts, 1);
assert.equal(
  (await invoke({ action: "ace.status", id: result.body.id })).body.state,
  "ready",
);
const history = (await invoke({ action: "ace.history" })).body;
assert.equal(history.songs[0].state, "ready");
assert.equal(history.songs[0].job, undefined);
assert.equal(history.remaining, 0);
console.log("ACE admin, queue, daily limit and private history PASS");
