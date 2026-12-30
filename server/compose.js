import weights from "./melody.json" with { type: "json" };
const layer = (input, w) =>
  w[0].map((_, j) => input.reduce((s, x, i) => s + x * w[i][j], 0));
function next(prev, root, accent, end, lift, contour) {
  const input = Array(17).fill(0);
  input[prev] = input[10 + root] = 1;
  const scores = layer(
    layer([...input, +accent, +end, +lift, contour], weights[0]).map(Math.tanh),
    weights[1],
  );
  const p = scores.map((s) => Math.exp(s * 1.35));
  let r = Math.random() * p.reduce((a, b) => a + b, 0);
  return Math.max(
    0,
    p.findIndex((v) => (r -= v) <= 0),
  );
}
function syllables(line) {
  return line
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .flatMap((word) => {
      const cuts = [...word.matchAll(/[aeiou]/g)].map((m) => m.index);
      if (cuts.length < 2) return [word];
      const starts = [
        0,
        ...cuts.slice(1).map((v, i) => Math.max(cuts[i] + 1, v - 1)),
      ];
      return starts.map((a, i) => word.slice(a, starts[i + 1]));
    });
}
export function compose({
  prompt,
  lyrics,
  backing,
  tempo,
  tonic,
  minutes = 0,
}) {
  const desc = prompt.toLowerCase();
  const style = /rap|trap|hip.hop/.test(desc)
    ? "rap"
    : /dance|edm|brz|ples|house|disco/.test(desc)
      ? "dance"
      : /balad|ballad|spor|slow|njež|piano|klavir/.test(desc)
        ? "balada"
        : "pop";
  const bpm =
    tempo ||
    Math.max(
      60,
      Math.min(
        180,
        Number(desc.match(/(\d{2,3})\s*bpm/)?.[1]) ||
          { rap: 94, dance: 126, balada: 76, pop: 108 }[style],
      ),
    );
  const minor = /mol\b|minor|sad\b|tuž|tamn|dark|melank/.test(desc);
  const scale = minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const pitch = (n) => tonic + scale[n % 7] + 12 * Math.floor(n / 7);
  const progressions = minor
    ? [
        [0, 5, 2, 6],
        [0, 3, 5, 4],
        [5, 6, 0, 2],
      ]
    : [
        [0, 4, 5, 3],
        [0, 3, 1, 4],
        [5, 3, 0, 4],
      ];
  const progression =
    progressions[Math.floor(Math.random() * progressions.length)];
  const chord = (i) => progression[i % 4];
  const beat = 60 / bpm;
  const parts = [];
  let chorus = false;
  // Only arrangement markers are silent. Preserve bracketed backing vocals.
  for (const raw of lyrics.normalize("NFC").split(/\r\n?|\n|\u2028|\u2029/)) {
    const line = raw.trim();
    if (
      /^\[(?:refren|chorus|pre[- ]?chorus|strofa|verse|bridge|most|intro|uvod|outro|završetak|instrumental|solo|interlude)(?:\s*\d+)?\]$/i.test(
        line,
      )
    ) {
      chorus = /^\[(refren|chorus)/i.test(line);
      continue;
    }
    for (const text of line.match(/.{1,76}(?:\s+|$)|.{1,76}/g) || []) {
      const units = syllables(text);
      if (units.length) parts.push({ text: text.trim(), units, chorus });
    }
  }
  if (lyrics.trim() && !parts.length) throw Error("Upiši stihove slovima.");
  const intro = backing ? 0 : 4;
  const secondsPerBar = 4 * beat;
  // Allocate the entire text first, then divide the available music among phrases.
  const lengths = parts.map((p) =>
    Math.max(
      1,
      ((p.units.length + 1) * (style === "rap" ? 0.205 : 0.32)) / secondsPerBar,
      (p.text.length * 0.046) / secondsPerBar,
    ),
  );
  const total = lengths.reduce((a, b) => a + b, 0);
  const target = minutes * 60 || (parts.length >= 16 ? 180 : 0);
  const natural = parts.length ? Math.ceil(total) + 8 : 48;
  const bars = backing
    ? backing / secondsPerBar
    : Math.max(natural, target / secondsPerBar);
  const duration = backing || bars * secondsPerBar;
  if (duration > 600.001)
    throw Error(
      "Za cijeli tekst treba oko " +
        Math.ceil(duration / 60) +
        " min. Najviše je 10 minuta. Podijeli tekst na dvije pjesme.",
    );
  const vocalBars = backing ? bars : bars - 8;
  const chords = Array.from({ length: Math.ceil(bars) }, (_, i) =>
    [0, 2, 4].map((n) => pitch(chord(i) + n)),
  );
  const notes = [],
    cues = [];
  let bar = intro,
    prev = 3;
  const motifs = new Map();
  for (let i = 0; i < (parts.length || 20); i++) {
    const part = parts[i],
      units = part?.units || Array(10).fill("");
    const span = part ? (lengths[i] * vocalBars) / total : vocalBars / 20;
    const start = bar * 4 * beat,
      length = span * 4 * beat;
    const step = (length * 0.94) / (units.length + 1);
    if (step < 0.12 && part)
      throw Error("Previše slogova za trajanje podloge. Skrati tekst.");
    const lift = part?.chorus || i % 8 >= 4;
    const motifKey = part?.text ?? String(i % 4);
    const motif = motifs.get(motifKey) || [];
    for (let j = 0; j < units.length; j++) {
      const time = start + step * j;
      const last = j === units.length - 1;
      const deg = chord(Math.floor(time / (beat * 4)));
      prev =
        motif[j] ??
        next(
          prev,
          deg,
          j % 4 === 0,
          last,
          lift,
          Math.cos((j / units.length) * Math.PI),
        );
      motif[j] = prev;
      notes.push({
        time,
        duration: step * (last ? 1.95 : 0.97),
        midi: pitch(prev) + (/žensk|female|visok/.test(desc) ? 12 : 0),
        unit: units[j],
      });
    }
    motifs.set(motifKey, motif);
    if (part)
      cues.push({
        start,
        end: start + 0.94 * length,
        text: part.text,
        pitches: notes.slice(-units.length).map((n) => n.midi),
      });
    bar += span;
  }
  return {
    notes,
    chords,
    cues,
    style,
    bpm,
    duration,
    minor,
    backing: !!backing,
  };
}
