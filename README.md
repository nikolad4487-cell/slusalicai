# Slušalica AI

Portal je na `/`, administracija na `/admin`. Stara adresa `/studio` vodi na početnu stranicu.

## Lokalni portal

Koristi Node.js 24 i `npm ci`. Za pristup administraciji u lokalnom `.env.local` postavi `ADMIN_PASSWORD` na dugu nasumičnu lozinku (npr. generiranu naredbom `openssl rand -hex 32`). Ponovno pokreni `npm run dev`. Bez lozinke prijava je zatvorena. Lozinku ne stavljaj u Git ili varijable s prefiksom VITE_. Lokalni poslužitelj automatski stvara bazu `~/.slusalicai.db`. Ne objavljuj razvojni poslužitelj na internetu.

Pokreni `npm test`, `npm run build` i `npm run test:portal`. Test portala koristi zasebnu memorijsku bazu, testni YouTube feed, Chromium i port 5193.

## Objava na slusalicai.osc.hr

1. Uvezi repozitorij u Vercel kao Vite projekt s Node.js 24. Uključi funkciju `api/portal.js` iz repozitorija. Sam statički sadržaj iz dist nije dovoljan.
2. U Supabase projektu otvori **Connect → Transaction pooler** i kopiraj PostgreSQL URI s portom 6543. Zamijeni [YOUR-PASSWORD] lozinkom baze uz URL kodiranje posebnih znakova. U Vercel → Settings → Environment Variables spremi cijeli URI kao `SUPABASE_DB_URL` i zasebnu lozinku za administraciju kao `ADMIN_PASSWORD`. Obje vrijednosti su tajne, bez prefiksa VITE_. Koristi odvojene baze za test i produkciju. Pokreni Redeploy. Prvi zahtjev na /api/portal stvara shemu `slusalicai` i tablice. Ne izlaži shemu putem Data API-ja. Stari podaci iz drugih baza ne prenose se automatski.
   Ako API vrati `DB_TLS`, u Supabase → Database → Settings → SSL Configuration preuzmi CA certifikat. U Vercelu za Production dodaj `SUPABASE_DB_CA` i zalijepi cijeli PEM s redovima BEGIN CERTIFICATE i END CERTIFICATE. Pokreni Redeploy. Koristi samo javni CA certifikat svog projekta. Provjera identiteta poslužitelja ostaje uključena. Za `DB_CA_INVALID` provjeri format, a za ponovljeni `DB_TLS` provjeri razlog u Vercel Logs.
3. Preporučeno je postaviti `YOUTUBE_CHANNEL_ID` na ID iz naprednih postavki kanala @SlusalicaAI (24 znaka, počinje s UC). Bez njega poslužitelj pokušava pronaći ID na javnoj stranici kanala. Kad netko otvori portal, poslužitelj provjerava kanal svakih 30 sekundi kao rezervu za YouTube WebSub obavijesti. Posjetitelji vide do 12 najnovijih spremljenih poveznica. Ako YouTube nije dostupan, ostaju prethodni rezultati ili poveznica na kanal. Uklonjeni videi ne brišu se automatski iz baze.
   Za YouTube Data API v3 uključi API u Google Cloud konzoli i na Vercelu postavi poslužiteljski ključ `YOUTUBE_API_KEY` ograničen na YouTube Data API v3. Zadrži `YOUTUBE_CHANNEL_ID`. Nakon nove objave provjeri `youtube` u odgovoru /api/portal. API_OK znači uspješan dohvat, RSS_FALLBACK znači da je uspio samo RSS, a OK označava RSS bez ključa. Ugrađeni player ovisi o dopuštenjima videa.
   U produkciji prvi posjet i dnevni Vercel Cron automatski pokreću ili obnavljaju WebSub pretplatu za https://www.slusalicai.osc.hr/api/portal?websub=1. Polje notifications pokazuje ACTIVE nakon potvrde, PENDING dok čeka potvrdu, ERROR za pogrešku ili OFF izvan produkcije i bez valjanog ID-a. Kod promjene domene ažuriraj callback u server/websub.js.
4. Nakon objave dodaj domenu u postavkama projekta i unesi DNS zapis koji Vercel prikaže kod upravitelja domene osc.hr. Provjeri HTTPS, `/api/portal` (connected treba biti true za uspješnu sinkronizaciju), probnu narudžbu i prijavu. Prije primanja stvarnih podataka dodaj podatke voditelja obrade, politiku privatnosti i rokove čuvanja te postavi ograničenja zahtjeva na hostingu.

U administraciji datum prati lokalno vrijeme preglednika. Prazan datum objavljuje odmah. U kartici Objave možeš pisati i zakazivati članke. U kartici Raspored upiši naziv pjesme i budući termin izlaska. Najava je javna do tog termina. Raspored ne zakazuje video na YouTubeu. Otvorena početna stranica osvježava se svakih 15 sekundi. Za nove poruke u administraciji pritisni Osvježi. Odgovor pošalji klikom na e-mail. Narudžba pokreće dogovor o izradi, bez naplate i automatskog slanja e-maila.

## Privatni Studio

Prijavi se na `/admin` i otvori Studio. Zahtjev za skladanje prolazi istu poslužiteljsku provjeru kao objave. Javni `/studio` i dalje vodi na početnu stranicu. Studio nema plaćeni glazbeni API. Opis i tekst obrađuje poslužitelj aplikacije bez upisa u bazu. Učitane snimke ostaju u pregledniku. Poslužitelj sintetizira izgovor pojedinih stihova, a preglednik spaja vokal, glazbu i video. Preuzmi rezultate prije osvježavanja ili odjave.

- Nova skladba koristi mali neuronski model za odabir tonova. Težine se mogu ponovno izraditi naredbom `python3 scripts/train-melody.py` uz NumPy. Model uči na sintetičkim primjerima. Odabir stila, tempa i raspoloženja koristi ključne riječi iz opisa. Pratnja i vokal su sintetizirani. Za izgovor koristi se eSpeak NG na poslužitelju (hrvatski ili engleski). Vokal ostaje sintetički. Studio rasteže samoglasnike prema melodiji i čuva suglasnike. Bez teksta nastaje instrumental.
- Trajanje se računa iz cijelog teksta. Automatski način od 16 fraza cilja najmanje 3 minute. Možeš odabrati 3, 4, 5 ili 6 minuta. Ako treba više vremena, Studio produljuje pjesmu do 10 minuta. Za dulji tekst javlja pogrešku prije izrade. Oznake poput [Refren] i [Strofa] stavi u zasebne retke, a svaki ponovljeni dio napiši u cijelosti.
- Za vokal preko vlastite podloge zadaj tempo i tonalitet. Slogovi prate cijelu duljinu podloge bez prepoznavanja akorda ili izdvajanja starog vokala.
- Za gotovu snimku odaberi zadržavanje originala. Opcionalni Whisper preuzima se iz Hugging Facea u preglednik i prepoznaje riječi u odsječcima po 25 sekundi. Pjevanje i glasna pratnja mogu smanjiti točnost. Moguće je rasporediti vlastiti tekst približno i ispraviti sekunde i tekst.
- WAV za novu glazbu, SRT za titlove i WebM za video s titlovima ili bez njih. Za WebM koristi aktualni Chrome na računalu preko HTTPS-a s podrškom za WebCodecs VP9 i Opus. Najdulje trajanje je deset minuta i izvoz se odvija u memoriji.

Pokreni `npm run test:studio` za provjeru prijave, generiranja, prijenosa i titlova. Za provjeru cijelog izvoza pokreni `EXPORT_TEST=1 npm run test:studio`.

## Privatni generator u oblaku

U administraciji odaberi Studio → ACE-Step 1.5. [Postavljanje Modala, Supabasea i privatne pohrane pjesama](cloud/README.md). Dok ne povežeš Modal, pokretanje je isključeno.
