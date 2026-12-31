import { AwsClient } from "aws4fetch";

export function hfConfig() {
  const {
    HF_TOKEN,
    STORAGE_ENDPOINT,
    STORAGE_REGION,
    STORAGE_ACCESS_KEY_ID,
    STORAGE_SECRET_ACCESS_KEY,
  } = process.env;
  if (
    !HF_TOKEN?.trim() ||
    !STORAGE_REGION ||
    !STORAGE_ACCESS_KEY_ID ||
    !STORAGE_SECRET_ACCESS_KEY ||
    !/^https:\/\/[a-z0-9-]+(?:\.storage)?\.supabase\.co\/storage\/v1\/s3\/?$/.test(
      STORAGE_ENDPOINT,
    )
  )
    return null;
  return {
    hf: true,
    token: HF_TOKEN.trim(),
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
    true,
    2,
    0,
    0.9,
    "NO USER INPUT",
    true,
    true,
    true,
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
  quota:
    "Hugging Face prijavio je ograničenje kvote. Provjeri preostalo GPU vrijeme na svom računu.",
  busy: "GPU ili red čekanja trenutačno je zauzet.",
  input: "Gradio je prijavio problem s ulaznim parametrima.",
  auth: "Hugging Face odbio je pristup. Provjeri HF_TOKEN i dopuštenja.",
  memory: "GPU nema dovoljno memorije. Pokušaj s kraćim trajanjem.",
  timeout: "Isteklo je vrijeme obrade na Hugging Faceu.",
  empty: "ACE-Step završio je bez dostupne MP3 snimke.",
  error: "Hugging Face vratio je pogrešku bez prepoznatljivog uzroka.",
};
export function failureReason(code) {
  return Object.hasOwn(reasons, code)
    ? reasons[code]
    : "Uzrok prethodnog neuspjeha nije spremljen.";
}
function failure(data, fallback) {
  // Never forward raw Space messages, which may contain prompts or secrets.
  const text = JSON.stringify(data);
  const code =
    [
      ["quota", /quota|rate limit|too many requests/i],
      ["memory", /out of memory/i],
      ["auth", /unauthori[sz]ed|forbidden|invalid token/i],
      ["input", /input values|arguments?|validation error|parameters?/i],
      ["timeout", /timeout|timed out|duration exceeded/i],
      ["busy", /queue is full|no gpu.*available|gpu.*busy/i],
    ].find(([, pattern]) => pattern.test(text))?.[0] ?? fallback;
  return { state: "failed", code };
}
function audioFile(data) {
  if (!Array.isArray(data)) return null;
  const extras = data[8]?.value ?? data[8];
  for (const entry of [
    ...data.slice(0, 8),
    ...(Array.isArray(extras) ? extras : []),
  ]) {
    const value = entry?.value ?? entry;
    const url = value?.url ?? (typeof value === "string" ? value : null);
    if (url && /\.mp3(?:[?#]|$)/i.test(url)) return url;
    if (value?.path?.startsWith("/tmp/") && /\.mp3$/i.test(value.path))
      return "/gradio_api/file=" + value.path;
  }
}
export async function result(stream) {
  let pending = "",
    event = "",
    lastFile;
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
        lastFile = audioFile(data) || lastFile;
        if (event === "complete")
          return lastFile
            ? { file: lastFile }
            : failure(data?.[10] ?? data?.error, "empty");
      }
    }
  }
  throw Error();
}

export async function hfRemote(config, b) {
  const { s3, storage, token } = config;
  const object = storage + "/songs/tracks/" + b.id + ".mp3";
  const headers = { Authorization: "Bearer " + token };
  const get = (url, options = {}, ms = 15000) =>
    fetch(url, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(ms),
    });
  const signed = async (method, opts = {}) =>
    get(await s3.sign(object, { method, ...opts }), {}, 30000);
  async function links() {
    const sign = async (extra = "") =>
      (
        await s3.sign(object + "?X-Amz-Expires=900" + extra, {
          aws: { signQuery: true },
        })
      ).url;
    return {
      state: "ready",
      url: await sign(),
      download: await sign("&response-content-disposition=attachment"),
    };
  }
  const head = await signed("HEAD");
  if (b.action === "status" && head.ok) return links();
  if (head.status !== 404) throw Error();
  if (b.action === "status" && b.state !== "queued")
    return { state: "unknown" };
  const meta = await get(
    "https://huggingface.co/api/spaces/ACE-Music/Ace-Step-v1.5",
    { headers },
  );
  if (!meta.ok) throw Error();
  const host = (await meta.json()).host;
  if (!/^https:\/\/ace-music-ace-step-v1-?5\.hf\.space$/.test(host))
    throw Error();
  const api = host + "/gradio_api/call/generation_wrapper";
  if (b.action === "generate") {
    const response = await get(api, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ data: inputs(b) }),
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
    if (size > 50_000_000) throw Error();
    chunks.push(chunk);
  }
  if (!size) throw Error();
  const put = await signed("PUT", {
    body: Buffer.concat(chunks),
    headers: { "Content-Type": "audio/mpeg" },
  });
  if (!put.ok) throw Error();
  return links();
}
