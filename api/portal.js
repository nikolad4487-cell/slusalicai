import { sonic, sonicTable } from "../server/sonic.js";
import { ace, aceTable } from "../server/ace.js";
import { compose } from "../server/compose.js";
import { subscribe, webhook, saveVideo } from "../server/websub.js";
import pg from "pg";
import { X509Certificate } from "node:crypto";
import { createClient } from "@libsql/client";
import {
  FeedError,
  videos,
  apiVideos,
  resolveChannel,
} from "../server/youtube.js";
import {
  createHmac,
  randomBytes,
  timingSafeEqual,
  randomUUID,
} from "node:crypto";
import { homedir } from "node:os";

class InputError extends Error {}
class DatabaseConfigError extends Error {}

let db, refreshing;
const tables = [
  aceTable,
  sonicTable,
  "adminsessions(id TEXT PRIMARY KEY, expires BIGINT NOT NULL)",
  "ytconfig(id INTEGER PRIMARY KEY,channel TEXT)",
  "subscriptions(channel TEXT PRIMARY KEY,secret TEXT,renew BIGINT,expires BIGINT)",
  "items(id TEXT PRIMARY KEY,kind TEXT,title TEXT,body TEXT,stamp BIGINT)",
  "inbox(id TEXT PRIMARY KEY,kind TEXT,name TEXT,email TEXT,body TEXT,stamp BIGINT,done INTEGER DEFAULT 0)",
  "videos(id TEXT PRIMARY KEY,title TEXT,stamp BIGINT)",
  "sync(id INTEGER PRIMARY KEY,stamp BIGINT,ok INTEGER)",
];
function databaseTLS(host) {
  const pem = process.env.SUPABASE_DB_CA?.trim().replace(/\\n/g, "\n");
  if (!pem) return host === "127.0.0.1" ? false : { rejectUnauthorized: true };
  try {
    const ca = new X509Certificate(pem);
    if (!ca.ca) throw new Error();
    return { ca: ca.toString(), rejectUnauthorized: true };
  } catch {
    throw new DatabaseConfigError("DB_CA_INVALID");
  }
}

async function connect() {
  const url = process.env.SUPABASE_DB_URL?.trim().replace(
    /^(['"])(.*)\1$/,
    "$2",
  );
  if (!url) {
    if (process.env.VERCEL) throw new DatabaseConfigError("DB_URL_MISSING");
    const local = createClient({
      url:
        process.env.PORTAL_TEST_MEMORY === "1"
          ? "file::memory:"
          : "file:" + homedir() + "/.slusalicai.db",
    });
    await local.batch(tables.map((t) => "CREATE TABLE IF NOT EXISTS " + t));
    return local;
  }
  let uri;
  try {
    uri = new URL(url);
    if (
      !["postgresql:", "postgres:"].includes(uri.protocol) ||
      !uri.hostname ||
      !uri.username ||
      uri.hash ||
      (uri.hostname !== "127.0.0.1" && !uri.password) ||
      /\[YOUR[-_]PASSWORD\]/i.test(decodeURIComponent(uri.password))
    )
      throw new Error();
    decodeURIComponent(uri.username);
    decodeURIComponent(uri.pathname);
  } catch {
    throw new DatabaseConfigError("DB_URL_INVALID");
  }
  // Keep TLS verification independent of connection string options.
  uri.search = "";
  const pool = new pg.Pool({
    connectionString: uri.href,
    max: 3,
    connectionTimeoutMillis: 8000,
    allowExitOnIdle: true,
    ssl: databaseTLS(uri.hostname),
  });
  try {
    await pool.query(
      [
        "BEGIN",
        "SELECT pg_advisory_xact_lock(284521677)",
        "CREATE SCHEMA IF NOT EXISTS slusalicai",
        "REVOKE ALL ON SCHEMA slusalicai FROM PUBLIC",
        ...tables.map((t) => "CREATE TABLE IF NOT EXISTS slusalicai." + t),
        "COMMIT",
      ].join(";"),
    );
  } catch (e) {
    await pool.end();
    throw e;
  }
  async function execute(statement) {
    const { sql, args = [] } =
      typeof statement === "string" ? { sql: statement } : statement;
    let i = 0;
    const query = sql
      .replace(
        /\b(items|inbox|videos|sync|subscriptions|ytconfig|sonicjobs|acesongs|adminsessions)\b/g,
        "slusalicai.$1",
      )
      .replace(/\?/g, () => "$" + ++i);
    const result = await pool.query(query, args);
    for (const row of result.rows)
      if (row.stamp != null) row.stamp = Number(row.stamp);
    return { rows: result.rows, rowsAffected: result.rowCount };
  }
  return {
    execute,
    batch: (statements) => Promise.all(statements.map(execute)),
  };
}
function database() {
  return (db ??= connect().catch((e) => {
    db = undefined;
    throw e;
  }));
}
// Keep the existing sync table: 1 = success, 0 = legacy failure.
const statuses = [
  "UNAVAILABLE",
  "OK",
  "CHANNEL_ID",
  "CHANNEL_MISMATCH",
  "INVALID_FEED",
  "HTTP_403",
  "HTTP_404",
  "HTTP_429",
  "TIMEOUT",
  "NETWORK",
  "SAVE_FAILED",
  "API_OK",
  "RSS_FALLBACK",
  "API_400",
  "API_403",
  "API_404",
  "API_429",
  "RSS_API_400",
  "RSS_API_403",
  "RSS_API_404",
  "RSS_API_429",
  "RSS_NETWORK",
  "RSS_TIMEOUT",
  "RSS_INVALID_FEED",
];
const connected = (status) => ["OK", "API_OK", "RSS_FALLBACK"].includes(status);
async function getChannel(sql) {
  const configured = process.env.YOUTUBE_CHANNEL_ID?.trim().replace(
    /^(['"])(.*)\1$/,
    "$2",
  );
  if (configured) return configured;
  const cached = (await sql.execute("SELECT channel FROM ytconfig WHERE id=1"))
    .rows[0];
  if (cached) return cached.channel;
  const id = await resolveChannel();
  await sql.execute({
    sql: "INSERT INTO ytconfig VALUES(1,?) ON CONFLICT(id) DO UPDATE SET channel=excluded.channel",
    args: [id],
  });
  return id;
}
async function sync(sql, channel, force = false) {
  const key = process.env.YOUTUBE_API_KEY?.trim();

  const last = (await sql.execute("SELECT * FROM sync WHERE id=1")).rows[0];
  if (
    !force &&
    last &&
    !(key && last.ok === 1) &&
    Date.now() - last.stamp < 30000
  )
    return statuses[last.ok] ?? "UNAVAILABLE";
  let status = "OK";
  let saving = false;
  try {
    let rows;
    if (key) {
      try {
        rows = await apiVideos(channel, key);
        status = "API_OK";
      } catch (error) {
        console.warn(
          "YouTube API:",
          error instanceof FeedError ? error.message : "NETWORK",
        );
        rows = await videos(channel).catch(() => {
          throw error;
        });
        const reason =
          error instanceof FeedError
            ? error.message
            : error.name === "TimeoutError"
              ? "TIMEOUT"
              : "NETWORK";
        status = statuses.includes("RSS_" + reason)
          ? "RSS_" + reason
          : "RSS_FALLBACK";
      }
    } else rows = await videos(channel);
    saving = true;
    if (rows.length)
      await sql.batch(
        rows.map((e) => ({
          sql: saveVideo,
          args: [e["yt:videoId"], e.title, Date.parse(e.published)],
        })),
      );
  } catch (e) {
    status = saving
      ? "SAVE_FAILED"
      : e instanceof FeedError
        ? e.message
        : e.name === "TimeoutError"
          ? "TIMEOUT"
          : "NETWORK";
    if (!statuses.includes(status)) status = "UNAVAILABLE";
    console.warn("YouTube:", status);
  }
  await sql.execute({
    sql: "INSERT INTO sync VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET stamp=excluded.stamp,ok=excluded.ok",
    args: [Date.now(), statuses.indexOf(status)],
  });
  return status;
}
export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  function send(data, status = 200) {
    res.statusCode = status;
    res.end(JSON.stringify(data));
  }
  try {
    if (req.method !== "GET" && req.method !== "POST") return send({}, 405);
    const params = new URL(req.url || "/", "https://localhost").searchParams;
    if (params.get("websub") === "1") {
      const db = await database();
      const channel = await getChannel(db);
      return await webhook(req, res, params, db, channel, () =>
        sync(db, channel, true),
      );
    }
    const cron =
      process.env.CRON_SECRET &&
      req.method === "GET" &&
      req.headers.authorization === "Bearer " + process.env.CRON_SECRET;
    let admin = !cron && !!req.headers.authorization;
    if (admin) {
      const key = process.env.ADMIN_PASSWORD;
      const token = Buffer.from(req.headers.authorization);
      const expected = Buffer.from("Bearer " + key);
      if (
        !key ||
        token.length !== expected.length ||
        !timingSafeEqual(token, expected)
      )
        return send(
          {
            error: "Provjeri administratorsku lozinku i postavke poslužitelja.",
          },
          401,
        );
    }
    const sql = await database();
    const run = (sqlText, ...args) => sql.execute({ sql: sqlText, args });
    const now = Date.now();
    const mode = req.headers["x-admin-session"];
    if (mode) {
      // Only explicit same-origin admin requests use the cookie. Public requests stay public.
      if (
        req.headers["sec-fetch-site"] &&
        req.headers["sec-fetch-site"] !== "same-origin"
      )
        return send({}, 403);
      if (mode !== "read" && req.method !== "POST") return send({}, 405);
      const password = process.env.ADMIN_PASSWORD;
      if (!password) return send({}, 401);
      const ttl = 1200000;
      const cookie = (value, age) =>
        res.setHeader(
          "Set-Cookie",
          "studio_session=" +
            value +
            "; HttpOnly; SameSite=Strict; Path=/api/portal; Max-Age=" +
            age +
            (process.env.VERCEL ||
            req.headers["x-forwarded-proto"] === "https" ||
            req.socket?.encrypted
              ? "; Secure"
              : ""),
        );
      const digest = (value) =>
        createHmac("sha256", password).update(value).digest("hex");
      const token = req.headers.cookie?.match(
        /(?:^|; *)studio_session=([a-f0-9]{64})(?:;|$)/,
      )?.[1];
      if (mode === "logout" || mode === "login") {
        if (mode === "login" && !admin) return send({}, 401);
        if (token)
          await run("DELETE FROM adminsessions WHERE id=?", digest(token));
        if (mode === "logout") {
          cookie("", 0);
          return send({ ok: true });
        }
        await run("DELETE FROM adminsessions WHERE expires<=?", now);
        const fresh = randomBytes(32).toString("hex");
        await run(
          "INSERT INTO adminsessions(id,expires) VALUES(?,?)",
          digest(fresh),
          now + ttl,
        );
        cookie(fresh, ttl / 1000);
        return send({ remaining: ttl });
      }
      if (!token) return send({ error: "Prijava je istekla." }, 401);
      const id = digest(token);
      if (mode === "touch") {
        const updated = await run(
          "UPDATE adminsessions SET expires=? WHERE id=? AND expires>? AND expires<=?",
          now + ttl,
          id,
          now,
          now + ttl,
        );
        if (updated.rowsAffected) {
          cookie(token, ttl / 1000);
          return send({ remaining: ttl });
        }
      }
      const row = (
        await run(
          "SELECT expires FROM adminsessions WHERE id=? AND expires>?",
          id,
          now,
        )
      ).rows[0];
      if (!row) return send({ error: "Prijava je istekla." }, 401);
      if (mode === "touch" || mode === "resume")
        return send({ remaining: Number(row.expires) - now });
      if (mode !== "read") return send({}, 400);
      admin = true;
    }
    if (req.method === "GET") {
      if (admin)
        return send({
          items: (await run("SELECT * FROM items ORDER BY stamp DESC")).rows,
          inbox: (await run("SELECT * FROM inbox ORDER BY stamp DESC")).rows,
        });
      const channel = await getChannel(sql).catch(() => null);
      refreshing ??= (
        channel
          ? Promise.all([
              sync(sql, channel),
              subscribe(sql, channel, req.headers.host).catch(() => "ERROR"),
            ])
          : Promise.resolve(["CHANNEL_ID", "CHANNEL_ID"])
      ).finally(() => {
        refreshing = null;
      });
      const [result, notifications] = await refreshing;
      const youtube = result.startsWith("RSS_") ? "RSS_FALLBACK" : result;
      const apiError = result !== youtube ? result.slice(4) : undefined;
      return send({
        connected: connected(youtube),
        notifications,
        apiError,
        channelId: /^UC[\w-]{22}$/.test(channel) ? channel : null,
        youtube,
        items: (
          await run(
            "SELECT * FROM items WHERE (kind='Objava' AND stamp<=?) OR (kind='Događaj' AND stamp>=?) ORDER BY stamp DESC",
            now,
            now,
          )
        ).rows,
        videos: (await run("SELECT * FROM videos ORDER BY stamp DESC LIMIT 12"))
          .rows,
      });
    }
    if (!req.headers["content-type"]?.startsWith("application/json"))
      return send({}, 415);
    let b = req.body;
    if (!b) {
      let raw = "";
      req.setEncoding("utf8");
      for await (const part of req) {
        raw += part;
        if (raw.length > (admin ? 190000 : 16000)) return send({}, 413);
      }
      try {
        b = JSON.parse(raw);
      } catch {
        throw new InputError();
      }
    }
    if (!b || typeof b !== "object" || Array.isArray(b)) throw new InputError();
    const field = (k, max = 150) => {
      const v = typeof b[k] === "string" ? b[k].trim() : "";
      if (!v || v.length > max) throw new InputError(k);
      return v;
    };
    if (
      typeof b.action === "string" &&
      (b.action.startsWith("ace.") || b.action.startsWith("sonic."))
    ) {
      if (!admin)
        return send({ error: "Potrebna je administratorska prijava." }, 401);
      if (b.action.startsWith("sonic.")) return await sonic(b, run, send);
      return await ace(b, run, send);
    }
    if (b.action === "pronounce") {
      if (!admin) return send({ error: "Prijavi se kao administrator." }, 401);
      if (
        !["hr", "en-us"].includes(b.language) ||
        !Array.isArray(b.lines) ||
        !b.lines.length ||
        b.lines.length > 6 ||
        b.lines.some(
          (line) =>
            typeof line !== "string" || !line.trim() || line.length > 76,
        )
      )
        throw new InputError();
      try {
        const { pronounce } = await import("../server/pronounce.js");
        return send({ voices: await pronounce(b.lines, b.language) });
      } catch {
        return send(
          {
            error:
              "Ne mogu obraditi izgovor cijelog teksta. Provjeri stihove i pokušaj ponovno.",
          },
          503,
        );
      }
    }
    if (b.action === "compose") {
      if (!admin) return send({ error: "Prijavi se kao administrator." }, 401);
      const { tempo, tonic, backing, lyrics, minutes = 0 } = b;
      if (
        typeof lyrics !== "string" ||
        lyrics.length > 30000 ||
        ![0, 3, 4, 5, 6].includes(minutes) ||
        !Number.isInteger(tempo) ||
        (tempo !== 0 && (tempo < 60 || tempo > 180)) ||
        !Number.isInteger(tonic) ||
        tonic < 48 ||
        tonic > 59 ||
        !Number.isFinite(backing) ||
        backing < 0 ||
        backing > 600 ||
        (backing > 0 && !lyrics.trim())
      )
        throw new InputError();
      const prompt = field("prompt", 600);
      try {
        return send(
          compose({ prompt, lyrics, tempo, tonic, backing, minutes }),
        );
      } catch (e) {
        return send({ error: e.message }, 400);
      }
    }
    const id = randomUUID();
    if (!admin) {
      const kind = field("kind"),
        email = field("email", 254);
      if (
        !["Narudžba", "Upit", "Zahtjev"].includes(kind) ||
        !/^\S+@\S+\.\S+$/.test(email)
      )
        return send({ error: "Provjeri vrstu poruke i e-mail." }, 400);
      const result = await run(
        "INSERT INTO inbox(id,kind,name,email,body,stamp) SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM inbox WHERE email=? AND stamp>?)<5",
        id,
        kind,
        field("name"),
        email,
        field("body", 5000),
        now,
        email,
        now - 600000,
      );
      if (!result.rowsAffected)
        return send({ error: "Previše poruka. Pokušaj za deset minuta." }, 429);
    } else if (b.action === "done")
      await run("UPDATE inbox SET done=1-done WHERE id=?", field("id"));
    else if (b.action === "delete")
      await run("DELETE FROM items WHERE id=?", field("id"));
    else {
      if (b.kind === "Događaj" && Date.parse(b.date) <= now)
        return send(
          { error: "Odaberi budući datum i vrijeme izlaska pjesme." },
          400,
        );
      if (
        !["Objava", "Događaj"].includes(b.kind) ||
        !Number.isFinite(Date.parse(b.date))
      )
        return send({ error: "Provjeri datum i vrstu." }, 400);
      await run(
        "INSERT INTO items VALUES(?,?,?,?,?)",
        id,
        b.kind,
        field("title"),
        b.kind === "Događaj"
          ? b.body == null || b.body === ""
            ? ""
            : field("body", 5000)
          : field("body", 30000),
        Date.parse(b.date),
      );
    }
    send({ id });
  } catch (e) {
    if (e instanceof InputError)
      return send({ error: "Provjeri unesena polja." }, 400);
    // Never log raw connection errors: they can include the entire URI.
    const code =
      e instanceof DatabaseConfigError
        ? e.message
        : e.code === "28P01"
          ? "DB_AUTH"
          : e.code === "42501"
            ? "DB_PERMISSION"
            : ["ENOTFOUND", "ETIMEDOUT", "ECONNREFUSED", "EAI_AGAIN"].includes(
                  e.code,
                )
              ? "DB_NETWORK"
              : /CERT|TLS|SELF_SIGNED|UNABLE_TO_VERIFY_LEAF_SIGNATURE/.test(
                    e.code ?? "",
                  )
                ? "DB_TLS"
                : "PORTAL_UNAVAILABLE";
    const reason = [
      "CERT_HAS_EXPIRED",
      "ERR_TLS_CERT_ALTNAME_INVALID",
      "SELF_SIGNED_CERT_IN_CHAIN",
      "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
      "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
    ].includes(e.code)
      ? e.code
      : "";
    console.error("Portal:", code, reason);
    send({ error: "Baza trenutačno nije dostupna.", code }, 503);
  }
}
