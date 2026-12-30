import { useEffect, useRef, useState } from "react";
import { AudioLines, Download, Music2 } from "lucide-react";
import { type Cue, draw, normalize, save, srt, video, wav } from "./media";
import "./studio.css";

type Track = { audio: AudioBuffer; blob: Blob; ext: string; cues: Cue[] };

const keys = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
function workerJob(
  worker: Worker,
  data: object,
  signal: AbortSignal,
  progress: (s: string) => void,
) {
  return new Promise<any>((resolve, reject) => {
    const stop = () => {
      worker.terminate();
      reject(Error("Prekinuto."));
    };
    signal.addEventListener("abort", stop, { once: true });
    worker.onmessage = ({ data }) => {
      if (data.progress != null)
        return progress("Slažem instrumente · " + data.progress + " %");
      if (data.message) return progress(data.message);
      worker.terminate();
      if (data.error) reject(Error(data.error));
      else resolve(data);
    };
    worker.onerror = () => {
      worker.terminate();
      reject(Error("Ne mogu pokrenuti obradu. Pokušaj u Chromeu na računalu."));
    };
    if (signal.aborted) stop();
    else worker.postMessage(data);
  });
}
export default function Studio({
  compose,
}: {
  compose: (body: object) => Promise<any>;
}) {
  const [minutes, durationChoice] = useState(0),
    [voiceLanguage, selectVoice] = useState("hr");
  const [title, name] = useState("Nova pjesma"),
    [prompt, describe] = useState("Topli pop, 106 BPM, ženski vokal"),
    [lyrics, write] = useState("");
  const [mode, choose] = useState("new"),
    [captions, toggle] = useState(true),
    [language, speak] = useState("croatian"),
    [tempo, setTempo] = useState(""),
    [tonic, tune] = useState(48);
  const [track, load] = useState<Track>(),
    [cues, setCues] = useState<Cue[]>([]),
    [busy, wait] = useState(false),
    [status, report] = useState("");
  const [time, seek] = useState(0),
    player = useRef<HTMLAudioElement>(null),
    preview = useRef<HTMLCanvasElement>(null),
    file = useRef<HTMLInputElement>(null),
    job = useRef<AbortController | null>(null);
  const label = title.trim() || "Nova pjesma";
  useEffect(() => () => job.current?.abort(), []);
  useEffect(() => {
    if (!track || !player.current) return;
    const url = URL.createObjectURL(track.blob);
    player.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [track]);
  useEffect(() => {
    if (preview.current && track)
      draw(
        preview.current,
        label,
        captions ? cues : [],
        time,
        track.audio.duration,
      );
  }, [label, cues, time, track, captions]);
  async function run(task: (signal: AbortSignal) => Promise<void>) {
    const controller = new AbortController();
    job.current = controller;
    wait(true);
    report("Pripremam zvuk…");
    try {
      await task(controller.signal);
    } catch (e) {
      report(
        controller.signal.aborted
          ? "Obrada je prekinuta."
          : e instanceof Error
            ? e.message
            : "Greška pri obradi.",
      );
    } finally {
      wait(false);
      job.current = null;
    }
  }
  async function transcribe(audio: AudioBuffer, signal: AbortSignal) {
    report("Pokrećem Whisper. Prvo učitavanje modela može potrajati…");
    const samples = await normalize(audio, 16000);
    const result = await workerJob(
      new Worker(new URL("./transcribe.worker.ts", import.meta.url), {
        type: "module",
      }),
      { samples, language },
      signal,
      report,
    );
    if (!result.cues.length)
      throw Error(
        "Nema prepoznatih riječi. Možeš unijeti tekst i rasporediti stihove.",
      );
    setCues(result.cues);
    toggle(true);
    report(
      "Provjeri prepoznate riječi i vremena, osobito u dijelovima s glasnom glazbom.",
    );
  }
  async function create(signal: AbortSignal) {
    let source: AudioBuffer | undefined;
    const upload = file.current?.files?.[0];
    if (mode !== "new") {
      if (!upload) throw Error("Odaberi audio datoteku.");
      const ctx = new OfflineAudioContext(2, 1, 48000);
      source = await ctx.decodeAudioData(await upload.arrayBuffer());
      if (source.duration > 600)
        throw Error("Maksimalno trajanje je deset minuta.");
      if (mode === "original") {
        load({
          audio: source,
          blob: upload,
          ext: upload.name.split(".").pop() || "wav",
          cues: [],
        });
        seek(0);
        setCues([]);
        if (captions) await transcribe(source, signal);
        else report("Snimka je spremna.");
        return;
      }
    }
    signal.throwIfAborted();
    if (lyrics.length > 30000)
      throw Error(
        "Tekst ima više od 30.000 znakova. Podijeli ga u dvije pjesme.",
      );
    const score = await compose({
      action: "compose",
      prompt,
      lyrics,
      minutes: source ? 0 : minutes,
      tempo: Number(tempo),
      tonic,
      backing: source?.duration || 0,
    });
    const voices = new Map();
    const lines = [...new Set<string>(score.cues.map((cue: Cue) => cue.text))];
    for (let i = 0; i < lines.length; i += 6) {
      signal.throwIfAborted();
      const batch = lines.slice(i, i + 6);
      report("Pripremam izgovor · " + (i + 1) + " / " + lines.length);
      const result = await compose({
        action: "pronounce",
        language: voiceLanguage,
        lines: batch,
      });
      batch.forEach((text, j) => voices.set(text, result.voices[j]));
    }
    const backing = source ? await normalize(source, 24000) : undefined;
    const result = await workerJob(
      new Worker(new URL("./music.worker.ts", import.meta.url), {
        type: "module",
      }),
      { score, backing, voices },
      signal,
      report,
    );
    const audio = new AudioBuffer({
      numberOfChannels: 1,
      sampleRate: 24000,
      length: result.out.length,
    });
    audio.getChannelData(0).set(result.out);
    load({ audio, blob: wav(result.out), ext: "wav", cues: score.cues });
    setCues(score.cues);
    seek(0);
    report(
      "Spremno · " +
        score.style +
        " · " +
        score.bpm +
        " BPM · " +
        keys[tonic - 48] +
        (score.minor ? " mol" : " dur") +
        " · " +
        Math.floor(audio.duration / 60) +
        ":" +
        String(Math.floor(audio.duration % 60)).padStart(2, "0") +
        " · " +
        score.cues.length +
        " stihova",
    );
  }
  function distribute() {
    if (!track) return;
    const lines = lyrics
      .split(/\n/)
      .map((s) => s.trim())
      .filter((s) => s && !/^\[.+\]$/.test(s));
    if (!lines.length) return report("Prvo unesi tekst pjesme.");
    const step = track.audio.duration / lines.length;
    setCues(
      lines.map((text, i) => ({ text, start: i * step, end: (i + 1) * step })),
    );
    report(
      "Stihovi su približno raspoređeni po cijeloj snimci. Provjeri vremena.",
    );
  }
  const invalid = cues.some(
    (c, i) =>
      !c.text.trim() ||
      c.start < 0 ||
      c.end <= c.start ||
      c.end > (track?.audio.duration || 0) + 0.01 ||
      (i > 0 && c.start < cues[i - 1].end - 0.001),
  );
  return (
    <div className="studio">
      <div className="studioTop">
        <small>
          <AudioLines /> Studio · privatno
        </small>
        <h2>Izradi pjesmu</h2>
        <p>
          Besplatni lokalni demo. Mali model sklada melodiju, a sintetizator
          svira pratnju i robotski vokal s hrvatskim ili engleskim izgovorom.
        </p>
      </div>
      <div className="studioGrid">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(create);
          }}
        >
          <fieldset disabled={busy}>
            <label>
              Naslov pjesme
              <input
                value={title}
                onChange={(e) => name(e.target.value)}
                maxLength={100}
              />
            </label>
            <label>
              Način rada
              <select value={mode} onChange={(e) => choose(e.target.value)}>
                <option value="new">Nova skladba</option>
                <option value="backing">Dodaj vokal na moju podlogu</option>
                <option value="original">Zadrži gotovu pjesmu</option>
              </select>
            </label>
            {mode !== "new" && (
              <label>
                Moja snimka · do 10 min
                <input ref={file} required type="file" accept="audio/*" />
              </label>
            )}
            {mode !== "original" && (
              <>
                <label>
                  Opis zvuka
                  <textarea
                    value={prompt}
                    required
                    maxLength={600}
                    rows={2}
                    onChange={(e) => describe(e.target.value)}
                  />
                </label>
                <span>
                  Pop, balada, dance ili rap. Probaj „sporije”, „mol” ili „visok
                  vokal”. [Refren] označava početak refrena, [Strofa] povratak u
                  strofu.
                </span>
                <div className="pair">
                  <label>
                    Tempo (BPM)
                    <input
                      type="number"
                      min={60}
                      max={180}
                      placeholder="Iz opisa"
                      value={tempo}
                      onChange={(e) => setTempo(e.target.value)}
                    />
                  </label>
                  <label>
                    Tonalitet
                    <select
                      value={tonic}
                      onChange={(e) => tune(Number(e.target.value))}
                    >
                      {keys.map((k, i) => (
                        <option key={k} value={48 + i}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {mode === "backing" && (
                  <span>
                    Unesi tempo i tonalitet svoje podloge. Vokal se raspoređuje
                    preko cijele snimke, uključujući uvod.
                  </span>
                )}
              </>
            )}
            <label>
              Tekst pjesme
              <textarea
                rows={8}
                required={mode === "backing"}
                value={lyrics}
                onChange={(e) => write(e.target.value)}
                placeholder={
                  mode === "new"
                    ? "Svaki stih u novi red. Označi [Refren] ili ostavi prazno za instrumental."
                    : "Svaki stih u novi red."
                }
              />
            </label>
            {mode !== "original" && (
              <>
                <span>
                  {lyrics.length.toLocaleString("hr-HR")} znakova · do 30.000.
                  Ponovljene refrene upiši u cijelosti.
                </span>
                <label>
                  Izgovor
                  <select
                    value={voiceLanguage}
                    onChange={(e) => selectVoice(e.target.value)}
                  >
                    <option value="hr">Hrvatski</option>
                    <option value="en-us">Engleski</option>
                  </select>
                </label>
                {mode === "new" && (
                  <label>
                    Trajanje pjesme
                    <select
                      value={minutes}
                      onChange={(e) => durationChoice(Number(e.target.value))}
                    >
                      <option value={0}>Automatski prema tekstu</option>
                      {[3, 4, 5, 6].map((m) => (
                        <option key={m} value={m}>
                          {m} min
                        </option>
                      ))}
                    </select>
                    <span>
                      Ako tekst traži više vremena, pjesma će se produljiti do
                      10 minuta.
                    </span>
                  </label>
                )}
              </>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={captions}
                onChange={(e) => toggle(e.target.checked)}
              />{" "}
              Automatski titlovi
            </label>
            {captions && mode === "original" && (
              <label>
                Jezik snimke
                <select
                  value={language}
                  onChange={(e) => speak(e.target.value)}
                >
                  <option value="croatian">Hrvatski</option>
                  <option value="english">Engleski</option>
                </select>
                <span>
                  Whisper se preuzima pri prvoj uporabi. Audio ostaje u
                  pregledniku.
                </span>
              </label>
            )}
            <button className="orange">
              <Music2 />
              {mode === "original" ? "Učitaj pjesmu" : "Generiraj pjesmu"}
            </button>
            <span>
              Tekst i opis obrađuje poslužitelj portala. Prije izlaska preuzmi
              rezultat.
            </span>
          </fieldset>
        </form>
        <div className="workbench">
          <h3>Pregled i izvoz</h3>
          {track ? (
            <>
              <canvas ref={preview} width={1280} height={720} />
              <audio
                controls
                ref={player}
                onTimeUpdate={(e) => seek(e.currentTarget.currentTime)}
              />
            </>
          ) : (
            <div className="blank">
              <AudioLines size={52} />
              Ovdje će se pojaviti tvoja pjesma.
            </div>
          )}
          <p role="status">{status}</p>
          {busy && (
            <button onClick={() => job.current?.abort()}>Prekini</button>
          )}
          {track && !busy && (
            <>
              <div className="tabs">
                <button
                  onClick={() => save(track.blob, label + "." + track.ext)}
                >
                  <Download size={16} />
                  Audio
                </button>
                <button
                  disabled={captions && invalid}
                  onClick={() =>
                    run(async (signal) => {
                      const blob = await video(
                        track.audio,
                        label,
                        captions ? cues : [],
                        report,
                        signal,
                      );
                      save(blob, label + ".webm");
                      report("Video je spreman.");
                    })
                  }
                >
                  Video WebM
                </button>
                {captions && !!cues.length && (
                  <button
                    disabled={invalid}
                    onClick={() => save(srt(cues), label + ".srt")}
                  >
                    Titlovi SRT
                  </button>
                )}
              </div>
              {captions && (
                <>
                  <h3>Titlovi · {cues.length}</h3>
                  <div className="tabs">
                    {track.cues.length > 0 ? (
                      <button onClick={() => setCues(track.cues)}>
                        Vrati izvorna vremena
                      </button>
                    ) : (
                      <button
                        onClick={() =>
                          run((signal) => transcribe(track.audio, signal))
                        }
                      >
                        Prepoznaj riječi
                      </button>
                    )}
                    <button onClick={distribute}>
                      Rasporedi unesene stihove
                    </button>
                  </div>
                  {invalid && (
                    <p role="alert">
                      Provjeri tekst i vremena. Redci se ne smiju preklapati.
                    </p>
                  )}
                  <div className="cueList">
                    {cues.map((c, i) => (
                      <div className="cue" key={i}>
                        <button
                          onClick={() => {
                            if (player.current)
                              player.current.currentTime = c.start;
                          }}
                        >
                          {i + 1}
                        </button>
                        {(["start", "end"] as const).map((k) => (
                          <input
                            key={k}
                            aria-label={
                              (k === "start" ? "Početak" : "Kraj") +
                              " u sekundama " +
                              (i + 1)
                            }
                            type="number"
                            min="0"
                            step=".01"
                            value={Number(c[k].toFixed(3))}
                            onChange={(e) =>
                              setCues(
                                cues.map((v, j) =>
                                  j === i
                                    ? { ...v, [k]: Number(e.target.value) }
                                    : v,
                                ),
                              )
                            }
                          />
                        ))}
                        <input
                          aria-label={"Stih " + (i + 1)}
                          value={c.text}
                          onChange={(e) =>
                            setCues(
                              cues.map((v, j) =>
                                j === i ? { ...v, text: e.target.value } : v,
                              ),
                            )
                          }
                        />
                      </div>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
