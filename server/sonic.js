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
  constructor(status, details) {
    super();
    this.status = status;
    // Provider errors can echo lyrics, signed URLs and credentials. Only expose known fields.
    if ([400, 422].includes(status)) {
      const problem =
        details?.error ??
        details?.detail ??
        details?.errors ??
        details?.message ??
        details;
      const text = JSON.stringify(problem ?? "").replace(/https?:[^" ]+/g, "");
      const fields = {
        mv: "model Sonic v6.1",
        url: "poveznica na izvornu snimku",
        audio_weight: "utjecaj izvornika",
        weirdness_constraint: "odstupanje od izvornika",
        vocal_gender: "vokal",
        duration: "trajanje",
        prompt: "stihovi",
        lyrics: "stihovi",
        tags: "opis zvuka",
        title: "naslov",
        custom_mode: "način rada",
        make_instrumental: "instrumental",
        gpt_description_prompt: "opis pjesme",
      };
      const key = Object.keys(fields).find((k) =>
        new RegExp("\\b" + k + "\\b", "i").test(text),
      );
      const prefix = "AIMusicAPI (" + status + ") · ";
      if (/insufficient credit|not enough credit/i.test(text))
        this.detail = prefix + "Nema dovoljno kredita.";
      else if (/copyright|moderation|blocked content/i.test(text))
        this.detail = prefix + "Servis je odbio sadržaj.";
      else if (
        /failed to (fetch|download|upload)|invalid audio|cannot download/i.test(
          text,
        )
      )
        this.detail =
          prefix + "Servis nije uspio preuzeti ili obraditi izvornu snimku.";
      else if (key)
        this.detail =
          prefix + "Provjeri polje " + key + " (" + fields[key] + ").";
      else
        this.detail =
          prefix + "Servis je odbio zahtjev bez prepoznatljivog naziva polja.";
    }
  }
}
const validTask = (value) =>
  typeof value === "string" &&
  /^[-\w]{1,150}$/.test(value) &&
  !/^(null|undefined)$/i.test(value);
function taskId(json) {
  return [
    json?.steps?.cover?.task_id,
    json?.data?.steps?.cover?.task_id,
    json?.task_id,
    json?.taskId,
    json?.data?.task_id,
    json?.data?.taskId,
  ].find(validTask);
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
    signal: AbortSignal.timeout(body ? 150000 : 25000),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ProviderError(res.status, json);
  if (!json) throw Error();
  if (Number(json.code) >= 400)
    throw new ProviderError(Number(json.code), json);
  return json;
}
function message(e) {
  if (e.detail) return e.detail;
  return (
    {
      400: "AIMusicAPI nije prihvatio parametre.",
      401: "Provjeri AIMUSICAPI_KEY.",
      404: "Zadatak nije pronađen. Provjeri task_id kod podrške AIMusicAPI.",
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
function audioURL(source) {
  const url = new URL(source);
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    isIP(url.hostname.replace(/[\[\]]/g, ""))
  )
    throw Error();
  return url;
}

async function sourceClip(task, version) {
  const json = await provider("sonic/task/" + task);
  const d = json.data ?? json;
  const clips = Array.isArray(d) ? d : (d.clips ?? d.songs ?? d.data);
  return clips?.[version - 1];
}

async function save(config, destination, source) {
  const { s3 } = config;
  const head = await fetch(await s3.sign(destination, { method: "HEAD" }), {
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (head.ok) return;
  if (head.status !== 404) throw Error();
  const url = audioURL(source);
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
    const count = Number.isInteger(b.count)
      ? Math.max(50, Math.min(5000, b.count))
      : 50;
    const songs = (
      await run(
        "SELECT id,title,stamp,state FROM sonicjobs ORDER BY stamp DESC LIMIT ?",
        count + 1,
      )
    ).rows;
    return send({
      enabled,
      songs: songs.slice(0, count).map((s) => ({
        ...s,
        state:
          s.state === "coverQueued"
            ? "queued"
            : s.state === "coverSingle"
              ? "ready"
              : s.state,
      })),
      more: songs.length > count,
    });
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
    const checking = b.action === "sonic.checkCover";
    const covering = checking || b.action === "sonic.cover";
    if (b.action === "sonic.source") {
      const row = (
        await run(
          "SELECT task FROM sonicjobs WHERE id=? AND state IN ('ready','coverSingle')",
          b.id,
        )
      ).rows[0];
      if (!enabled || !row?.task || ![1, 2].includes(b.version))
        return send({}, 404);
      const clip = await sourceClip(row.task, b.version);
      const tags = clip?.metadata?.tags ?? clip?.tags;
      const prompt = clip?.metadata?.prompt ?? clip?.lyrics ?? clip?.prompt;
      return send({
        duration: Number(clip?.duration) || undefined,
        style: typeof tags === "string" ? tags.slice(0, 850) : "",
        lyrics:
          typeof prompt === "string" && prompt.length <= 5000 ? prompt : "",
      });
    }
    if (b.action === "sonic.create" || covering) {
      if (!enabled)
        return send(
          { error: "Provjeri AIMUSICAPI_KEY i AIMUSICAPI_MODEL." },
          503,
        );
      const { title, style, lyrics, voice, language } = b;
      if (
        (!checking && b.confirmedCredits !== 14) ||
        typeof title !== "string" ||
        !title.trim() ||
        title.length > 80 ||
        typeof style !== "string" ||
        !style.trim() ||
        style.length > (covering ? 850 : 400) ||
        typeof lyrics !== "string" ||
        lyrics.length > 5000 ||
        !["female", "male", "instrumental"].includes(voice) ||
        !["hr", "en"].includes(language) ||
        (voice === "instrumental" && lyrics.trim())
      )
        return send({ error: "Provjeri unos i potvrdi potrošnju." }, 400);
      let reference;
      if (covering) {
        if (
          (b.duration !== undefined &&
            (!Number.isInteger(b.duration) ||
              b.duration < 10 ||
              b.duration > 360)) ||
          !lyrics.trim() ||
          voice === "instrumental" ||
          typeof b.sourceId !== "string" ||
          !uuid.test(b.sourceId) ||
          b.sourceId === b.id ||
          ![1, 2].includes(b.version)
        )
          return send(
            { error: "Odaberi izvornu verziju i unesi novi tekst." },
            400,
          );
        const original = (
          await run(
            "SELECT id,state,task FROM sonicjobs WHERE id=? AND state IN ('ready','coverSingle')",
            b.sourceId,
          )
        ).rows[0];
        if (
          !original?.task ||
          (original.state === "coverSingle" && b.version !== 1)
        )
          return send({ error: "Izvorna pjesma nije dostupna." }, 404);
        // Reuse only the final URL from this admin's saved job, never a browser URL.
        const clip = await sourceClip(original.task, b.version).catch((e) => {
          if (e.status === 404) return null;
          throw e;
        });
        if (Number(clip?.duration) > 480)
          return send(
            { error: "Izvor je dulji od 8 minuta. Cover nije poslan." },
            400,
          );
        const source = clip?.audio_url || clip?.audioUrl;
        if (!source || (clip.status ?? clip.state) !== "succeeded")
          return send(
            {
              error:
                "AIMusicAPI više ne vraća završnu snimku te verzije. Kopija u Supabaseu ostaje dostupna. Cover nije poslan.",
            },
            409,
          );
        reference = audioURL(source).href;
        const probe = await fetch(reference, {
          dispatcher,
          headers: { Range: "bytes=0-15" },
          redirect: "error",
          signal: AbortSignal.timeout(10000),
        }).catch(() => null);
        const reader = probe?.body?.getReader();
        const bytes = [];
        if (reader)
          try {
            while (probe.ok && bytes.length < 3) {
              const { done, value } = await reader.read();
              if (done) break;
              bytes.push(...value.subarray(0, 3));
            }
          } finally {
            await reader.cancel();
          }
        if (
          !probe?.ok ||
          !(
            Buffer.from(bytes).toString("ascii", 0, 3) === "ID3" ||
            (bytes[0] === 255 && (bytes[1] & 224) === 224)
          )
        )
          return send(
            {
              error:
                "Izvorna poveznica AIMusicAPI-ja nije vratila čitljiv MP3. Cover nije poslan.",
            },
            409,
          );
      }
      const tags = [
        ...(covering
          ? [
              "Keep original BPM, rhythm, melody, arrangement, key and vocal phrasing. Change lyrics only.",
            ]
          : []),
        style.trim(),
        language === "hr" ? "Croatian" : "English",
        voice === "instrumental" ? "instrumental" : voice + " vocals",
      ].join(", ");
      if (checking)
        return send({
          message:
            "Provjera prošla. Izvorni Sonic MP3 je dostupan, stihovi imaju " +
            lyrics.length +
            "/5000 znakova, a opis s uputama " +
            tags.length +
            "/1000. Generiranje nije pokrenuto.",
        });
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
      let task;
      try {
        // Separate the lookup and paid request on the standard plan.
        if (covering) await new Promise((resolve) => setTimeout(resolve, 3100));
        const json = await provider(
          covering ? "sonic/upload-cover" : "sonic/create",
          {
            ...(covering
              ? {
                  url: reference,
                  audio_weight: 0.95,
                  weirdness_constraint: 0.1,
                  vocal_gender: voice === "female" ? "f" : "m",
                  duration: b.duration,
                }
              : {}),
            mv: covering ? "chirp-v6.1" : model,
            title: title.trim(),
            tags,
            custom_mode: custom,
            make_instrumental: voice === "instrumental",
            ...(custom ? { prompt: lyrics } : { gpt_description_prompt: tags }),
          },
        );
        task = taskId(json);
        if (!task) throw Error("missingTask");
        await run(
          "UPDATE sonicjobs SET task=?,state=? WHERE id=?",
          task,
          covering ? "coverQueued" : "queued",
          b.id,
        );
        return send({ id: b.id });
      } catch (e) {
        if (task)
          return send(
            {
              error:
                "Servis je prihvatio zahtjev, ali spremanje nije potvrđeno. Sačuvaj task_id za oporavak: " +
                task,
            },
            502,
          );
        if ([400, 401, 403, 422, 429].includes(e.status)) {
          await run("UPDATE sonicjobs SET state='failed' WHERE id=?", b.id);
          return send({ error: message(e) }, e.status);
        }
        return send(
          {
            error:
              (e.name === "TimeoutError"
                ? "Isteklo je čekanje odgovora."
                : e.message === "missingTask"
                  ? "U odgovoru nedostaje task_id."
                  : e.status
                    ? "AIMusicAPI HTTP " + e.status + "."
                    : "Nije potvrđen odgovor servisa.") +
              " Ne šalji ponovno. U povijesti odaberi oporavak zadatka.",
          },
          502,
        );
      }
    }
    const recovering = b.action === "sonic.recover";
    if (!recovering && b.action !== "sonic.status") return send({}, 400);
    const row = (await run("SELECT state,task FROM sonicjobs WHERE id=?", b.id))
      .rows[0];
    if (!row) return send({}, 404);
    let recovered;
    if (recovering) {
      if (!enabled || !validTask(b.task))
        return send({ error: "Provjeri task_id." }, 400);
      if (row.state !== "unknown" || row.task)
        return send({ error: "Ovaj zapis već ima poznat ishod." }, 409);
      if (
        (await run("SELECT id FROM sonicjobs WHERE task=?", b.task)).rows.length
      )
        return send({ error: "Taj zadatak već postoji u povijesti." }, 409);
      // Recovery only reads an existing task, never submits a generation.
      recovered = await provider("sonic/task/" + b.task);
      const data = recovered.data ?? recovered;
      const clips = Array.isArray(data)
        ? data
        : (data.clips ?? data.songs ?? data.data);
      const hasResult =
        Array.isArray(clips) &&
        clips.some((c) =>
          ["running", "pending", "succeeded"].includes(c?.state ?? c?.status),
        );
      if (
        !hasResult &&
        !["pending", "running"].includes(data.state ?? data.status)
      )
        return send(
          {
            error:
              "Nije pronađen aktivan ili dovršen zadatak. Provjeri task_id kod podrške.",
          },
          409,
        );
      const saved = await run(
        "UPDATE sonicjobs SET task=?, state='coverQueued' WHERE id=? AND state='unknown' AND task IS NULL",
        b.task,
        b.id,
      );
      if (!saved.rowsAffected) return send({ error: "Osvježi povijest." }, 409);
      row.state = "coverQueued";
      row.task = b.task;
    }
    const isCover = row.state === "coverQueued";
    let single = row.state === "coverSingle";
    if (row.state === "queued" || isCover) {
      if (!enabled)
        return send({ error: "Provjeri postavke AIMusicAPI." }, 503);
      const json = recovered ?? (await provider("sonic/task/" + row.task));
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
          "UPDATE sonicjobs SET state='failed' WHERE id=? AND state IN ('queued','coverQueued')",
          b.id,
        );
        return send({ state: "failed" });
      }
      if (
        !Array.isArray(clips) ||
        clips.length < (isCover ? 1 : 2) ||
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
      single = isCover && clips.length === 1;
      await run(
        "UPDATE sonicjobs SET state=? WHERE id=?",
        single ? "coverSingle" : "ready",
        b.id,
      );
    } else if (!single && row.state !== "ready")
      return send({ state: row.state });
    const tracks = [];
    for (const n of single ? [1] : [1, 2]) {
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
