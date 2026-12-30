const rate = 24000,
  tau = 2 * Math.PI;
const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const vowels: Record<string, number[]> = {
  a: [800, 1180, 2750],
  e: [510, 1870, 2550],
  i: [310, 2230, 3050],
  o: [500, 850, 2450],
  u: [340, 680, 2220],
  r: [410, 1370, 1720],
};
const noise = () => Math.random() * 2 - 1;
function sing(
  buffer: Float32Array,
  offset: number,
  count: number,
  frequency: number,
  unit: string,
) {
  const vowel = unit.match(/[aeiou]/)?.[0] || "r";
  const at = Math.max(0, unit.indexOf(vowel));
  const head = unit.slice(0, at),
    tail = unit.slice(at + 1);
  const lead = head ? Math.min(0.075 * rate, count * 0.26) : 0,
    release = tail ? Math.min(0.065 * rate, count * 0.23) : 0;
  let phase = 0,
    prior = 0;
  const resonators = vowels[vowel].map((f, i) => {
    const r = Math.exp((-Math.PI * [95, 120, 180][i]) / rate);
    return {
      a: 2 * r * Math.cos((tau * f) / rate),
      b: r * r,
      c: (1 - r) * [1, 0.76, 0.44][i],
      x: 0,
      y: 0,
    };
  });
  for (let n = 0; n < count && offset + n < buffer.length; n++) {
    const t = n / rate;
    const consonant = n < lead ? head : n >= count - release ? tail : "";
    phase +=
      (frequency / rate) *
      (1 -
        0.055 * Math.exp(-t * 48) +
        0.011 * Math.sin(t * tau * 5.4) * Math.min(t * 6, 1));
    const hiss = noise(),
      bright = hiss - prior;
    prior = hiss;
    const source = ((phase % 1) - 0.5) * 2 + 0.02 * hiss;
    let sample = 0;
    for (const f of resonators) {
      const value = source * f.c + f.a * f.x - f.b * f.y;
      f.y = f.x;
      f.x = value;
      sample += value;
    }
    if (consonant) {
      if (/[sšzžčćcfhx]/.test(consonant)) sample = 0.34 * bright + 0.1 * sample;
      else if (/[pbktgdđ]/.test(consonant))
        sample =
          (n < lead ? lead - n : count - n) < rate * 0.014 ? 0.5 * hiss : 0;
      else sample = 0.49 * Math.sin(tau * phase) + 0.17 * sample;
    }
    const env = Math.min(1, n / 110, (count - n) / 220);
    buffer[offset + n] += Math.tanh(sample * 1.45) * env * 0.37;
  }
}
self.onmessage = ({ data }) => {
  const { score, backing } = data;
  const out: Float32Array =
    backing || new Float32Array(Math.ceil(score.duration * rate));
  const beat = 60 / score.bpm;
  function sound(
    time: number,
    seconds: number,
    f: number,
    amp: number,
    kind: string,
  ) {
    const pos = Math.floor(time * rate),
      end = Math.min(out.length - pos, Math.floor(seconds * rate));
    for (let n = 0; n < end; n++) {
      const t = n / rate,
        x = t * f * tau;
      let v = 0;
      if (kind === "kick")
        v =
          Math.sin(tau * (49 * t + 2.6 * (1 - Math.exp(-45 * t)))) *
          Math.exp(-12 * t);
      if (kind === "hat") v = noise() * Math.exp(-65 * t);
      if (kind === "snare")
        v = (noise() + 0.32 * Math.sin(196 * t * tau)) * Math.exp(-17 * t);
      if (kind === "bass")
        v = (Math.sin(x) + 0.24 * Math.sin(x * 2)) * Math.exp(-1.6 * t);
      if (kind === "keys")
        v =
          (Math.sin(x) + 0.36 * Math.sin(2.003 * x) + 0.13 * Math.sin(3 * x)) *
          Math.exp(-2.8 * t);
      if (kind === "pad")
        v = (Math.sin(x) + Math.sin(0.996 * x)) * 0.55 * Math.min(1, t * 3);
      out[pos + n] += v * amp * Math.min(1, n / 65, (end - n) / 350);
    }
  }
  if (!backing) {
    const dance = score.style === "dance",
      soft = score.style === "balada";
    score.chords.forEach((chord: number[], bar: number) => {
      const start = bar * 4 * beat,
        full = bar >= 4 && bar < score.chords.length - 4;
      chord.forEach((m, i) =>
        sound(start, 4.2 * beat, hz(m + 12), 0.048, "pad"),
      );
      for (let j = 0; j < 8; j++) {
        const t = start + (j * beat) / 2;
        if (j % 2 === 0 || dance)
          sound(
            t,
            1.8 * beat,
            hz(chord[[0, 1, 2, 1, 0, 2, 1, 2][j]] + 12),
            0.09,
            "keys",
          );
        if (!full) continue;
        if (j % 4 === 0 || (dance && j % 2 === 0))
          sound(t, 0.42, 0, soft ? 0.18 : 0.44, "kick");
        if (j % 4 === 2) sound(t, 0.25, 0, soft ? 0.07 : 0.19, "snare");
        if (!soft || j % 2) sound(t, 0.12, 0, j % 2 ? 0.085 : 0.04, "hat");
        if (j % 2 === 0) sound(t, beat * 0.92, hz(chord[0] - 24), 0.21, "bass");
      }
      self.postMessage({
        progress: Math.round((60 * bar) / score.chords.length),
      });
    });
  } else for (let i = 0; i < out.length; i++) out[i] *= 0.62;
  for (const n of score.notes) {
    if (n.unit)
      sing(
        out,
        Math.floor(n.time * rate),
        Math.floor(n.duration * rate),
        hz(n.midi),
        n.unit,
      );
    else sound(n.time, n.duration, hz(n.midi + 12), 0.23, "keys");
  }
  const delay = Math.floor(beat * 0.75 * rate);
  for (let i = 0; i < out.length; i++) {
    const echo = i >= delay ? out[i - delay] * 0.125 : 0;
    out[i] =
      Math.tanh((out[i] + echo) * 1.3) * Math.min(1, (out.length - i) / rate);
  }
  self.postMessage({ out }, { transfer: [out.buffer] });
};
export {};
