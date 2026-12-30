const rate = 24000,
  tau = 2 * Math.PI;
const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const noise = () => Math.random() * 2 - 1;
type Voice = { pcm: string; rate: number; vowels: [number, number][] };
type Phrase = { start: number; end: number; text: string; pitches: number[] };
// Match the source pitch period near a vowel's centre before overlap-adding
// grains at the melody pitch. Consonants pass through at speech speed.
function period(samples: Int16Array, center: number) {
  let best = 0,
    lag = 145;
  for (let d = 78; d <= 260; d++) {
    let diff = 0,
      power = 1;
    for (let i = center - 160; i < center + 160; i += 2) {
      const a = samples[i] || 0,
        b = samples[i + d] || 0;
      diff += (a - b) ** 2;
      power += a * a + b * b;
    }
    const corr = 1 - diff / power;
    if (corr > best + 0.002) {
      best = corr;
      lag = d;
    }
  }
  return lag;
}
function sing(out: Float32Array, cue: Phrase, voice: Voice) {
  const pcm = new Int16Array(
    Uint8Array.from(atob(voice.pcm), (ch) => ch.charCodeAt(0)).buffer,
  );
  const first = Math.round(cue.start * rate),
    length = Math.round((cue.end - cue.start) * rate);
  const vowels = voice.vowels;
  const voiced = vowels.reduce((s, [a, b]) => s + b - a, 0);
  const ratio = Math.min(rate / voice.rate, length / pcm.length);
  const spare = length - ratio * pcm.length;
  let previous = 0,
    pos = 0;
  const mix = (n: number, v: number) => {
    const edge = Math.max(0, Math.min(1, n / 110, (length - n) / 110));
    out[first + n] += edge * 0.78 * Math.tanh(v / 13000);
  };
  function copy(stop: number) {
    const count = Math.round(
      (stop - previous) * (voiced ? ratio : length / pcm.length),
    );
    for (let n = 0; n < count; n++)
      mix(pos + n, pcm[previous + Math.floor((n * (stop - previous)) / count)]);
    pos += count;
    previous = stop;
  }
  for (const [index, [a, b]] of vowels.entries()) {
    copy(a);
    const count = Math.round(ratio * (b - a) + (spare / voiced) * (b - a));
    const lag = period(pcm, Math.floor((a + b) / 2));
    const midi =
      cue.pitches[Math.floor((index * cue.pitches.length) / vowels.length)];
    const freq = hz(midi > 74 ? midi - 12 : midi);
    const grain = new Float32Array(count),
      weight = new Float32Array(count);
    for (
      let pulse = 0;
      pulse < count + lag * 2;
      pulse += (rate / freq) * (1 + 0.013 * Math.sin((tau * 5 * pulse) / rate))
    ) {
      const anchor = a + Math.round(((pulse / count) * (b - a)) / lag) * lag;
      for (let k = -lag; k <= lag; k++) {
        const n = Math.floor(pulse) + k;
        if (n < 0 || n >= count) continue;
        const w = 0.5 + 0.5 * Math.cos((Math.PI * k) / lag);
        grain[n] +=
          (pcm[anchor + Math.round((k * voice.rate) / rate)] || 0) * w;
        weight[n] += w;
      }
    }
    for (let n = 0; n < count; n++) {
      const fade = Math.min(1, n / 100, (count - n) / 100);
      const original = pcm[a + Math.floor((n * (b - a)) / count)] || 0;
      mix(
        pos + n,
        original * (1 - fade) + (fade * grain[n]) / (weight[n] || 1),
      );
    }
    pos += count;
    previous = b;
  }
  copy(pcm.length);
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
  if (score.cues.length) {
    for (let i = 0; i < out.length; i++) out[i] *= 0.58;
    for (const cue of score.cues) sing(out, cue, data.voices.get(cue.text));
  } else
    for (const n of score.notes)
      sound(n.time, n.duration, hz(n.midi + 12), 0.23, "keys");
  const delay = Math.floor(beat * 0.75 * rate);
  for (let i = 0; i < out.length; i++) {
    const echo = i >= delay ? out[i - delay] * 0.125 : 0;
    out[i] =
      Math.tanh((out[i] + echo) * 1.3) *
      Math.min(1, (out.length - i) / (score.backing ? 240 : rate));
  }
  self.postMessage({ out }, { transfer: [out.buffer] });
};
export {};
