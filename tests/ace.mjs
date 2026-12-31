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

Object.assign(process.env, {
  HF_TOKEN: "hf_fixture",
  STORAGE_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3",
  STORAGE_REGION: "eu-west-1",
  STORAGE_ACCESS_KEY_ID: "test",
  STORAGE_SECRET_ACCESS_KEY: "fake",
  ACE_DAILY_LIMIT: "2",
});
let uploaded = false,
  requests = 0;
const host = "https://ace-music-ace-step-v1-5.hf.space";
global.fetch = async (url, options) => {
  if (url instanceof Request) {
    assert.equal(new URL(url.url).hostname, "test.storage.supabase.co");
    assert.match(url.headers.get("authorization"), /^AWS4/);
    if (url.method === "PUT") {
      assert.equal(await url.text(), "ID3test audio");
      uploaded = true;
    }
    return new Response(null, { status: uploaded ? 200 : 404 });
  }
  assert.equal(options.headers.Authorization, "Bearer hf_fixture");
  if (String(url).startsWith("https://huggingface.co/api/"))
    return Response.json({ host });
  if (String(url).endsWith("/config")) {
    const ids = Array.from({ length: 54 }, (_, id) => id);
    return Response.json({
      dependencies: [{ api_name: "generation_wrapper", inputs: ids }],
      components: ids.map((id) => ({
        id,
        skip_api: id >= 50,
        type: id === 40 ? "state" : "textbox",
        props: id === 16 ? { minimum: 2 } : {},
      })),
    });
  }
  if (String(url).endsWith("/whoami-v2")) return Response.json({});
  if (options.method === "POST") {
    requests++;
    const { data } = JSON.parse(options.body);
    assert.equal(data.length, 54);
    assert.equal(data[40], null);
    assert.deepEqual(data.slice(50), [null, null, null, null]);
    assert.equal(data[5], sample.lyrics);
    assert.equal(data[9], "hr");
    assert.equal(data[15], 360);
    assert.equal(data[30], "mp3");
    return Response.json({ event_id: "fixture" });
  }
  if (String(url).endsWith("/fixture"))
    return new Response(
      'event: heartbeat\ndata: null\n\nevent: complete\ndata: [{"url":"/gradio_api/file=test.mp3"}]\n\n',
    );
  return new Response("ID3test audio", {
    headers: { "Content-Type": "audio/mpeg" },
  });
};
const start = await invoke({ ...sample, format: "mp3", duration: 360 });
assert.equal(start.statusCode, 200, JSON.stringify(start.body));
for (let i = 0; i < 2; i++) {
  const response = await invoke({ action: "ace.status", id: start.body.id });
  assert.equal(response.body.state, "ready", JSON.stringify(response.body));
  assert.match(response.body.url, /X-Amz-Expires=900/);
}
assert.equal(requests, 1);
console.log("HF queue, storage and history PASS");
import { result as parseStream } from "../server/huggingface.js";
const parse = (event, data) =>
  parseStream(
    new Response(
      "event: " + event + "\r\ndata: " + JSON.stringify(data) + "\r\n\r\n",
    ).body,
  );
assert.equal(
  (await parse("error", { error: "ZeroGPU quota exceeded" })).code,
  "quota",
);
const files = Array(11).fill(null);
files[10] = "Not enough input values";
assert.equal((await parse("complete", files)).code, "input");
files[8] = [
  { url: "/gradio_api/file=x.json" },
  { url: "/gradio_api/file=y.mp3" },
];
assert.equal((await parse("complete", files)).file, "/gradio_api/file=y.mp3");
uploaded = false;
process.env.ACE_DAILY_LIMIT = "3";
const previous = global.fetch;
global.fetch = (url, options) =>
  String(url).endsWith("/fixture")
    ? new Response(
        'event: error\ndata: {"error":"GPU quota exceeded hf_secret"}\n\n',
      )
    : previous(url, options);
const failed = await invoke({ ...sample, format: "mp3", duration: 360 });
const status = await invoke({ action: "ace.status", id: failed.body.id });
assert.match(status.body.reason, /kvote/);
const saved = (await invoke({ action: "ace.history" })).body.songs.find(
  (s) => s.id === failed.body.id,
);
assert.equal(saved.reason, status.body.reason);
assert.equal(saved.state, "failed");
assert.ok(!JSON.stringify(saved).includes("hf_secret"));
console.log("HF failure history and fallback audio PASS");

assert.equal((await invoke({ action: "ace.diagnose" }, false)).statusCode, 401);
const diagnostics = await invoke({ action: "ace.diagnose" });
assert.match(diagnostics.body.checks[1], /16 .*raspon/);
assert.equal(requests, 2);
assert.equal((await parse("error", null)).code, "hidden");
console.log("Admin-only diagnostics without submission PASS");
const remaining = async () =>
  (await invoke({ action: "ace.history" })).body.remaining;
assert.equal(await remaining(), 1);
for (let i = 0; i < 2; i++) {
  const retry = await invoke({ ...sample, format: "mp3", duration: 360 });
  assert.equal(retry.statusCode, 200);
  assert.equal(await remaining(), 0);
  assert.equal(
    (await invoke({ action: "ace.status", id: retry.body.id })).body.state,
    "failed",
  );
  assert.equal(await remaining(), 1);
}
assert.equal(
  (await parse("complete", [{ value: { path: "/tmp/track.wav" } }])).file,
  "/gradio_api/file=/tmp/track.wav",
);
global.fetch = async (url, options) => {
  if (url instanceof Request && url.method === "PUT") {
    assert.match(url.url, /\.wav$/);
    assert.equal(url.headers.get("content-type"), "audio/wav");
    uploaded = true;
    return new Response(null);
  }
  if (String(url).endsWith("/fixture"))
    return new Response(
      'event: complete\ndata: [{"url":"/gradio_api/file=track.wav"}]\n\n',
    );
  if (String(url).endsWith(".wav"))
    return new Response("RIFF1234WAVEdata", {
      headers: { "Content-Type": "audio/wav" },
    });
  return previous(url, options);
};
const wav = await invoke({ ...sample, format: "mp3", duration: 360 });
for (let i = 0; i < 2; i++) {
  const response = await invoke({ action: "ace.status", id: wav.body.id });
  assert.equal(response.body.format, "wav");
  assert.match(response.body.url, /\.wav\?/);
}
assert.equal(await remaining(), 0);
console.log("Failed attempts refunded, active jobs reserved, WAV history PASS");
const progress = Array(11).fill(null);
progress[9] = { value: "❌ Model not initialized hf_private" };
const intermediate = await parseStream(
  new Response(
    "event: generating\ndata: " +
      JSON.stringify(progress) +
      "\n\nevent: complete\ndata: []\n\n",
  ).body,
);
assert.deepEqual(intermediate, { state: "failed", code: "model" });
assert.equal((await parse("complete", [])).code, "missing");
assert.equal(
  (
    await parse("complete", [
      { value: { files: [{ path: "/tmp/track.mp3" }] } },
    ])
  ).file,
  "/gradio_api/file=/tmp/track.mp3",
);
assert.equal(
  (await parse("complete", [{ value: { orig_name: "test.mp3" } }])).code,
  "noLink",
);
const { inputs } = await import("../server/huggingface.js");
assert.equal(inputs(sample)[32], false);
assert.equal(inputs({ ...sample, lyrics: "" })[32], true);
console.log("ACE intermediate status, nested files and custom mode PASS");
