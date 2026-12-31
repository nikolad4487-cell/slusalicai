import { storageConfig } from "./huggingface.js";
import { Agent } from "undici";
import { lookup } from "node:dns";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

export const sonicTable =
  "sonicjobs(id TEXT PRIMARY KEY,title TEXT NOT NULL,stamp BIGINT NOT NULL,state TEXT NOT NULL,task TEXT)";
const model = "sonic-v6-1";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
class ProviderError extends Error {
  constructor(status) {
    super();
    this.status = status;
  }
}
async function provider(path, body) {
  const res = await fetch("https://api.aimusicapi.ai/api/v1/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + process.env.AIMUSICAPI_KEY.trim(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new ProviderError(res.status);
  const json = await res.json();
  if (Number(json.code) >= 400) throw new ProviderError(Number(json.code));
  return json;
}
function message(e) {
  return (
    {
      400: "AIMusicAPI nije prihvatio parametre.",
      401: "Provjeri AIMUSICAPI_KEY.",
      403: "Provjeri kredite i pristup modelu Sonic.",
      429: "Pričekaj nekoliko sekundi prije sljedeće provjere.",
    }[e.status] ||
    "Provjera nije uspjela. Ponovno provjeri status bez novog generiranja."
  );
}

// Resolve public CDN addresses at connection time. Never forward the provider key.
const dispatcher = new Agent({
  connect: {
    lookup(host, opts, cb) {
      lookup(host, { ...opts, all: true }, (err, addresses) => {
        if (err) return cb(err);
        const safe = addresses.filter(
          (a) => ipaddr.process(a.address).range() === "unicast",
        );
        if (!safe.length) return cb(Error("Invalid CDN"));
        if (opts.all) return cb(null, safe);
        cb(null, safe[0].address, safe[0].family);
      });
    },
  },
});
async function save(config, destination, source) {
  const { s3 } = config;
  const head = await fetch(await s3.sign(destination, { method: "HEAD" }), {
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (head.ok) return;
  if (head.status !== 404) throw Error();
  const url = new URL(source);
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    isIP(url.hostname.replace(/[\[\]]/g, ""))
  )
    throw Error();
  const audio = await fetch(url, {
    dispatcher,
    redirect: "error",
    signal: AbortSignal.timeout(45000),
  });
  if (!audio.ok) throw Error();
  let length = 0;
  const chunks = [];
  for await (const chunk of audio.body) {
    length += chunk.length;
    if (length > 50000000) throw Error();
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);
  if (
    body.toString("ascii", 0, 3) !== "ID3" &&
    !(body[0] === 255 && (body[1] & 224) === 224)
  )
    throw Error();
  const uploaded = await fetch(
    await s3.sign(destination, {
      method: "PUT",
      body,
      headers: { "Content-Type": "audio/mpeg" },
    }),
    { redirect: "error", signal: AbortSignal.timeout(45000) },
  );
  if (!uploaded.ok) throw Error();
}

export async function sonic(b, run, send) {
  const config = storageConfig();
  const enabled = !!(
    config &&
    process.env.AIMUSICAPI_KEY?.trim() &&
    process.env.AIMUSICAPI_MODEL?.trim() === model
  );
  if (b.action === "sonic.history") {
    const songs = (
      await run(
        "SELECT id,title,stamp,state FROM sonicjobs ORDER BY stamp DESC LIMIT 50",
      )
    ).rows;
    return send({ enabled, songs });
  }
  if (!config)
    return send({ error: "Provjeri postavke Supabase Storage." }, 503);
  try {
    if (b.action === "sonic.credits" && enabled) {
      const json = await provider("get-credits");
      const d = json.data ?? json;
      const value =
        d.credits ??
        d.remaining_credits ??
        d.remainingCredits ??
        d.credits_left ??
        d.credits_remaining ??
        d.available_credits ??
        d.remaining ??
        d.balance ??
        d.credit ??
        d;
      if (
        !["number", "string"].includes(typeof value) ||
        !/^\d+(\.\d+)?$/.test(String(value))
      )
        return send(
          { error: "AIMusicAPI nije vratio prepoznatljivo stanje kredita." },
          502,
        );
      return send({ credits: Number(value) });
    }
    if (typeof b.id !== "string" || !uuid.test(b.id))
      return send({ error: "Neispravan zahtjev." }, 400);
    const object = (n) =>
      config.storage + "/songs/tracks/sonic-" + b.id + "-" + n + ".mp3";
    if (b.action === "sonic.create") {
      if (!enabled)
        return send(
          { error: "Provjeri AIMUSICAPI_KEY i AIMUSICAPI_MODEL." },
          503,
        );
      const { title, style, lyrics, voice, language } = b;
      if (
        b.confirmedCredits !== 14 ||
        typeof title !== "string" ||
        !title.trim() ||
        title.length > 80 ||
        typeof style !== "string" ||
        !style.trim() ||
        style.length > 400 ||
        typeof lyrics !== "string" ||
        lyrics.length > 5000 ||
        !["female", "male", "instrumental"].includes(voice) ||
        !["hr", "en"].includes(language) ||
        (voice === "instrumental" && lyrics.trim())
      )
        return send({ error: "Provjeri unos i potvrdi potrošnju." }, 400);
      const tags = [
        style.trim(),
        language === "hr" ? "Croatian" : "English",
        voice === "instrumental" ? "instrumental" : voice + " vocals",
      ].join(", ");
      const custom = !!lyrics.trim() || voice === "instrumental";
      // Claim the submission before charging. A retry of the same ID cannot create another task.
      const claimed = await run(
        "INSERT INTO sonicjobs(id,title,stamp,state) VALUES(?,?,?,'unknown') ON CONFLICT DO NOTHING",
        b.id,
        title.trim(),
        Date.now(),
      );
      if (!claimed.rowsAffected)
        return send(
          { error: "Zahtjev je već poslan. Provjeri povijest." },
          409,
        );
      try {
        const json = await provider("sonic/create", {
          mv: model,
          title: title.trim(),
          tags,
          custom_mode: custom,
          make_instrumental: voice === "instrumental",
          ...(custom ? { prompt: lyrics } : { gpt_description_prompt: tags }),
        });
        const task = json.task_id ?? json.data?.task_id ?? json.data?.taskId;
        if (typeof task !== "string" || !/^[-\w]{1,150}$/.test(task))
          throw Error();
        await run(
          "UPDATE sonicjobs SET task=?,state='queued' WHERE id=?",
          task,
          b.id,
        );
        return send({ id: b.id });
      } catch (e) {
        if ([400, 401, 403, 429].includes(e.status)) {
          await run("UPDATE sonicjobs SET state='failed' WHERE id=?", b.id);
          return send({ error: message(e) }, e.status);
        }
        return send(
          {
            error:
              "Ishod slanja nije poznat. Provjeri AIMusicAPI prije novog generiranja.",
          },
          502,
        );
      }
    }
    if (b.action !== "sonic.status") return send({}, 400);
    const row = (await run("SELECT state,task FROM sonicjobs WHERE id=?", b.id))
      .rows[0];
    if (!row) return send({}, 404);
    if (row.state === "queued") {
      if (!enabled)
        return send({ error: "Provjeri postavke AIMusicAPI." }, 503);
      const json = await provider("sonic/task/" + row.task);
      const d = json.data ?? json;
      const clips = Array.isArray(d) ? d : (d.clips ?? d.songs ?? d.data);
      const failed = (x) =>
        ["failed", "error", "cancelled"].includes(x?.status ?? x?.state);
      if (
        failed(json) ||
        failed(d) ||
        (Array.isArray(clips) && clips.some(failed))
      ) {
        await run(
          "UPDATE sonicjobs SET state='failed' WHERE id=? AND state='queued'",
          b.id,
        );
        return send({ state: "failed" });
      }
      if (
        !Array.isArray(clips) ||
        clips.length < 2 ||
        !clips
          .slice(0, 2)
          .every(
            (c) =>
              (c?.status ?? c?.state) === "succeeded" &&
              (c.audio_url || c.audioUrl),
          )
      )
        return send({ state: "queued" });
      try {
        for (const [i, c] of clips.slice(0, 2).entries())
          await save(config, object(i + 1), c.audio_url || c.audioUrl);
      } catch {
        return send(
          {
            error:
              "Snimke još nisu spremljene. Klikni Provjeri status za ponovni prijenos bez novog generiranja.",
          },
          502,
        );
      }
      await run("UPDATE sonicjobs SET state='ready' WHERE id=?", b.id);
    } else if (row.state !== "ready") return send({ state: row.state });
    const tracks = [];
    for (const n of [1, 2]) {
      const sign = async (extra = "") =>
        (
          await config.s3.sign(object(n) + "?X-Amz-Expires=900" + extra, {
            aws: { signQuery: true },
          })
        ).url;
      tracks.push({
        url: await sign(),
        download: await sign("&response-content-disposition=attachment"),
      });
    }
    return send({ state: "ready", tracks });
  } catch (e) {
    return send({ error: message(e) }, 502);
  }
}
