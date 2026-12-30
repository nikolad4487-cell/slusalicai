import { useEffect, useState, type FormEvent } from "react";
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
async function api(key = "", body?: object) {
  const res = await fetch("/api/portal", {
    method: body ? "POST" : "GET",
    headers: {
      ...(key ? { Authorization: "Bearer " + key } : {}),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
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
    const id = setInterval(refresh, 30000);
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
              <AudioLines /> AI glazbeni studio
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
                  {i ? "Raspored" : "Objave"}
                </h2>
                {items.length ? (
                  items.map((t) => (
                    <article key={t.id}>
                      <time>{date(t.stamp)}</time>
                      <h3>{t.title}</h3>
                      <p>{t.body}</p>
                    </article>
                  ))
                ) : (
                  <p>
                    {empty ||
                      (i
                        ? "Trenutačno nema najavljenih događaja."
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
function Admin() {
  const [key, set] = useState(""),
    [data, load] = useState<Data>(),
    [note, say] = useState("");
  async function update(payload?: object) {
    try {
      if (payload) await api(key, payload);
      load(await api(key));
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
      {!data ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            update();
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
            <button onClick={() => update()}>Osvježi</button>
            <button onClick={() => location.reload()}>Odjava</button>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const f = e.currentTarget,
                b = Object.fromEntries(new FormData(f));
              if (
                await update({
                  ...b,
                  date: new Date(String(b.date) || Date.now()).toISOString(),
                })
              )
                f.reset();
            }}
          >
            <label>
              Vrsta
              <select name="kind">
                <option>Objava</option>
                <option>Događaj</option>
              </select>
            </label>
            <label>
              Naslov
              <input name="title" required maxLength={150} />
            </label>
            <label>
              Tekst
              <textarea name="body" required maxLength={5000} />
            </label>
            <label>
              Datum i vrijeme (lokalno, prazno za odmah)
              <input type="datetime-local" name="date" />
            </label>
            <span>
              Događaj je vidljiv do termina. Objava postaje vidljiva od termina.
            </span>
            <button>Spremi</button>
          </form>
        </>
      )}
      <strong role="status">{note}</strong>
      {data && (
        <div className="pair news">
          <section>
            <h2>Plan objava</h2>
            {data.items.map((t) => (
              <article key={t.id}>
                {t.kind} · {date(t.stamp)}
                <h3>{t.title}</h3>
                <p>{t.body}</p>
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
      © Slušalica AI <a href="/studio">Video studio</a>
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
