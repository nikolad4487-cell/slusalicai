import { XMLParser } from "fast-xml-parser";

export class FeedError extends Error {}
async function read(path) {
  const response = await fetch("https://www.youtube.com/" + path, {
    signal: AbortSignal.timeout(3500),
  });
  if (!response.ok) throw new FeedError("HTTP_" + response.status);
  return response.text();
}

function parse(xml, id) {
  const feed = new XMLParser({ parseTagValue: false }).parse(xml)?.feed;
  if (!feed) throw new FeedError("INVALID_FEED");
  const matches = (value) => value === id || value === id.slice(2);
  const entries = [feed.entry ?? []].flat();
  const owner = feed["yt:channelId"];
  if (
    owner
      ? !matches(owner)
      : !entries.length || !entries.every((e) => matches(e["yt:channelId"]))
  )
    throw new FeedError("CHANNEL_MISMATCH");
  const rows = entries.filter(
    (e) =>
      (!e["yt:channelId"] || matches(e["yt:channelId"])) &&
      /^[\w-]{11}$/.test(e["yt:videoId"]) &&
      typeof e.title === "string" &&
      Number.isFinite(Date.parse(e.published)),
  );
  if (entries.length && !rows.length) throw new FeedError("INVALID_FEED");
  return rows;
}

export async function resolveChannel(channel) {
  const id =
    channel?.trim().replace(/^(['"])(.*)\1$/, "$2") ||
    (await read("@SlusalicaAI")).match(
      /(?:channel_id=|"externalId":"|itemprop="channelId" content=")(UC[\w-]{22})/,
    )?.[1];
  if (!/^UC[\w-]{22}$/.test(id)) throw new FeedError("CHANNEL_ID");
  return id;
}

export async function videos(channel) {
  const id = await resolveChannel(channel);
  const feed = "feeds/videos.xml?";
  try {
    return parse(await read(feed + "channel_id=" + id), id);
  } catch (e) {
    if (e.message === "CHANNEL_MISMATCH") throw e;
    try {
      return parse(await read(feed + "playlist_id=UU" + id.slice(2)), id);
    } catch {
      throw e;
    }
  }
}

// playlistItems costs one quota unit per request.
export async function apiVideos(channel, key) {
  const id = channel?.trim().replace(/^(['"])(.*)\1$/, "$2");
  if (!/^UC[\w-]{22}$/.test(id)) throw new FeedError("CHANNEL_ID");
  const url = new URL("https://www.googleapis.com/youtube/v3/playlistItems");
  url.search = new URLSearchParams({
    part: "snippet,contentDetails,status",
    playlistId: "UU" + id.slice(2),
    maxResults: "15",
  });
  const response = await fetch(url, {
    headers: { "X-Goog-Api-Key": key },
    redirect: "error",
    signal: AbortSignal.timeout(4500),
  });
  if (!response.ok) throw new FeedError("API_" + response.status);
  const { items } = await response.json();
  if (!Array.isArray(items)) throw new FeedError("INVALID_FEED");
  return items.flatMap(({ snippet, contentDetails, status }) => {
    const published = contentDetails?.videoPublishedAt || snippet?.publishedAt;
    const videoId = contentDetails?.videoId;
    if (
      status?.privacyStatus !== "public" ||
      snippet?.channelId !== id ||
      !/^[\w-]{11}$/.test(videoId) ||
      !snippet.title ||
      !Number.isFinite(Date.parse(published))
    )
      return [];
    return [{ "yt:videoId": videoId, title: snippet.title, published }];
  });
}
