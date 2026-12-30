import assert from "node:assert/strict";
import { videos } from "../server/youtube.js";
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
