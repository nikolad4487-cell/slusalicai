import { useEffect, useState } from "react";
import { Cloud, Download, RefreshCw } from "lucide-react";
import "./studio.css";

type State = "queued" | "unknown" | "ready" | "failed";
type Song = {
  id: string;
  title: string;
  stamp: number;
  duration: number;
  format: string;
  state: State;
  reason?: string;
};
type History = {
  hf: boolean;
  songs: Song[];
  enabled: boolean;
  remaining: number;
};
type Link = { url: string; download: string };
const states = {
  queued: "U redu ili u izradi",
  unknown: "Provjeri stanje",
  ready: "Spremno",
  failed: "Neuspjelo",
};

export default function CloudStudio({
  request,
  visible,
}: {
  request: (b: object) => Promise<any>;
  visible: boolean;
}) {
  const [history, setHistory] = useState<History>(),
    [voice, setVoice] = useState("female"),
    [text, write] = useState("");
  const [notice, report] = useState(""),
    [busy, setBusy] = useState(false),
    [player, play] = useState<Link & { id: string }>();
  const [checks, setChecks] = useState<string[]>([]);
  const [checking, setChecking] = useState(false);
  const instrumental = voice === "instrumental";
  async function refresh() {
    setHistory(await request({ action: "ace.history" }));
  }
  async function check(id: string, listen = false) {
    const result = await request({ action: "ace.status", id });
    setHistory(
      (h) =>
        h && {
          ...h,
          songs: h.songs.map((s) =>
            s.id === id
              ? { ...s, state: result.state, reason: result.reason }
              : s,
          ),
        },
    );
    if (result.state === "failed" || result.state === "ready") report("");
    if (
      result.state === "failed" ||
      result.state === "unknown" ||
      result.state === "ready"
    )
      await refresh();
    if (listen && result.state === "ready") play({ ...result, id });
  }
  useEffect(() => {
    if (visible) refresh().catch((e) => report(e.message));
  }, [visible]);
  useEffect(() => {
    if (!visible) return;
    const queued = history?.songs.filter((s) => s.state === "queued") || [];
    if (!queued.length) return;
    const timer = setTimeout(async () => {
      try {
        for (const song of queued) await check(song.id);
      } catch {
        report("Provjera nije uspjela. Osvježi povijest.");
      }
    }, 12000);
    return () => clearTimeout(timer);
  }, [history, visible]);
  return (
    <div className="studio">
      <div className="studioTop">
        <small>
          <Cloud /> ACE-Step 1.5 · privatno
        </small>
        <h2>Nova pjesma</h2>
        <p>
          {history?.hf
            ? "Tekst i opis šalju se javnoj aplikaciji ACE-Music na Hugging Faceu. Ne unosi povjerljive podatke. Ostavi Studio otvoren do spremanja."
            : "Tekst i opis obrađuje Modal. Pokretanje GPU-a može se naplatiti."}{" "}
          Snimke se spremaju u privatni spremnik na Supabaseu.
        </p>
        {history?.hf && (
          <>
            <button
              type="button"
              disabled={checking}
              onClick={async () => {
                setChecking(true);
                try {
                  setChecks((await request({ action: "ace.diagnose" })).checks);
                } catch (e) {
                  setChecks([(e as Error).message]);
                } finally {
                  setChecking(false);
                }
              }}
            >
              {checking ? "Provjeravam…" : "Provjeri vezu bez generiranja"}
            </button>
            <div role="status">
              {checks.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          </>
        )}
        {history && !history.enabled && (
          <strong>
            Generiranje je isključeno. Provjeri postavke servisa i dnevno
            ograničenje na Vercelu.
          </strong>
        )}
      </div>
      <div className="studioGrid">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy || !history?.enabled || !history.remaining) return;
            const fields = Object.fromEntries(new FormData(e.currentTarget));
            if (
              !confirm(
                history.hf
                  ? "Poslati tekst i opis na Hugging Face i iskoristiti dio GPU kvote?"
                  : "Poslati pjesmu na Modal? GPU se može naplatiti i ako zatvoriš stranicu.",
              )
            )
              return;
            setBusy(true);
            report("Šaljem zahtjev…");
            try {
              await request({
                ...fields,
                action: "ace.create",
                voice,
                lyrics: instrumental ? "" : text,
                duration: Number(fields.duration),
              });
              report("Zahtjev je u redu. Status se osvježava automatski.");
            } catch (e) {
              report((e as Error).message);
            } finally {
              await refresh().catch(() =>
                report("Provjeri povijest prije ponovnog slanja."),
              );
              setBusy(false);
            }
          }}
        >
          <fieldset disabled={busy}>
            <label>
              Naziv pjesme
              <input name="title" maxLength={100} required />
            </label>
            <div className="pair">
              <label>
                Žanr
                <input
                  name="genre"
                  list="genres"
                  defaultValue="Pop"
                  maxLength={60}
                  required
                />
              </label>
              <datalist id="genres">
                {[
                  "Pop",
                  "Rock",
                  "Hip hop",
                  "Dance",
                  "Tamburica",
                  "Balada",
                  "EDM",
                  "Jazz",
                  "Folk",
                ].map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </datalist>
              <label>
                Vokal
                <select
                  value={voice}
                  onChange={(e) => setVoice(e.target.value)}
                >
                  <option value="female">Ženski</option>
                  <option value="male">Muški</option>
                  <option value="instrumental">Instrumental</option>
                </select>
              </label>
            </div>
            <label>
              Opis pjesme
              <textarea
                name="prompt"
                rows={4}
                maxLength={400}
                required
                placeholder="Ugođaj, instrumenti, tema, tempo…"
              />
            </label>
            <div className="pair">
              <label>
                Jezik
                <select name="language">
                  <option value="hr">Hrvatski</option>
                  <option value="en">Engleski</option>
                </select>
              </label>
              <label>
                Trajanje
                <select name="duration" defaultValue="180">
                  <option value="30">Proba · 30 s</option>
                  {[3, 4, 5, 6].map((m) => (
                    <option key={m} value={m * 60}>
                      {m} min
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              Format snimke
              {!history?.hf && (
                <small>
                  Za duže pjesme odaberi MP3. WAV može premašiti ograničenje
                  veličine datoteke na Supabaseu.
                </small>
              )}
              <select name="format" defaultValue="mp3">
                <option value="mp3">MP3 (ako je dostupan)</option>
                {!history?.hf && <option value="wav">WAV</option>}
              </select>
            </label>
            {!instrumental && (
              <label>
                Stihovi
                <textarea
                  rows={10}
                  value={text}
                  onChange={(e) => write(e.target.value)}
                  placeholder="Upiši sve stihove ili ostavi prazno da ih ACE-Step napiše prema opisu."
                />
                <span>
                  {text.length} / 4095 znakova. Za duži tekst odaberi više
                  minuta. Model može preskočiti ili ponoviti riječi.
                </span>
              </label>
            )}
            <button
              className="orange"
              disabled={
                !history?.enabled ||
                !history.remaining ||
                (!instrumental && text.length > 4095)
              }
            >
              Pokreni ACE-Step
            </button>
            <span>
              {history?.hf
                ? "Preostalo pjesama danas (UTC)"
                : "Preostalo zahtjeva danas (UTC)"}{" "}
              · {history?.remaining ?? "…"}
              {history?.hf && (
                <small>
                  Pjesme u izradi privremeno zauzimaju mjesto. Neuspjeli
                  pokušaji ga oslobađaju. Hugging Face zasebno mjeri GPU
                  vrijeme.
                </small>
              )}
            </span>
          </fieldset>
        </form>
        <div className="workbench" style={{ position: "static" }}>
          <div className="line">
            <h3>Moje pjesme</h3>
            <button onClick={() => refresh().catch((e) => report(e.message))}>
              <RefreshCw size={16} /> Osvježi
            </button>
          </div>
          <strong role="status">{notice}</strong>
          {history && !history.songs.length && (
            <p>Ovdje će se prikazati pjesme izrađene u oblaku.</p>
          )}
          {history?.songs.map((s) => (
            <article key={s.id}>
              <time>
                {new Date(s.stamp).toLocaleString("hr-HR")} ·{" "}
                {s.format.toUpperCase()} · {s.duration} s
              </time>
              <h3>{s.title}</h3>
              <p>{states[s.state]}</p>
              {s.reason && <p role="status">{s.reason}</p>}
              {!(s.state === "failed" && s.reason) && (
                <button
                  onClick={() =>
                    check(s.id, true).catch((e) => report(e.message))
                  }
                >
                  {s.state === "ready" ? "Otvori snimku" : "Provjeri status"}
                </button>
              )}
              {player?.id === s.id && (
                <>
                  <audio controls src={player.url} />
                  <a
                    href={player.download}
                    referrerPolicy="no-referrer"
                    download
                  >
                    <Download /> Preuzmi pjesmu
                  </a>
                  <span>
                    Privatna poveznica vrijedi 15 minuta. Otvori snimku ponovno
                    za novu poveznicu.
                  </span>
                </>
              )}
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}
