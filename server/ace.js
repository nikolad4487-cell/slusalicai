import { diagnose, failureReason, hfConfig, hfRemote } from "./huggingface.js";
import { randomUUID } from "node:crypto";

export const aceTable =
  "acesongs(id TEXT PRIMARY KEY, title TEXT NOT NULL, stamp BIGINT NOT NULL, daykey TEXT NOT NULL, slot INTEGER NOT NULL, format TEXT NOT NULL, duration INTEGER NOT NULL, state TEXT NOT NULL, job TEXT, UNIQUE(daykey,slot))";

function connection() {
  const {
    ACE_MODAL_URL: url,
    ACE_MODAL_KEY: key,
    ACE_MODAL_SECRET: secret,
  } = process.env;
  if (!url || !key || !secret) return null;
  try {
    const endpoint = new URL(url.trim());
    if (
      endpoint.protocol !== "https:" ||
      !endpoint.hostname.endsWith(".modal.run") ||
      endpoint.username ||
      endpoint.password
    )
      return null;
    return {
      endpoint,
      headers: {
        "Modal-Key": key.trim(),
        "Modal-Secret": secret.trim(),
        "Content-Type": "application/json",
      },
    };
  } catch {
    return null;
  }
}
async function remote(config, body) {
  if (config.hf) return hfRemote(config, body);
  const res = await fetch(config.endpoint, {
    method: "POST",
    headers: config.headers,
    redirect: "error",
    signal: AbortSignal.timeout(25000),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw Error("Modal " + res.status);
  return res.json();
}
const unavailable =
  "Veza s Modalom nije uspjela. Provjeri postavke i zapisnik prije novog pokušaja.";
export async function ace(b, run, send) {
  const hf = Boolean(process.env.HF_TOKEN?.trim());
  const config = hf ? hfConfig() : connection();
  const limit = Number(process.env.ACE_DAILY_LIMIT ?? 3);
  const enabled = Boolean(config && Number.isInteger(limit) && limit > 0);
  const now = Date.now(),
    day = new Date(now).toISOString().slice(0, 10);
  // Reserve queued jobs. Keep the paid Modal attempt cap unchanged.
  const counted = hf
    ? "COUNT(CASE WHEN state IN ('queued','ready') THEN 1 END)"
    : "COUNT(*)";
  if (b.action === "ace.history") {
    const songs = (
      await run(
        "SELECT id,title,stamp,format,duration,state FROM acesongs ORDER BY stamp DESC LIMIT 50",
      )
    ).rows;
    const used = Number(
      (await run(`SELECT ${counted} AS used FROM acesongs WHERE daykey=?`, day))
        .rows[0].used,
    );
    return send({
      songs: songs.map((s) =>
        s.state.startsWith("failed:")
          ? { ...s, state: "failed", reason: failureReason(s.state.slice(7)) }
          : s,
      ),
      hf,
      enabled,
      remaining: enabled ? Math.max(0, limit - used) : 0,
    });
  }
  if (!config) return send({ error: "Cloud generator još nije povezan." }, 503);
  if (b.action === "ace.diagnose" && config.hf)
    return send(await diagnose(config));
  if (b.action === "ace.create") {
    if (!enabled) return send({ error: "Generiranje je isključeno." }, 403);
    const { title, prompt, lyrics, genre, voice, language, duration, format } =
      b;
    const string = (x, max) =>
      typeof x === "string" && x.length <= max && x.trim();
    if (
      !string(title, 100) ||
      !string(prompt, 400) ||
      !string(genre, 60) ||
      typeof lyrics !== "string" ||
      lyrics.length >= 4096 ||
      !["male", "female", "instrumental"].includes(voice) ||
      !["hr", "en"].includes(language) ||
      ![30, 180, 240, 300, 360].includes(duration) ||
      (hf && format !== "mp3") ||
      !["mp3", "wav"].includes(format) ||
      (voice === "instrumental" && lyrics.trim())
    )
      return send(
        { error: "Provjeri opis, trajanje i tekst (najviše 4095 znakova)." },
        400,
      );
    const id = randomUUID();
    // The unique day/slot pair also protects the daily cap across Vercel instances.
    const claim = await run(
      `INSERT INTO acesongs(id,title,stamp,daykey,slot,format,duration,state) SELECT ?,?,?,?,COUNT(*)+1,?,?,'queued' FROM acesongs WHERE daykey=? HAVING ${counted}<? ON CONFLICT DO NOTHING`,
      id,
      title.trim(),
      now,
      day,
      format,
      duration,
      day,
      limit,
    );
    if (!claim.rowsAffected)
      return send(
        {
          error:
            "Dosegnuta je dnevna granica ili je drugi zahtjev upravo poslan.",
        },
        429,
      );
    try {
      const { job } = await remote(config, {
        action: "generate",
        id,
        format,
        language,
        duration,
        voice,
        genre,
        prompt,
        lyrics,
      });
      if (!job || typeof job !== "string") throw Error();
      await run("UPDATE acesongs SET job=? WHERE id=?", job, id);
      return send({ id });
    } catch {
      // A timeout can occur after dispatch. Never automatically resubmit a paid task.
      await run("UPDATE acesongs SET state='unknown' WHERE id=?", id);
      return send(
        {
          error: hf
            ? "Provjeri Hugging Face, GPU kvotu i Supabase Storage. Prije ponovnog slanja provjeri status."
            : unavailable,
        },
        502,
      );
    }
  }
  if (b.action !== "ace.status" || typeof b.id !== "string")
    return send({}, 400);
  const song = (await run("SELECT * FROM acesongs WHERE id=?", b.id)).rows[0];
  if (!song) return send({}, 404);
  try {
    const backend = song.job?.startsWith("hf:") ? hfConfig() : connection();
    if (!backend)
      return send({ error: "Nedostaju postavke za ovu snimku." }, 503);
    if (backend.hf && song.state.startsWith("failed"))
      return send({
        state: "failed",
        reason: failureReason(song.state.slice(7)),
      });
    const result = await remote(backend, {
      state: song.state,
      action: "status",
      id: song.id,
      format: song.format,
      job: song.job,
    });
    if (!["ready", "queued", "failed", "unknown"].includes(result.state))
      throw Error();
    const format =
      backend.hf && result.state === "ready" ? result.format : song.format;
    if (result.state === "ready") {
      if (!["wav", "mp3", "flac"].includes(format)) throw Error();
      for (const link of [result.url, result.download]) {
        const u = new URL(link);
        if (
          u.protocol !== "https:" ||
          u.username ||
          u.password ||
          u.port ||
          !/^[a-z0-9-]+(?:\.storage)?\.supabase\.co$/.test(u.hostname) ||
          u.pathname !== `/storage/v1/s3/songs/tracks/${song.id}.${format}` ||
          !u.searchParams.get("X-Amz-Signature")
        )
          throw Error();
      }
    }
    if (result.code && result.state === "failed") {
      await run(
        "UPDATE acesongs SET state=? WHERE id=? AND state='queued'",
        "failed:" + result.code,
        song.id,
      );
      return send({ state: "failed", reason: failureReason(result.code) });
    }
    if (result.state !== song.state)
      await run(
        "UPDATE acesongs SET state=?,format=? WHERE id=?",
        result.state,
        format,
        song.id,
      );
    return send(
      result.state === "ready"
        ? { state: "ready", format, url: result.url, download: result.download }
        : { state: result.state },
    );
  } catch {
    return send(
      {
        error: hf
          ? "Provjeri Hugging Face, GPU kvotu i Supabase Storage. Prije ponovnog slanja provjeri status."
          : unavailable,
      },
      502,
    );
  }
}
