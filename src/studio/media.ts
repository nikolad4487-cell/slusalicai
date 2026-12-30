export type Cue = { start: number; end: number; text: string };
export function normalize(audio: AudioBuffer, rate: number) {
  const ctx = new OfflineAudioContext(
    1,
    Math.ceil(audio.duration * rate),
    rate,
  );
  const src = ctx.createBufferSource();
  src.buffer = audio;
  src.connect(ctx.destination);
  src.start();
  return ctx.startRendering().then((b) => b.getChannelData(0));
}
export function wav(samples: Float32Array) {
  const buf = new ArrayBuffer(44 + samples.length * 2),
    v = new DataView(buf);
  const text = (n: number, s: string) =>
    [...s].forEach((ch, i) => v.setUint8(n + i, ch.charCodeAt(0)));
  text(0, "RIFF");
  v.setUint32(4, buf.byteLength - 8, true);
  text(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 24000, true);
  v.setUint32(28, 48000, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, "data");
  v.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) =>
    v.setInt16(44 + 2 * i, Math.max(-1, Math.min(1, s)) * 32767, true),
  );
  return new Blob([buf], { type: "audio/wav" });
}
function stamp(t: number) {
  const ms = Math.round(t * 1000);
  return (
    [
      Math.floor(ms / 3600000),
      Math.floor(ms / 60000) % 60,
      Math.floor(ms / 1000) % 60,
    ]
      .map((n) => String(n).padStart(2, "0"))
      .join(":") +
    "," +
    String(ms % 1000).padStart(3, "0")
  );
}
export function srt(cues: Cue[]) {
  return new Blob(
    [
      cues
        .map((c, i) =>
          [i + 1, stamp(c.start) + " --> " + stamp(c.end), c.text + "\n"].join(
            "\n",
          ),
        )
        .join("\n"),
    ],
    { type: "text/plain;charset=utf-8" },
  );
}
export function save(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
export function draw(
  canvas: HTMLCanvasElement,
  title: string,
  cues: Cue[],
  time: number,
  duration: number,
) {
  const c = canvas.getContext("2d")!,
    w = canvas.width,
    h = canvas.height;
  const g = c.createRadialGradient(w * 0.84, 0, 0, w * 0.84, 0, w * 0.91);
  g.addColorStop(0, "#ce4818");
  g.addColorStop(0.52, "#462021");
  g.addColorStop(1, "#141116");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#ffffff19";
  for (let i = 0; i < 64; i++) {
    const y =
      35 + Math.abs(Math.sin(i * 0.68 + time * 0.6) * Math.sin(i * 0.17)) * 135;
    c.fillRect(20 * i, h / 2 - y, 10, y * 2);
  }
  c.fillStyle = "#ff8758";
  c.font = "bold 28px sans-serif";
  c.textAlign = "left";
  c.fillText("SLUŠALICA AI", 65, 72);
  c.fillStyle = "#fff";
  c.textAlign = "right";
  c.fillText(title, w - 65, 72, w * 0.55);
  const active = cues.find((cue) => cue.start <= time && cue.end > time);
  const text = active?.text || title;
  c.textAlign = "center";
  c.font = "bold 61px sans-serif";
  const lines: string[] = [];
  for (const word of text.split(/\s+/)) {
    const i = lines.length - 1;
    if (i < 0 || c.measureText(lines[i] + " " + word).width > w - 140)
      lines.push(word);
    else lines[i] += " " + word;
  }
  const size = Math.min(75, 450 / lines.length);
  c.font = "bold " + Math.floor(size * 0.81) + "px sans-serif";
  lines.forEach((l, i) =>
    c.fillText(
      l,
      w / 2,
      h / 2 + size * (i - (lines.length - 1) / 2 + 0.26),
      w - 120,
    ),
  );
  c.fillStyle = "#ffffff44";
  c.fillRect(65, h - 62, w - 130, 6);
  c.fillStyle = "#ff7738";
  c.fillRect(65, h - 62, ((w - 130) * time) / duration, 6);
}
export async function video(
  audio: AudioBuffer,
  title: string,
  cues: Cue[],
  progress: (v: string) => void,
  signal: AbortSignal,
) {
  const {
    Output,
    BufferTarget,
    WebMOutputFormat,
    CanvasSource,
    AudioBufferSource,
    canEncodeVideo,
    canEncodeAudio,
  } = await import("mediabunny");
  if (!(await canEncodeVideo("vp9")) || !(await canEncodeAudio("opus")))
    throw Error(
      "Za izvoz videa otvori Studio u novijem Chromeu na računalu preko HTTPS-a.",
    );
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const output = new Output({
    format: new WebMOutputFormat(),
    target: new BufferTarget(),
  });
  const visual = new CanvasSource(canvas, {
    codec: "vp9",
    bitrate: 1800000,
    hardwareAcceleration: "no-preference",
  });
  const sound = new AudioBufferSource({ codec: "opus", bitrate: 128000 });
  output.addVideoTrack(visual);
  output.addAudioTrack(sound);
  await output.start();
  try {
    const fps = 6;
    // Interleave bounded audio slices with deterministic frames, including the fractional tail.
    for (let second = 0; second < audio.duration; second++) {
      signal.throwIfAborted();
      const start = second * audio.sampleRate;
      const chunk = new AudioBuffer({
        length: Math.min(audio.sampleRate, audio.length - start),
        sampleRate: audio.sampleRate,
        numberOfChannels: audio.numberOfChannels,
      });
      for (let ch = 0; ch < audio.numberOfChannels; ch++)
        chunk
          .getChannelData(ch)
          .set(audio.getChannelData(ch).subarray(start, start + chunk.length));
      await sound.add(chunk);
      for (let i = 0; i < fps; i++) {
        const t = second + i / fps;
        if (t >= audio.duration) break;
        draw(canvas, title, cues, t, audio.duration);
        await visual.add(t, Math.min(1 / fps, audio.duration - t));
      }
      progress(
        "Izvoz videa · " +
          Math.min(100, Math.floor(((second + 1) * 100) / audio.duration)) +
          " %",
      );
    }
    await output.finalize();
    return new Blob([output.target.buffer!], { type: "video/webm" });
  } catch (e) {
    if (output.state === "started") await output.cancel();
    throw e;
  }
}
