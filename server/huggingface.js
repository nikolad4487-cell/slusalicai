import { AwsClient } from "aws4fetch";

export function hfConfig() {
  const storage = storageConfig();
  const token = process.env.HF_TOKEN?.trim();
  return storage && token ? { ...storage, token, hf: true } : null;
}
export function storageConfig() {
  const {
    STORAGE_ENDPOINT,
    STORAGE_REGION,
    STORAGE_ACCESS_KEY_ID,
    STORAGE_SECRET_ACCESS_KEY,
  } = process.env;
  if (
    !STORAGE_REGION ||
    !STORAGE_ACCESS_KEY_ID ||
    !STORAGE_SECRET_ACCESS_KEY ||
    !/^https:\/\/[a-z0-9-]+(?:\.storage)?\.supabase\.co\/storage\/v1\/s3\/?$/.test(
      STORAGE_ENDPOINT,
    )
  )
    return null;
  return {
    storage: STORAGE_ENDPOINT.replace(/\/$/, ""),
    s3: new AwsClient({
      service: "s3",
      region: STORAGE_REGION,
      accessKeyId: STORAGE_ACCESS_KEY_ID,
      secretAccessKey: STORAGE_SECRET_ACCESS_KEY,
      retries: 0,
    }),
  };
}

// ACE-Music/Ace-Step-v1.5 generation_wrapper. Pass State 40 explicitly for older Gradio REST handlers.
export function inputs(b) {
  const instrumental = b.voice === "instrumental";
  const custom = instrumental || Boolean(b.lyrics.trim());
  const lang = instrumental ? "unknown" : b.language;
  const prompt = [
    b.genre,
    instrumental ? "instrumental, no vocals" : b.voice + " vocals",
    b.prompt,
  ].join(", ");
  return [
    "acestep-v15-xl-turbo",
    custom ? "custom" : "simple",
    custom ? "" : prompt,
    lang,
    prompt,
    instrumental ? "[Instrumental]" : b.lyrics,
    0,
    "",
    "",
    lang,
    8,
    7,
    true,
    "-1",
    null,
    b.duration,
    1,
    null,
    "",
    0,
    -1,
    "Fill the audio semantic mask based on the given conditions:",
    1,
    "text2music",
    false,
    0,
    1,
    3,
    "ode",
    "",
    "mp3",
    0.85,
    !custom, // Thinking is optional when the administrator supplies lyrics.
    2,
    0,
    0.9,
    "NO USER INPUT",
    !custom,
    !custom,
    !custom,
    null,
    false,
    true,
    false,
    false,
    0.5,
    8,
    "woodwinds",
    [],
    false,
  ];
}

const reasons = {
  hidden: "Space nije poslao detalje pogreške. Pokreni provjeru veze.",
  gpu: "Space je prijavio problem s dodjelom GPU-a.",
  file: "Space je prijavio pogrešku audio datoteke.",
  type: "Space je prijavio pogrešku vrste ulaznog podatka.",
  quota:
    "Hugging Face prijavio je ograničenje kvote. Provjeri preostalo GPU vrijeme na svom računu.",
  busy: "GPU ili red čekanja trenutačno je zauzet.",
  input: "Gradio je prijavio problem s ulaznim parametrima.",
  auth: "Hugging Face odbio je pristup. Provjeri HF_TOKEN i dopuštenja.",
  memory: "GPU nema dovoljno memorije. Pokušaj s kraćim trajanjem.",
  timeout: "Isteklo je vrijeme obrade na Hugging Faceu.",
  model: "Space prijavljuje da model nije učitan ili inicijaliziran.",
  lm: "ACE-Step prijavio je pogrešku jezičnog modela.",
  duration: "Space je odbio zadano trajanje pjesme.",
  missing: "Space je završio bez snimke i bez objašnjenja u statusu.",
  reported:
    "Space je prijavio neuspjeh generiranja bez prepoznatljivog razloga.",
  noOutput: "ACE-Step je prijavio da nije izradio snimku.",
  noLink: "Gradio je poslao podatke o datoteci bez dostupne poveznice.",
  unrecognized: "Gradio je vratio neočekivan oblik rezultata.",
  empty: "ACE-Step nije vratio dostupnu audio datoteku.",
  tooLarge: "Snimka prelazi ograničenje od 50 MB za pohranu.",
  invalidAudio:
    "Space je vratio datoteku bez prepoznatljivog MP3, WAV ili FLAC sadržaja.",
  error: "Hugging Face vratio je pogrešku bez prepoznatljivog uzroka.",
};
export function failureReason(code) {
  return Object.hasOwn(reasons, code)
    ? reasons[code]
    : "Uzrok prethodnog neuspjeha nije spremljen.";
}
function failure(data, fallback) {
  // Never forward raw Space messages, which may contain prompts or secrets.
  if (!data || (typeof data === "object" && !Object.values(data).some(Boolean)))
    return {
      state: "failed",
      code: fallback === "error" ? "hidden" : fallback,
    };
  const text = JSON.stringify(data);
  const code =
    [
      ["quota", /quota|rate limit|too many requests/i],
      [
        "model",
        /not (?:yet )?(initialized|loaded)|failed to (load|initialize) (?:the )?model/i,
      ],
      [
        "lm",
        /(?:llm|language model|lm generation).{0,32}(?:error|failed|unavailable)/i,
      ],
      ["duration", /invalid (?:audio )?duration|duration (?:must|should) be/i],
      [
        "noOutput",
        /no (?:generated )?audio (?:was |files? )?(?:generated|returned|produced|found)/i,
      ],
      ["memory", /out of memory/i],
      ["auth", /unauthori[sz]ed|forbidden|invalid token/i],
      ["input", /input values|arguments?|validation error|parameters?/i],
      ["timeout", /timeout|timed out|duration exceeded/i],
      ["type", /TypeError|NoneType|cannot unpack/i],
      ["file", /FileNotFound|audio file|ffmpeg/i],
      ["gpu", /zero.?gpu|cuda|gpu allocation/i],
      ["busy", /queue is full|no gpu.*available|gpu.*busy/i],
    ].find(([, pattern]) => pattern.test(text))?.[0] ?? fallback;
  return { state: "failed", code };
}
// Keep only file references from Gradio outputs. Never follow URLs from status text.
function audioFile(data) {
  let fallback;
  function find(value, depth = 0) {
    if (depth > 6 || !value) return;
    if (Array.isArray(value)) {
      for (const entry of value) {
        const found = find(entry, depth + 1);
        if (found) return found;
      }
      return;
    }
    if (typeof value === "object") {
      for (const key of ["value", "files", "audio", "file"]) {
        const found = find(value[key], depth + 1);
        if (found) return found;
      }
    }
    const path = typeof value === "string" ? value : value.path;
    const url =
      value.url ||
      (typeof path === "string" && path.startsWith("/tmp/")
        ? "/gradio_api/file=" + path
        : path);
    if (
      typeof url !== "string" ||
      !/^(?:https:\/\/[^/]+)?\/(?:gradio_api\/)?file=/.test(url)
    )
      return;
    const names = [value.orig_name, path, url].filter(
      (n) => typeof n === "string",
    );
    if (
      names.some((n) => /\.mp3(?:[?#]|$)/i.test(n)) ||
      value.mime_type === "audio/mpeg"
    )
      return url;
    if (
      names.some((n) => /\.(?:wav|flac)(?:[?#]|$)/i.test(n)) ||
      /^audio\//.test(value.mime_type) ||
      !/\.[a-z0-9]{1,6}$/i.test(url.split(/[?#]/)[0].split("/").pop())
    )
      fallback ??= url;
  }
  return find(data.slice(0, 9)) || fallback;
}

function statusFailure(data) {
  const messages = [data[10], data[9]]
    .map((v) => v?.value ?? v)
    .filter((v) => typeof v === "string" && v.trim());
  for (const message of messages) {
    if (
      /❌|input values|arguments?|timed out|timeout|error|fail|quota|exceeded|not initialized|not loaded|no audio|invalid|unavailable|forbidden|unauthorized|out of memory/i.test(
        message,
      )
    )
      return failure(message, "reported");
  }
}
export async function result(stream) {
  let pending = "",
    event = "",
    lastFile,
    lastFailure,
    sawFile = false,
    sawStatus = false;
  for await (const chunk of stream.pipeThrough(new TextDecoderStream())) {
    pending += chunk;
    if (pending.length > 2000000) throw Error();
    const lines = pending.split("\n");
    pending = lines.pop();
    for (const line of lines) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      if (!line.startsWith("data:") || event === "heartbeat") continue;
      const data = JSON.parse(line.slice(5));
      if (event === "error") return failure(data, "error");
      if (event === "generating" || event === "complete") {
        const outputs = Array.isArray(data) ? data : data?.data;
        if (!Array.isArray(outputs)) {
          if (event === "complete")
            return lastFile
              ? { file: lastFile }
              : failure(data?.error, "unrecognized");
          continue;
        }
        lastFile = audioFile(outputs) || lastFile;
        lastFailure = statusFailure(outputs) || lastFailure;
        sawFile ||= outputs
          .slice(0, 9)
          .some((v) =>
            Boolean(
              v?.url ||
              v?.path ||
              v?.value?.path ||
              v?.value?.orig_name ||
              v?.orig_name,
            ),
          );
        sawStatus ||= [outputs[9], outputs[10]].some(
          (v) =>
            typeof (v?.value ?? v) === "string" &&
            (v?.value ?? v).trim().length > 0,
        );
        if (event === "complete") {
          if (lastFile) return { file: lastFile };
          return (
            lastFailure || {
              state: "failed",
              code: sawFile ? "noLink" : sawStatus ? "empty" : "missing",
            }
          );
        }
      }
    }
  }
  throw Error();
}

async function space(headers) {
  const response = await fetch(
    "https://huggingface.co/api/spaces/ACE-Music/Ace-Step-v1.5",
    { headers, redirect: "error", signal: AbortSignal.timeout(12000) },
  );
  if (!response.ok) throw Error();
  const { host, runtime } = await response.json();
  if (!/^https:\/\/ace-music-ace-step-v1-?5\.hf\.space$/.test(host))
    throw Error();
  return { host, stage: runtime?.stage };
}

function layout(config, values) {
  const fn = config.dependencies?.find(
    (d) => d.api_name === "generation_wrapper",
  );
  if (!fn) return { issue: "Nedostaje generation_wrapper." };
  const ids = fn.inputs;
  const components = new Map(config.components.map((c) => [c.id, c]));
  // Gradio 6.2 REST validates the full positional list, including skip_api blocks.
  const exposed = values.filter((_, index) => index !== 40);
  let index = 0;
  const data = ids.map((id) => {
    const c = components.get(id);
    return c?.skip_api || c?.type === "state" ? null : exposed[index++];
  });
  if (index !== exposed.length)
    return {
      issue:
        "Broj javnih polja: " +
        index +
        " od " +
        ids.length +
        " (očekivano 49).",
    };
  const issues = [];
  ids.forEach((id, i) => {
    const component = components.get(id);
    if (!component) {
      issues.push(i + " (nepoznato polje)");
      return;
    }
    const { minimum, maximum, choices } = component.props ?? {};
    const value = data[i];
    if (
      typeof value === "number" &&
      ((typeof minimum === "number" && value < minimum) ||
        (typeof maximum === "number" && value > maximum))
    )
      issues.push(
        i + " (raspon " + (minimum ?? "…") + "–" + (maximum ?? "…") + ")",
      );
    if (
      typeof value === "string" &&
      value &&
      Array.isArray(choices) &&
      choices.length &&
      !choices.some((c) => (Array.isArray(c) ? c[1] : c) === value)
    )
      issues.push(i + " (izbor)");
  });

  return {
    data,
    summary: ids.length + " polja, javnih " + index,
    issue: issues.length ? "Provjeri polja " + issues.join(", ") : "",
  };
}

async function schema(host, headers) {
  const response = await fetch(host + "/config", {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error();
  return response.json();
}

export async function diagnose({ token, s3, storage }) {
  const headers = { Authorization: "Bearer " + token };
  const checks = [];
  async function check(name, run) {
    try {
      checks.push(name + " · " + (await run()));
    } catch {
      checks.push(name + " · provjera nije uspjela");
    }
  }
  await check("HF token", async () => {
    const r = await fetch("https://huggingface.co/api/whoami-v2", {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    return r.ok ? "OK" : "HTTP " + r.status;
  });
  await check("Space", async () => {
    const { host, stage } = await space(headers);
    const config = await schema(host, headers);
    const sample = inputs({
      voice: "female",
      language: "hr",
      lyrics: "Test",
      duration: 30,
      genre: "Pop",
      prompt: "Test",
    });
    const info = layout(config, sample);
    return [
      stage,
      "Gradio " + (config.version ?? "?"),
      info.summary,
      info.issue || "parametri testa odgovaraju",
      config.show_error === false ? "detalji pogrešaka skriveni" : "",
    ]
      .filter(Boolean)
      .join(" · ");
  });
  await check("Supabase songs", async () => {
    const req = await s3.sign(storage + "/songs", { method: "HEAD" });
    const r = await fetch(req, {
      signal: AbortSignal.timeout(10000),
      redirect: "error",
    });
    return r.ok ? "OK (pristup spremniku)" : "HTTP " + r.status;
  });
  return { checks };
}

export async function hfRemote(config, b) {
  const { s3, storage, token } = config;
  let format = b.format;
  const object = () => storage + "/songs/tracks/" + b.id + "." + format;
  const headers = { Authorization: "Bearer " + token };
  const get = (url, options = {}, ms = 15000) =>
    fetch(url, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(ms),
    });
  const signed = async (method, opts = {}) =>
    get(await s3.sign(object(), { method, ...opts }), {}, 30000);
  async function links() {
    const sign = async (extra = "") =>
      (
        await s3.sign(object() + "?X-Amz-Expires=900" + extra, {
          aws: { signQuery: true },
        })
      ).url;
    return {
      state: "ready",
      format,
      url: await sign(),
      download: await sign("&response-content-disposition=attachment"),
    };
  }
  const head = await signed("HEAD");
  if (b.action === "status" && head.ok) return links();
  if (head.status !== 404) throw Error();
  if (b.action === "status" && b.state !== "queued")
    return { state: "unknown" };
  const { host } = await space(headers);
  const api = host + "/gradio_api/call/generation_wrapper";
  if (b.action === "generate") {
    const values = inputs(b);
    const configData = await schema(host, headers).catch(() => null);
    const data = configData ? layout(configData, values).data : values;
    if (!data) throw Error();
    const response = await get(api, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ data }),
    });
    if (!response.ok) throw Error();
    const { event_id } = await response.json();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(event_id ?? "")) throw Error();
    return { job: "hf:" + event_id };
  }
  const response = await get(api + "/" + b.job.slice(3), { headers }, 170000);
  if (!response.ok) throw Error();
  const outcome = await result(response.body);
  if (!outcome.file) return outcome;
  const file = outcome.file;
  const url = new URL(file, host);
  if (url.origin !== host || !/^\/(gradio_api\/)?file=/.test(url.pathname))
    throw Error();
  const audio = await get(url, { headers }, 30000);
  if (
    !audio.ok ||
    !/^(audio\/|application\/octet-stream)/i.test(
      audio.headers.get("content-type") || "",
    )
  )
    throw Error();
  const chunks = [];
  let size = 0;
  for await (const chunk of audio.body) {
    size += chunk.length;
    if (size > 50_000_000) return { state: "failed", code: "tooLarge" };
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);
  const marker = body.toString("ascii", 0, 4);
  if (marker === "RIFF" && body.toString("ascii", 8, 12) === "WAVE")
    format = "wav";
  else if (marker === "fLaC") format = "flac";
  else if (
    marker.startsWith("ID3") ||
    (body[0] === 255 && (body[1] & 0xe0) === 0xe0)
  )
    format = "mp3";
  else return { state: "failed", code: "invalidAudio" };
  const put = await signed("PUT", {
    body,
    headers: {
      "Content-Type": format === "mp3" ? "audio/mpeg" : "audio/" + format,
    },
  });
  if (!put.ok) throw Error();
  return links();
}
