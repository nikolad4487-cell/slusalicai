import assert from "node:assert/strict";
import { compose } from "../server/compose.js";
import { pronounce } from "../server/pronounce.js";
const defaults = { tempo: 110, backing: 0, tonic: 48, prompt: "pop" };
const lines = Array.from({ length: 72 }, (_, i) =>
  i === 71
    ? "Ovo je zadnji stih"
    : i % 2
      ? "Dok se stakla bude, čujem ritam grada"
      : "Glas po glas se vraća",
);
const lyrics = lines.join("\n");
for (const minutes of [3, 4, 5, 6]) {
  const score = compose({ ...defaults, lyrics, minutes });
  assert(score.duration >= minutes * 60 - 0.001);
  assert.deepEqual(
    score.cues.map((c) => c.text),
    lines,
  );
  assert(score.cues.at(-1).end <= score.duration);
}
const longText =
  "Na raskrižju dana sve je oko nas\n".repeat(155) + "Zadnja riječ";
assert(longText.length > 5000);
assert.equal(
  compose({ ...defaults, lyrics: longText, prompt: "rap" }).cues.at(-1).text,
  "Zadnja riječ",
);
assert.throws(
  () => compose({ ...defaults, lyrics: lyrics.repeat(10) }),
  /10 minuta/,
);
const score = compose({ ...defaults, lyrics, backing: 360 });
const distinct = [...new Set(lines)];
const clips = await pronounce(distinct, "hr");
const voices = new Map(distinct.map((t, i) => [t, clips[i]]));
const rate = 24000;
const backing = new Float32Array(rate * 360);
let out;
globalThis.self = {
  postMessage: (message) => {
    if (message.out) out = message.out;
  },
};
await import("../src/studio/music.worker.ts");
self.onmessage({ data: { score, backing, voices } });
assert.equal(out.length, 360 * rate);
for (const cue of score.cues) {
  const samples = out.subarray(
    Math.round(cue.start * rate),
    Math.round(cue.end * rate),
  );
  const rms = Math.sqrt(
    samples.reduce((sum, x) => sum + x * x, 0) / samples.length,
  );
  assert(rms > 0.01, "Missing vocal at " + cue.start);
}
assert(score.cues.at(-1).start > 350);
console.log(
  "PASS: 72 vocal phrases over 360s, last starts at",
  score.cues.at(-1).start,
);
