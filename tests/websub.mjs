import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import handler from "../api/portal.js";
const id = "UC" + "a".repeat(22);
Object.assign(process.env, {
  VERCEL_ENV: "production",
  VERCEL: "",
  SUPABASE_DB_URL: process.env.TEST_PG_PORT
    ? `postgresql://postgres@127.0.0.1:${Number(process.env.TEST_PG_PORT)}/postgres`
    : "",
  PORTAL_TEST_MEMORY: "1",
  YOUTUBE_CHANNEL_ID: "",
  YOUTUBE_API_KEY: "test",
});
let sub,
  attempts = 0;
global.fetch = async (url, options) => {
  if (url === "https://www.youtube.com/@SlusalicaAI")
    return new Response("channel_id=" + id);
  if (String(url).includes("pubsubhubbub.appspot.com")) {
    sub = options.body;
    attempts++;
    return new Response("", { status: 202 });
  }
  if (url.pathname.endsWith("/playlistItems"))
    return Response.json({ items: [] });
  assert.ok(url.pathname.endsWith("/videos"));
  return Response.json({
    items: ["public", "private"].map((privacyStatus, i) => ({
      id: i ? "bbbbbbbbbbb" : "aaaaaaaaaaa",
      snippet: {
        channelId: id,
        title: "Nova",
        publishedAt: "2026-01-01T10:00:00Z",
      },
      status: { privacyStatus },
    })),
  });
};
async function request(url = "/api/portal", body, signature) {
  const res = {
    setHeader() {},
    end(s) {
      this.body = s;
    },
  };
  await handler(
    {
      method: body ? "POST" : "GET",
      headers: { "x-hub-signature": signature },
      url,
      body,
    },
    res,
  );
  return res;
}
const portal = async () => JSON.parse((await request()).body);
assert.equal((await portal()).notifications, "PENDING");
const callback = sub.get("hub.callback");
const params = new URLSearchParams({
  "hub.mode": "subscribe",
  "hub.topic": sub.get("hub.topic"),
  "hub.challenge": "challenge",
  "hub.lease_seconds": "432000",
});
assert.equal((await request(callback + "&" + params)).body, "challenge");
const xml =
  "<feed>" +
  ["aaaaaaaaaaa", "bbbbbbbbbbb"]
    .map(
      (video) =>
        `<entry><yt:channelId>${id}</yt:channelId><yt:videoId>${video}</yt:videoId></entry>`,
    )
    .join("") +
  "</feed>";
assert.equal((await request(callback, xml, "sha1=00")).statusCode, 403);
const signature =
  "sha1=" + createHmac("sha1", sub.get("hub.secret")).update(xml).digest("hex");
for (let i = 0; i < 2; i++)
  assert.equal((await request(callback, xml, signature)).statusCode, 204);
const result = await portal();
assert.equal(result.channelId, id);
assert.equal(result.youtube, "API_OK");
assert.equal(result.notifications, "ACTIVE");
assert.deepEqual(
  result.videos.map((v) => v.id),
  ["aaaaaaaaaaa"],
);
assert.equal(attempts, 1);
console.log("WebSub PASS");
