import { readFileSync } from "node:fs";
import { join } from "node:path";

let engine;
async function initialize() {
  const { default: init } = await import("@echogarden/espeak-ng-emscripten");
  const data = readFileSync(
    join(
      process.cwd(),
      "node_modules/@echogarden/espeak-ng-emscripten/espeak-ng.data",
    ),
  );
  const m = await init({
    getPreloadedPackage: () =>
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
  });
  const voice = new m.eSpeakNGWorker();
  return { m, voice };
}
export async function pronounce(lines, language) {
  engine ??= initialize().catch((e) => {
    engine = null;
    throw e;
  });
  const { m, voice } = await engine;
  // The synthesizer is synchronous; no other request can change its voice mid-batch.
  if (voice.set_voice(language, "") !== 0) throw Error("voice");
  voice.set_range(0);
  voice.set_rate(155);
  voice.set_pitch(80);
  let bytes = 0;
  return lines.map((line) => {
    const chunks = [],
      vowels = [];
    const cb = m.addFunction((ptr, n, events) => {
      if (n)
        chunks.push(Buffer.from(m.HEAP16.slice(ptr / 2, ptr / 2 + n).buffer));
      for (let p = events; p; p += voice.getSizeOfEventStruct_()) {
        const ev = m.wrapPointer(p, m.espeak_EVENT);
        if (!ev.type) break;
        if (ev.type !== m.espeakEVENT_PHONEME) continue;
        const last = vowels.at(-1);
        if (last && last[1] === null) last[1] = ev.sample;
        if (
          /[aeiouæɑɐɛɪɔʊəʌɒɜɚɝʉø]/u.test(voice.getStringIDFromEventStruct_(ev))
        )
          vowels.push([ev.sample, null]);
      }
      return 0;
    }, "iiii");
    try {
      voice.synth_(line.replace(/[\[\]<>\x00-\x1f]/g, " "), cb);
    } finally {
      m.removeFunction(cb);
    }
    const pcm = Buffer.concat(chunks);
    bytes += pcm.length;
    if (!pcm.length || bytes > 3000000) throw Error("size");
    return {
      rate: voice.get_samplerate(),
      pcm: pcm.toString("base64"),
      vowels: vowels
        .map(([start, end]) => [start, end ?? pcm.length / 2])
        .filter(([a, b]) => b > a),
    };
  });
}
