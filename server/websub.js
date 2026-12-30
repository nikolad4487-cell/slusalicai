import { randomUUID, createHmac, timingSafeEqual } from "node:crypto";
import { XMLParser } from "fast-xml-parser";

const callback = "https://www.slusalicai.osc.hr/api/portal?websub=1";
const token = (secret) =>
  createHmac("sha256", secret).update("callback").digest("hex");
const topic = (id) =>
  "https://www.youtube.com/feeds/videos.xml?channel_id=" + id;
const query = (db, sql, ...args) => db.execute({ sql, args });
export const saveVideo =
  "INSERT INTO videos VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,stamp=excluded.stamp";

export async function subscribe(db, id, host) {
  if (!/^UC[\w-]{22}$/.test(id)) return "CHANNEL_ID";
  const env = process.env.VERCEL_ENV || process.env.VERCEL_TARGET_ENV;
  if (env ? env !== "production" : host !== new URL(callback).host)
    return "OFF";
  const now = Date.now();
  const existing = (
    await query(
      db,
      "SELECT expires,renew FROM subscriptions WHERE channel=?",
      id,
    )
  ).rows[0];
  if (existing && Number(existing.renew) > now)
    return Number(existing.expires) > now ? "ACTIVE" : "PENDING";
  // One renewal across concurrent instances. Retry unconfirmed attempts in 10 minutes.
  const claim = await query(
    db,
    `INSERT INTO subscriptions(channel,secret,renew,expires) VALUES(?,?,?,0)
 ON CONFLICT(channel) DO UPDATE SET renew=excluded.renew WHERE subscriptions.renew<=?
 RETURNING secret`,
    id,
    randomUUID(),
    now + 600000,
    now,
  );
  if (!claim.rows.length) {
    const state = (
      await query(db, "SELECT expires FROM subscriptions WHERE channel=?", id)
    ).rows[0];
    return Number(state?.expires) > now ? "ACTIVE" : "PENDING";
  }
  const result = await fetch("https://pubsubhubbub.appspot.com/subscribe", {
    method: "POST",
    signal: AbortSignal.timeout(3500),
    redirect: "error",
    body: new URLSearchParams({
      "hub.mode": "subscribe",
      "hub.topic": topic(id),
      "hub.callback": callback + "&token=" + token(claim.rows[0].secret),
      "hub.verify": "async",
      "hub.secret": claim.rows[0].secret,
      "hub.lease_seconds": "864000",
    }),
  });
  if (!result.ok) throw Error("Subscription failed");
  return "PENDING";
}

export async function webhook(req, res, params, db, id, refresh) {
  const end = (status, body = "") => {
    res.statusCode = status;
    res.setHeader("Content-Type", "text/plain");
    res.end(body);
  };
  const state = (
    await query(db, "SELECT secret FROM subscriptions WHERE channel=?", id)
  ).rows[0];
  if (!state || params.get("token") !== token(state.secret)) return end(404);
  if (req.method === "GET") {
    const challenge = params.get("hub.challenge");
    const lease = Number(params.get("hub.lease_seconds")) * 1000;
    if (
      !challenge ||
      params.get("hub.mode") !== "subscribe" ||
      params.get("hub.topic") !== topic(id) ||
      !Number.isFinite(lease) ||
      lease <= 0
    )
      return end(400);
    const now = Date.now();
    await query(
      db,
      "UPDATE subscriptions SET expires=?,renew=? WHERE channel=?",
      now + Math.min(lease, 864000000),
      now + Math.min(Math.floor(lease / 2), 86400000),
      id,
    );
    return end(200, challenge);
  }
  const signature = /^(sha1|sha256)=([a-f0-9]+)$/i.exec(
    req.headers["x-hub-signature"] || "",
  );
  if (!signature) return end(403);
  let raw = req.body;
  if (raw == null) {
    const chunks = [];
    let total = 0;
    for await (const part of req) {
      total += part.length;
      if (total > 262144) return end(413);
      chunks.push(Buffer.from(part));
    }
    raw = Buffer.concat(chunks);
  }
  if (typeof raw !== "string" && !Buffer.isBuffer(raw)) return end(400);
  const expected = createHmac(signature[1], state.secret).update(raw).digest();
  const actual = Buffer.from(signature[2], "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual))
    return end(403);
  const feed = new XMLParser({ parseTagValue: false }).parse(
    raw.toString(),
  ).feed;
  const ids = [feed?.entry ?? []]
    .flat()
    .filter((e) => e["yt:channelId"] === id)
    .map((e) => e["yt:videoId"])
    .filter((v) => /^[\w-]{11}$/.test(v));
  if (!ids.length) return end(204);
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (key) {
    const url = new URL("https://www.googleapis.com/youtube/v3/videos");
    url.search = new URLSearchParams({
      part: "snippet,status",
      id: ids.slice(0, 50).join(","),
    });
    try {
      const response = await fetch(url, {
        headers: { "X-Goog-Api-Key": key },
        signal: AbortSignal.timeout(4500),
        redirect: "error",
      });
      if (response.ok) {
        const { items } = await response.json();
        for (const video of items) {
          const s = video.snippet;
          if (
            video.status?.privacyStatus === "public" &&
            s?.channelId === id &&
            ids.includes(video.id) &&
            s.title &&
            Date.parse(s.publishedAt)
          )
            await query(
              db,
              saveVideo,
              video.id,
              s.title,
              Date.parse(s.publishedAt),
            );
        }
        return end(204);
      }
    } catch {
      console.warn("YouTube notification lookup failed");
    }
  }
  await refresh();
  return end(204);
}
