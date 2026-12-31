import { useEffect, useRef, useState } from "react";
import "./studio.css";

const states = {
  queued: "U izradi",
  ready: "Obje verzije spremljene",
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
  const [history, setHistory] = useState<{ enabled: boolean; songs: Song[] }>();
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
    const next = await request({ action: "sonic.history" });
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
  async function check(id: string) {
    await perform(async () => {
      const result = await call({ action: "sonic.status", id });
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
          Jedno generiranje daje dvije verzije. Tekst i opis šalju se servisu
          AIMusicAPI. Zadrži Studio otvoren kako bi se obje snimke spremile u
          privatni Supabase.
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
        <strong role="status">{notice}</strong>
      </div>
      <div className="studioGrid">
        <form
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
                "Potvrđuješ potrošnju 14 AIMusicAPI kredita za dvije verzije pjesme „" +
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
                  action: "sonic.create",
                  id: crypto.randomUUID(),
                  voice,
                  lyrics: instrumental ? "" : fields.lyrics,
                  confirmedCredits: 14,
                });
                report(
                  "Zahtjev je poslan. Obje verzije pojavit će se u povijesti.",
                );
                pause(false);
              } finally {
                await refresh();
              }
            });
          }}
        >
          <fieldset disabled={busy}>
            <label>
              Naslov
              <input name="title" required maxLength={80} />
            </label>
            <label>
              Žanr i opis zvuka
              <textarea
                name="style"
                required
                rows={4}
                maxLength={400}
                placeholder="Pop balada, klavir i gudači, snažan refren…"
              />
            </label>
            <label>
              Vokal
              <select value={voice} onChange={(e) => setVoice(e.target.value)}>
                <option value="female">Ženski</option>
                <option value="male">Muški</option>
                <option value="instrumental">Instrumental</option>
              </select>
            </label>
            <label>
              Jezik
              <select name="language">
                <option value="hr">Hrvatski</option>
                <option value="en">Engleski</option>
              </select>
            </label>
            {!instrumental && (
              <label>
                Stihovi
                <textarea
                  rows={12}
                  name="lyrics"
                  maxLength={5000}
                  placeholder="Upiši vlastite stihove ili ostavi prazno za automatski tekst."
                />
              </label>
            )}
            <small>
              Model određuje trajanje. Za dužu pjesmu napiši sve strofe i
              refrene.
            </small>
            <button
              disabled={
                !history?.enabled || balance === undefined || balance < 14
              }
            >
              Generiraj dvije verzije · 14 kredita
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
              {(s.state === "ready" || s.state === "queued") && (
                <button disabled={busy} onClick={() => check(s.id)}>
                  {s.state === "ready"
                    ? "Otvori obje verzije"
                    : "Provjeri status"}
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
        </div>
      </div>
    </section>
  );
}
