import assert from "node:assert/strict";
import { apiVideos, videos } from "../server/youtube.js";
const suffix = "a".repeat(22),
  id = "UC" + suffix;
const xml = (owner) =>
  new Response(
    `<feed><yt:channelId>${owner}</yt:channelId><entry><yt:videoId>01234567890</yt:videoId><title>Test</title><published>2026-01-01T10:00:00Z</published></entry></feed>`,
  );
global.fetch = async () => xml(suffix);
assert.equal((await videos(" " + id + "\n")).length, 1);
global.fetch = async (url) =>
  url.endsWith("playlist_id=UU" + suffix)
    ? xml(id)
    : new Response("", { status: 404 });
assert.equal((await videos(id)).length, 1);
global.fetch = async () => xml("UC" + "b".repeat(22));
await assert.rejects(videos(id), /CHANNEL_MISMATCH/);
await assert.rejects(videos("@SlusalicaAI"), /CHANNEL_ID/);
global.fetch = async () => new Response("", { status: 429 });
await assert.rejects(videos(id), /HTTP_429/);
console.log("YouTube fixtures PASS");
global.fetch = async (url, options) => {
  assert.equal(url.searchParams.get("playlistId"), "UU" + suffix);
  assert.ok(!url.href.includes("test-secret"));
  assert.equal(options.headers["X-Goog-Api-Key"], "test-secret");
  return Response.json({
    items: ["public", "private"].map((privacyStatus) => ({
      status: { privacyStatus },
      snippet: {
        channelId: id,
        title: "Test",
        publishedAt: "2026-01-01T10:00:00Z",
      },
      contentDetails: { videoId: "01234567890" },
    })),
  });
};
assert.equal((await apiVideos(id, "test-secret")).length, 1);
global.fetch = async () => new Response("", { status: 403 });
await assert.rejects(apiVideos(id, "test-secret"), /API_403/);
console.log("YouTube Data API fixtures PASS");
