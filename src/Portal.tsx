import { lazy, Suspense, useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  Headphones,
  ArrowUpRight,
  ArrowRight,
  Play,
  AudioLines,
  CalendarDays,
  Newspaper,
  Youtube,
  Mail,
} from "lucide-react";
import "@fontsource-variable/manrope";
import "./portal.css";
type Item = {
  id: string;
  title: string;
  body: string;
  stamp: number;
  kind: string;
};
type Message = Item & { email: string; name: string; done: number };
type Data = {
  items: Item[];
  videos: Item[];
  inbox: Message[];
  connected: boolean;
};
const channel = "https://www.youtube.com/@SlusalicaAI";
const date = (t: number) =>
  new Date(t).toLocaleString("hr-HR", {
    dateStyle: "medium",
    timeStyle: "short",
  });
async function api(mode = "", body?: object, password = "") {
  const res = await fetch("/api/portal", {
    method: body ? "POST" : "GET",
    headers: {
      ...(mode ? { "X-Admin-Session": mode } : {}),
      ...(password ? { Authorization: "Bearer " + password } : {}),
      "Content-Type": "application/json",
    },
    keepalive: mode === "touch",
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (res.status === 401 && (mode === "read" || mode === "touch"))
    window.dispatchEvent(new Event("admin-expired"));
  if (!res.ok) throw Error(data.error || "Pokušaj ponovno.");
  return data;
}
const error = (e: unknown) =>
  e instanceof Error ? e.message : "Pokušaj ponovno.";
function Contact() {
  const [kind, set] = useState("Narudžba"),
    [status, report] = useState(""),
    [busy, wait] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      fields = Object.fromEntries(new FormData(form));
    wait(true);
    report("");
    try {
      const body =
        (kind === "Narudžba"
          ? "Stil: " +
            (fields.style || "po izboru") +
            "\nPrigoda: " +
            (fields.event || "nije navedena") +
            "\n"
          : "") + fields.body;
      const result = await api("", {
        kind,
        name: fields.name,
        email: fields.email,
        body,
      });
      report(
        "Zaprimljeno! Broj poruke je " +
          result.id.slice(0, 8) +
          ". Odgovor će stići na tvoj e-mail.",
      );
      form.reset();
    } catch (e) {
      report(error(e));
    } finally {
      wait(false);
    }
  }
  return (
    <section id="kontakt" className="contact">
      <div>
        <small>
          <Mail /> Kontakt
        </small>
        <h2>
          {kind === "Narudžba"
            ? "Naruči AI pjesmu"
            : kind === "Upit"
              ? "Pošalji upit"
              : "Pošalji zahtjev"}
        </h2>
        <p>
          {kind === "Narudžba"
            ? "Opiši nam svoju ideju. Cijenu i rok izrade dogovaramo e-mailom prije početka rada."
            : "Napiši što te zanima i ostavi adresu za odgovor."}
        </p>
      </div>
      <form onSubmit={submit}>
        <div className="tabs">
          {["Narudžba", "Upit", "Zahtjev"].map((k) => (
            <button
              type="button"
              aria-pressed={kind === k}
              key={k}
              onClick={() => {
                set(k);
                report("");
              }}
            >
              {k}
            </button>
          ))}
        </div>
        <div className="pair">
          <label>
            Ime
            <input name="name" required maxLength={150} />
          </label>
          <label>
            E-mail
            <input name="email" type="email" required maxLength={254} />
          </label>
        </div>
        {kind === "Narudžba" && (
          <div className="pair">
            <label>
              Glazbeni stil
              <input
                name="style"
                placeholder="Pop, rock, rap…"
                maxLength={120}
              />
            </label>
            <label>
              Prigoda
              <input
                name="event"
                placeholder="Rođendan, vjenčanje…"
                maxLength={120}
              />
            </label>
          </div>
        )}
        <label>
          {kind === "Narudžba" ? "O čemu je pjesma?" : "Poruka"}
          <textarea rows={5} name="body" required maxLength={4500} />
        </label>
        <span>Podatke spremamo radi obrade poruke i odgovora.</span>
        <button disabled={busy}>
          {busy ? "Slanje…" : "Pošalji"} <ArrowRight />
        </button>
        <strong role="status">{status}</strong>
      </form>
    </section>
  );
}
function PostText({ body }: { body: string }) {
  const [open, toggle] = useState(false);
  const long = body.length > 320;
  return (
    <>
      <p>{long && !open ? body.slice(0, 320).trimEnd() + "…" : body}</p>
      {long && (
        <button
          className="readMore"
          aria-expanded={open}
          onClick={() => toggle(!open)}
        >
          {open ? "Prikaži manje" : "Pročitaj više"}
        </button>
      )}
    </>
  );
}
function Release({ item }: { item: Item }) {
  const day = new Date(item.stamp);
  return (
    <article className="release">
      <div className="calendar">
        <b>{day.getDate()}</b>
        {day.toLocaleDateString("hr-HR", { month: "short" })}
      </div>
      <div>
        <time dateTime={day.toISOString()}>{date(item.stamp)}</time>
        <h3>{item.title}</h3>
        {item.body && <p>{item.body}</p>}
      </div>
    </article>
  );
}
function Home() {
  const [playing, play] = useState<Item | null>(null);
  const [data, set] = useState<Data>(),
    [failed, fail] = useState(false);
  useEffect(() => {
    const refresh = () =>
      api()
        .then((d) => {
          set(d);
          fail(false);
        })
        .catch(() => fail(true));
    refresh();
    const id = setInterval(refresh, 15000);
    return () => clearInterval(id);
  }, []);
  const empty = failed
    ? "Sadržaj trenutačno nije dostupan."
    : !data
      ? "Učitavanje…"
      : "";
  return (
    <>
      <main>
        <section className="hero">
          <div>
            <small>
              <AudioLines /> AI glazba po narudžbi
            </small>
            <h1>
              Tvoja priča.
              <br />
              Tvoja <em>pjesma.</em>
            </h1>
            <p>
              Od nekoliko riječi do personalizirane AI pjesme. Za rođendane,
              ljubav i sve što želiš reći glazbom.
            </p>
            <div className="actions">
              <a className="btn orange" href="#kontakt">
                Naruči pjesmu <ArrowUpRight />
              </a>
              <a href="#video">
                <Play size={16} fill="currentColor" /> Poslušaj radove
              </a>
            </div>
          </div>
          <figure>
            <img src="/slusalice.png" alt="Narančaste studijske slušalice" />
            <a href={channel} target="_blank" rel="noreferrer">
              <Youtube /> @SlusalicaAI <ArrowUpRight size={16} />
            </a>
          </figure>
        </section>
        <section id="video">
          <div className="line">
            <h2>Najnoviji videi</h2>
            <a href={channel + "/videos"}>
              YouTube kanal <ArrowUpRight />
            </a>
          </div>
          {data?.videos.length ? (
            <div className="grid">
              {playing && (
                <dialog
                  className="player"
                  aria-label={playing.title}
                  ref={(node) => {
                    if (node && !node.open) node.showModal();
                  }}
                  onClose={() => play(null)}
                >
                  <div className="line">
                    <strong>{playing.title}</strong>
                    <button onClick={() => play(null)}>Zatvori</button>
                  </div>
                  <iframe
                    title={playing.title}
                    src={
                      "https://www.youtube-nocookie.com/embed/" +
                      playing.id +
                      "?autoplay=1&playsinline=1"
                    }
                    allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                    allowFullScreen
                    referrerPolicy="strict-origin-when-cross-origin"
                  />
                  <a
                    href={"https://www.youtube.com/watch?v=" + playing.id}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Otvori na YouTubeu <ArrowUpRight />
                  </a>
                </dialog>
              )}
              {data.videos.map((v) => (
                <button
                  className="videoCard"
                  key={v.id}
                  onClick={() => play(v)}
                  aria-label={"Pokreni " + v.title}
                >
                  <div className="cover">
                    <Play fill="currentColor" />
                    <img
                      loading="lazy"
                      src={"https://i.ytimg.com/vi/" + v.id + "/hqdefault.jpg"}
                      alt=""
                    />
                  </div>
                  {v.title}
                </button>
              ))}
            </div>
          ) : (
            <a className="fallback" href={channel + "/videos"}>
              <Youtube size={36} />
              {empty || "Pogledaj najnovije pjesme na kanalu @SlusalicaAI"}{" "}
              <ArrowUpRight />
            </a>
          )}
        </section>
        <div className="pair news">
          {["Objava", "Događaj"].map((k, i) => {
            const items = data?.items.filter((t) => t.kind === k) || [];
            if (i) items.reverse();
            return (
              <section key={k} id={i ? "raspored" : "objave"}>
                <h2>
                  {i ? <CalendarDays /> : <Newspaper />}
                  {i ? "Raspored izlazaka" : "Objave"}
                </h2>
                {items.length ? (
                  items.map((t) =>
                    i ? (
                      <Release key={t.id} item={t} />
                    ) : (
                      <article key={t.id}>
                        <time>{date(t.stamp)}</time>
                        <h3>{t.title}</h3>
                        <PostText body={t.body} />
                      </article>
                    ),
                  )
                ) : (
                  <p>
                    {empty ||
                      (i
                        ? "Još nema najavljenih pjesama."
                        : "Još nema objava.")}
                  </p>
                )}
              </section>
            );
          })}
        </div>
        <Contact />
      </main>
    </>
  );
}
const SonicStudio = lazy(() => import("./studio/SonicStudio"));
const CloudStudio = lazy(() => import("./studio/CloudStudio"));
const Studio = lazy(() => import("./studio/Studio"));
function Admin() {
  const [engine, setEngine] = useState("local");
  const cloud = engine === "ace";
  const [studio, showStudio] = useState(false);
  const [opened, open] = useState(false);
  const [release, selectRelease] = useState(false);
  const [busy, wait] = useState(false);
  const [key, set] = useState(""),
    [data, load] = useState<Data>(),
    [note, say] = useState("");
  const [restoring, restore] = useState(true);
  const signedIn = !!data;
  async function logout() {
    try {
      await api("logout", {});
      localStorage.setItem("admin-logout", String(Date.now()));
      location.reload();
    } catch {
      say("Odjava nije uspjela. Provjeri vezu i pokušaj ponovno.");
    }
  }
  useEffect(() => {
    api("resume", {})
      .then(() => update())
      .catch(() => {})
      .finally(() => restore(false));
  }, []);
  useEffect(() => {
    if (!signedIn) return;
    let active = true,
      expiry = 0,
      debounce = 0,
      lastSent = 0,
      dirty = false;
    const lock = () => {
      if (active) location.reload();
    };
    function schedule(ms: number) {
      clearTimeout(expiry);
      expiry = window.setTimeout(verify, ms);
    }
    async function verify() {
      try {
        const session = await api("resume", {});
        if (active) schedule(session.remaining);
      } catch {
        lock();
      }
    }
    async function touch() {
      clearTimeout(debounce);
      if (!dirty) return;
      dirty = false;
      lastSent = Date.now();
      try {
        const session = await api("touch", {});
        if (active) schedule(session.remaining);
      } catch {
        if (active) verify();
      }
    }
    function activity(e: Event) {
      if (!e.isTrusted || document.hidden) return;
      dirty = true;
      clearTimeout(debounce);
      if (Date.now() - lastSent >= 30000) void touch();
      else debounce = window.setTimeout(touch, 1500);
    }
    function visibility() {
      if (document.hidden) void touch();
      else void verify();
    }
    function storage(e: StorageEvent) {
      if (e.key === "admin-logout") lock();
    }
    const events = [
      "pointerdown",
      "pointermove",
      "keydown",
      "wheel",
      "touchstart",
      "input",
    ];
    events.forEach((name) =>
      window.addEventListener(name, activity, { passive: true }),
    );
    window.addEventListener("storage", storage);
    window.addEventListener("admin-expired", lock);
    window.addEventListener("pagehide", touch);
    window.addEventListener("pageshow", verify);
    document.addEventListener("visibilitychange", visibility);
    void verify();
    return () => {
      active = false;
      clearTimeout(expiry);
      clearTimeout(debounce);
      events.forEach((name) => window.removeEventListener(name, activity));
      window.removeEventListener("storage", storage);
      window.removeEventListener("admin-expired", lock);
      window.removeEventListener("pagehide", touch);
      window.removeEventListener("pageshow", verify);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [signedIn]);
  const entries =
    data?.items.filter((t) => t.kind === (release ? "Događaj" : "Objava")) ||
    [];
  if (release)
    entries.sort(
      (a, b) =>
        Number(a.stamp < Date.now()) - Number(b.stamp < Date.now()) ||
        a.stamp - b.stamp,
    );
  async function update(payload?: object) {
    try {
      if (payload) await api("read", payload);
      load(await api("read"));
      say(payload ? "Spremljeno." : "");
      return true;
    } catch (e) {
      say(error(e));
      return false;
    }
  }
  return (
    <main className="admin">
      <h2>Administracija</h2>
      {restoring ? (
        <p>Provjeravam prijavu…</p>
      ) : !data ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            api("login", {}, key)
              .then(() => {
                set("");
                return update();
              })
              .catch((e) => say(error(e)));
          }}
        >
          <label>
            Lozinka
            <input
              required
              type="password"
              value={key}
              onChange={(e) => set(e.target.value)}
            />
          </label>
          <button>Prijava</button>
        </form>
      ) : (
        <>
          <div className="actions">
            <button
              aria-pressed={studio}
              onClick={() => {
                open(true);
                showStudio(!studio);
              }}
            >
              <AudioLines size={18} />
              {studio ? "Natrag na portal" : "Studio"}
            </button>
            {!studio && <button onClick={() => update()}>Osvježi</button>}
            <button onClick={logout}>Odjava</button>
          </div>
          <div hidden={!studio}>
            {opened && (
              <Suspense fallback={<p>Učitavam Studio…</p>}>
                <div className="tabs">
                  <button
                    aria-pressed={engine === "local"}
                    onClick={() => setEngine("local")}
                  >
                    Lokalni Studio
                  </button>
                  <button aria-pressed={cloud} onClick={() => setEngine("ace")}>
                    ACE-Step 1.5
                  </button>
                  <button
                    aria-pressed={engine === "sonic"}
                    onClick={() => setEngine("sonic")}
                  >
                    Sonic v6.1
                  </button>
                </div>
                <div hidden={engine !== "sonic"}>
                  <SonicStudio
                    visible={studio && engine === "sonic"}
                    request={(body) => api("read", body)}
                  />
                </div>
                <div hidden={engine !== "local"}>
                  <Studio compose={(body) => api("read", body)} />
                </div>
                <div hidden={!cloud}>
                  <CloudStudio
                    visible={studio && cloud}
                    request={(body) => api("read", body)}
                  />
                </div>
              </Suspense>
            )}
          </div>
          <div hidden={studio}>
            <div className="tabs">
              <button
                aria-pressed={!release}
                onClick={() => {
                  selectRelease(false);
                  say("");
                }}
              >
                <Newspaper size={18} /> Objave
              </button>
              <button
                aria-pressed={release}
                onClick={() => {
                  selectRelease(true);
                  say("");
                }}
              >
                <CalendarDays size={18} /> Raspored
              </button>
            </div>
            {[false, true].map((song) => (
              <div key={String(song)} hidden={release !== song}>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const f = e.currentTarget,
                      b = Object.fromEntries(new FormData(f));
                    const when = new Date(String(b.date) || Date.now());
                    if (!Number.isFinite(when.getTime()))
                      return say("Provjeri datum i vrijeme.");
                    wait(true);
                    const ok = await update({
                      ...b,
                      kind: song ? "Događaj" : "Objava",
                      date: when.toISOString(),
                    });
                    wait(false);
                    if (ok) {
                      f.reset();
                      say(
                        song
                          ? "Pjesma je dodana u raspored."
                          : when.getTime() > Date.now()
                            ? "Objava je zakazana."
                            : "Objava je objavljena.",
                      );
                    }
                  }}
                >
                  <h3>
                    {song ? "Najavi izlazak pjesme" : "Nova objava ili članak"}
                  </h3>
                  <label>
                    {song ? "Naziv pjesme" : "Naslov"}
                    <input name="title" required maxLength={150} />
                  </label>
                  <label>
                    {song
                      ? "Opis pjesme (neobavezno)"
                      : "Tekst objave ili članka"}
                    <textarea
                      name="body"
                      required={!song}
                      rows={song ? 3 : 10}
                      maxLength={song ? 5000 : 30000}
                    />
                  </label>
                  <label>
                    {song
                      ? "Datum i vrijeme izlaska"
                      : "Datum i vrijeme objave (prazno za odmah)"}
                    <input type="datetime-local" name="date" required={song} />
                  </label>
                  <span>
                    {song
                      ? "Najava se odmah prikazuje u rasporedu i ostaje do izlaska pjesme."
                      : "Za zakazivanje objave odaberi budući termin."}{" "}
                    Vrijeme je lokalno (
                    {Intl.DateTimeFormat().resolvedOptions().timeZone}).
                  </span>
                  <button disabled={busy}>
                    {song ? "Dodaj u raspored" : "Spremi"}
                  </button>
                </form>
              </div>
            ))}
          </div>
        </>
      )}
      {!studio && <strong role="status">{note}</strong>}
      {data && !studio && (
        <div className="pair news">
          <section>
            <h2>{release ? "Raspored pjesama" : "Moje objave"}</h2>
            {!entries.length && (
              <p>{release ? "Nema najavljenih pjesama." : "Nema objava."}</p>
            )}
            {entries.map((t) => (
              <article key={t.id}>
                {release
                  ? t.stamp > Date.now()
                    ? "Najavljeno"
                    : "Termin prošao"
                  : t.stamp > Date.now()
                    ? "Zakazano"
                    : "Objavljeno"}{" "}
                · {date(t.stamp)}
                <h3>{t.title}</h3>
                {t.body && <PostText body={t.body} />}
                <button
                  onClick={() =>
                    confirm("Izbrisati?") &&
                    update({ action: "delete", id: t.id })
                  }
                >
                  Izbriši
                </button>
              </article>
            ))}
          </section>
          <section>
            <h2>Pristiglo ({data.inbox.length})</h2>
            {data.inbox.map((m) => (
              <article key={m.id}>
                {m.kind} · {date(m.stamp)} · {m.id.slice(0, 8)}
                <h3>{m.name}</h3>
                <a href={"mailto:" + encodeURIComponent(m.email)}>{m.email}</a>
                <p>{m.body}</p>
                <button onClick={() => update({ action: "done", id: m.id })}>
                  {m.done ? "Obrađeno · Vrati" : "Označi obrađenim"}
                </button>
              </article>
            ))}
          </section>
        </div>
      )}
    </main>
  );
}
const admin = location.pathname.startsWith("/admin");
createRoot(document.getElementById("root")!).render(
  <>
    <header>
      <a className="brand" href="/">
        <Headphones strokeWidth={2.6} />
        Slušalica <em>AI</em>
      </a>
      {!admin && <Navigation />}
    </header>
    {admin ? <Admin /> : <Home />}
    <footer>
      © Slušalica AI
      <a href="/admin">Administracija</a>
    </footer>
  </>,
);
function Navigation() {
  return (
    <>
      <nav>
        <a href="#video">Videi</a>
        <a href="#objave">Objave</a>
        <a href="#raspored">Raspored</a>
        <a href="#kontakt">Kontakt</a>
      </nav>
      <a className="btn" href="#kontakt">
        Naruči pjesmu <ArrowUpRight />
      </a>
    </>
  );
}
