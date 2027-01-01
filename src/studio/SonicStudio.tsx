import { useEffect, useRef, useState } from "react";
import "./studio.css";

const states = {
  queued: "U izradi",
  ready: "Spremljeno",
  failed: "Neuspjelo",
  unknown: "Provjeri ishod na AIMusicAPI prije novog slanja",
};
type Song = {
  id: string;
  title: string;
  stamp: number;
  state: keyof typeof states;
};
type Track = { url: string; download: string };
type Props = { visible: boolean; request: (b: object) => Promise<any> };
export default function SonicStudio({ visible, request }: Props) {
  const [history, setHistory] = useState<{
    enabled: boolean;
    songs: Song[];
    more: boolean;
  }>();
  const count = useRef(50);
  const form = useRef<HTMLFormElement>(null);
  const [cover, setCover] = useState<{
    song: Song;
    version: number;
    duration?: number;
    style: string;
    lyrics: string;
  }>();
  const [language, setLanguage] = useState("en");
  const [description, describe] = useState("");
  const [balance, setBalance] = useState<number>();
  const [voice, setVoice] = useState("female");
  const [notice, report] = useState("");
  const [busy, setBusy] = useState(false);
  const [player, play] = useState<{ id: string; tracks: Track[] }>();
  const [paused, pause] = useState(false);
  const lock = useRef(false);
  const instrumental = voice === "instrumental";
  const queued = history?.songs.filter((s) => s.state === "queued") ?? [];
  async function refresh() {
    const next = await request({
      action: "sonic.history",
      count: count.current,
    });
    setHistory(next);
    return next;
  }
  // Standard AIMusicAPI accounts allow one request every three seconds.
  const nextCall = useRef(0);
  async function call(body: object) {
    const delay = nextCall.current - Date.now();
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      return await request(body);
    } finally {
      nextCall.current = Date.now() + 3100;
    }
  }
  async function credits() {
    setBalance(undefined);
    const result = await call({ action: "sonic.credits" });
    setBalance(result.credits);
  }
  async function perform(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    report("");
    try {
      await fn();
    } catch (e) {
      report((e as Error).message);
      pause(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!visible) return;
    pause(false);
    void perform(async () => {
      const h = await refresh();
      if (h.enabled) await credits();
    });
  }, [visible]);
  function changeLanguage(lang: string) {
    setLanguage(lang);
    describe((current) =>
      current.replace(
        /\b(Croatian|English)\b/gi,
        lang === "en" ? "English" : "Croatian",
      ),
    );
  }
  async function startCover(song: Song, version: number) {
    await perform(async () => {
      let source: { style: string; lyrics: string; duration?: number } = {
        style: "",
        lyrics: "",
      };
      try {
        source = await call({ action: "sonic.source", id: song.id, version });
      } catch {
        report(
          "Podaci o izvornom tekstu nisu dostupni. Upiši opis i stihove ručno.",
        );
      }
      if ((source.duration ?? 0) > 480) {
        report("Izvorna snimka za cover smije trajati najviše 8 minuta.");
        return;
      }
      const original = source.style;
      const lang = /\bEnglish\b/i.test(original) ? "hr" : "en";
      setLanguage(lang);
      setVoice(/\bmale vocals\b/i.test(original) ? "male" : "female");
      describe(
        original
          .replace(/,?\s*(female|male) vocals\s*$/i, "")
          .replace(
            /\b(Croatian|English)\b/gi,
            lang === "en" ? "English" : "Croatian",
          ) || "Preserve the original sound and instrumentation",
      );
      setCover({ song, version, ...source });
      form.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    });
  }
  async function check(id: string, task?: string) {
    await perform(async () => {
      const result = await call(
        task
          ? { action: "sonic.recover", id, task }
          : { action: "sonic.status", id },
      );
      if (result.state === "ready") play({ id, tracks: result.tracks });
      await refresh();
      pause(false);
      if (result.state !== "queued" && history?.enabled) {
        await credits();
      }
    });
  }
  useEffect(() => {
    if (!visible || busy || paused || !queued.length) return;
    const song = queued.find((s) => Date.now() - s.stamp <= 15 * 60000);
    if (!song) return;
    const timer = setTimeout(() => void check(song.id), 5500);
    return () => clearTimeout(timer);
  }, [visible, history, busy, paused]);
  return (
    <section className="studio">
      <div className="studioTop">
        <small>AIMusicAPI · samo za administratore</small>
        <h2>Sonic v6.1</h2>
        <p>
          Nova pjesma daje dvije verzije. Cover može vratiti jednu. Tekst i opis
          šalju se servisu AIMusicAPI. Zadrži Studio otvoren kako bi se snimke
          spremile u privatni Supabase.
        </p>
        <div className="actions">
          <strong>Stanje kredita · {balance ?? "—"}</strong>
          <button
            disabled={busy || !history?.enabled}
            onClick={() => perform(credits)}
          >
            Osvježi kredite
          </button>
        </div>
        {history && !history.enabled && (
          <p>
            Provjeri AIMUSICAPI_KEY, AIMUSICAPI_MODEL i postavke Supabase
            Storagea.
          </p>
        )}
        {balance !== undefined && balance < 14 && (
          <p>Za generiranje trebaš najmanje 14 kredita.</p>
        )}
        {!cover && <strong role="status">{notice}</strong>}
      </div>
      <div className="studioGrid">
        <form
          ref={form}
          onSubmit={(e) => {
            e.preventDefault();
            if (
              lock.current ||
              !history?.enabled ||
              balance === undefined ||
              balance < 14
            )
              return;
            const fields = Object.fromEntries(new FormData(e.currentTarget));
            if (
              !confirm(
                (cover
                  ? "Poslati AIMusicAPI-ju snimku „" +
                    cover.song.title +
                    "” (verzija " +
                    cover.version +
                    ") izvornom Sonic poveznicom i potrošiti 14 kredita za cover „"
                  : "Potvrđuješ potrošnju 14 AIMusicAPI kredita za dvije verzije pjesme „") +
                  fields.title +
                  "” na modelu Sonic v6.1?",
              )
            )
              return;
            void perform(async () => {
              setBalance(undefined);
              try {
                await call({
                  ...fields,
                  ...(cover
                    ? {
                        action: "sonic.cover",
                        sourceId: cover.song.id,
                        version: cover.version,
                        duration: fields.duration
                          ? Number(fields.duration)
                          : undefined,
                      }
                    : { action: "sonic.create" }),
                  id: crypto.randomUUID(),
                  voice,
                  lyrics: instrumental ? "" : fields.lyrics,
                  confirmedCredits: 14,
                });
                report("Zahtjev je poslan. Snimke će se pojaviti u povijesti.");
                pause(false);
              } finally {
                await refresh();
              }
            });
          }}
        >
          <fieldset
            key={cover ? cover.song.id + cover.version : "new"}
            disabled={busy}
          >
            {cover && (
              <>
                <strong>
                  Cover · {cover.song.title} · verzija {cover.version}
                </strong>
                <small>
                  Sonic koristi odabranu snimku kao uzor za tempo, ritam i
                  aranžman. Moguća su odstupanja. Original ostaje spremljen.
                </small>
                <button type="button" onClick={() => setCover(undefined)}>
                  Odustani od covera
                </button>
                <label>
                  Ciljano trajanje u sekundama
                  <input
                    type="number"
                    name="duration"
                    min={10}
                    max={360}
                    placeholder="Automatski"
                    defaultValue={
                      cover.duration &&
                      cover.duration >= 10 &&
                      cover.duration <= 360
                        ? Math.round(cover.duration)
                        : undefined
                    }
                  />
                  <small>
                    Izvor do 8 minuta. Cilj od 10 do 360 sekundi je približan.
                  </small>
                </label>
              </>
            )}
            <label>
              Naslov
              <input
                name="title"
                defaultValue={
                  cover ? cover.song.title.slice(0, 70) + " · Cover" : ""
                }
                required
                maxLength={80}
              />
            </label>
            <label>
              Žanr i opis zvuka
              <textarea
                {...(cover
                  ? {
                      value: description,
                      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) =>
                        describe(e.target.value),
                    }
                  : {})}
                name="style"
                required
                rows={4}
                maxLength={cover ? 850 : 400}
                placeholder="Pop balada, klavir i gudači, snažan refren…"
              />
            </label>
            <label>
              Vokal
              <select value={voice} onChange={(e) => setVoice(e.target.value)}>
                <option value="female">Ženski</option>
                <option value="male">Muški</option>
                {!cover && <option value="instrumental">Instrumental</option>}
              </select>
            </label>
            <label>
              Jezik
              <select
                name="language"
                {...(cover
                  ? {
                      value: language,
                      onChange: (e: React.ChangeEvent<HTMLSelectElement>) =>
                        changeLanguage(e.target.value),
                    }
                  : {})}
              >
                <option value="hr">Hrvatski</option>
                <option value="en">Engleski</option>
              </select>
            </label>
            {cover?.lyrics && (
              <details>
                <summary>Izvorni stihovi za usporedbu</summary>
                <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                  {cover.lyrics}
                </p>
              </details>
            )}
            {!instrumental && (
              <label>
                Stihovi
                <textarea
                  rows={12}
                  name="lyrics"
                  maxLength={5000}
                  required={!!cover}
                  placeholder={
                    cover
                      ? "Upiši novi tekst na odabranom jeziku. Zadrži raspored strofa, refrena i sličan broj slogova."
                      : "Upiši vlastite stihove ili ostavi prazno za automatski tekst."
                  }
                />
              </label>
            )}
            <small>
              Model određuje trajanje. Za dužu pjesmu napiši sve strofe i
              refrene.
            </small>
            {cover && (
              <button
                type="button"
                onClick={() => {
                  const element = form.current;
                  if (!element?.reportValidity()) return;
                  const fields = Object.fromEntries(new FormData(element));
                  void perform(async () => {
                    const result = await call({
                      ...fields,
                      action: "sonic.checkCover",
                      id: crypto.randomUUID(),
                      sourceId: cover.song.id,
                      version: cover.version,
                      voice,
                      duration: fields.duration
                        ? Number(fields.duration)
                        : undefined,
                    });
                    report(result.message);
                  });
                }}
              >
                Provjeri cover bez trošenja kredita
              </button>
            )}
            {cover && notice && <p role="status">{notice}</p>}
            <button
              disabled={
                !history?.enabled || balance === undefined || balance < 14
              }
            >
              {cover
                ? "Generiraj cover · 14 kredita"
                : "Generiraj dvije verzije · 14 kredita"}
            </button>
          </fieldset>
        </form>
        <div className="workbench" style={{ position: "static" }}>
          <h3>Povijest pjesama</h3>
          {!history?.songs.length && (
            <p>Ovdje će se pojaviti tvoje Sonic pjesme.</p>
          )}
          {history?.songs.map((s) => (
            <article key={s.id}>
              <small>
                {new Date(s.stamp).toLocaleString("hr-HR")} · {states[s.state]}
              </small>
              <h3>{s.title}</h3>
              {s.state === "unknown" && (
                <div>
                  <p>
                    Ne šalji pjesmu ponovno. Ako imaš task_id, ovdje možeš
                    dohvatiti postojeći rezultat bez novog generiranja.
                  </p>
                  <a
                    href={
                      "mailto:support@aimusicapi.ai?subject=" +
                      encodeURIComponent("Missing Sonic task ID") +
                      "&body=" +
                      encodeURIComponent(
                        "Hello, please locate my Sonic task for " +
                          s.title +
                          " submitted around " +
                          new Date(s.stamp).toISOString() +
                          " (UTC). I did not receive a task_id. Please send the task_id and result link, or restore any charged credits if generation failed. Please do not start a new generation.",
                      )
                    }
                  >
                    Zatraži task_id od podrške
                  </a>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const task = String(
                        new FormData(e.currentTarget).get("task") ?? "",
                      ).trim();
                      if (task) void check(s.id, task);
                    }}
                  >
                    <label>
                      Postojeći task_id
                      <input
                        required
                        name="task"
                        maxLength={150}
                        autoComplete="off"
                        placeholder="ID zadatka iz AIMusicAPI-ja"
                      />
                    </label>
                    <button disabled={busy}>
                      Oporavi zadatak bez generiranja
                    </button>
                  </form>
                </div>
              )}
              {(s.state === "ready" || s.state === "queued") && (
                <button disabled={busy} onClick={() => check(s.id)}>
                  {s.state === "ready" ? "Otvori snimke" : "Provjeri status"}
                </button>
              )}
              {player?.id === s.id && (
                <>
                  {player.tracks.map((t, i) => (
                    <div key={i}>
                      <h4>Verzija {i + 1}</h4>
                      <audio controls preload="none" src={t.url} />
                      <a
                        href={t.download}
                        download
                        referrerPolicy="no-referrer"
                      >
                        Preuzmi verziju {i + 1} · MP3
                      </a>
                      <div>
                        <button
                          disabled={busy || !history.enabled}
                          onClick={() => startCover(s, i + 1)}
                        >
                          Napravi cover · verzija {i + 1}
                        </button>
                      </div>
                    </div>
                  ))}
                  <small>
                    Privatne poveznice vrijede 15 minuta. Ponovno otvori verzije
                    za nove poveznice.
                  </small>
                </>
              )}
            </article>
          ))}
          {history?.more && (
            <button
              disabled={busy}
              onClick={() =>
                perform(async () => {
                  count.current += 50;
                  await refresh();
                })
              }
            >
              Prikaži starije pjesme
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
