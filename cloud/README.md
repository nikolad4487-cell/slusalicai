# Privatni ACE-Step 1.5

Generator se otvara nakon prijave na `/admin` kroz **Studio → ACE-Step 1.5**. Javni obrazac narudžbe ne pokreće GPU. Lokalni Studio ostaje dostupan bez Modala. Za aktivaciju treba jednom postaviti infrastrukturu ispod. GitHub i Vercel sami ne objavljuju Modal aplikaciju.

## Hugging Face ZeroGPU (probno)

Za rad bez Modala postavi u Vercelu za Production `HF_TOKEN` (osobni Read token) i četiri varijable `STORAGE_*` opisane ispod. Za ovu opciju unesi ih u Vercel umjesto u Modal. Koristi samo poslužiteljske varijable, bez prefiksa VITE_. Postavi `ACE_DAILY_LIMIT` za broj gotovih pjesama i aktivnih zadataka dnevno po UTC-u (zadano 3) i ponovno objavi projekt. Prisutnost HF_TOKEN bira Hugging Face i isključuje slanje novih zahtjeva na Modal. Neuspjeli zadaci automatski oslobađaju mjesto. Kvota ZeroGPU-a je zasebna. Ako Space umjesto MP3 vrati WAV ili FLAC, Studio čuva izvorni format do 50 MB.

Admin šalje prompt i stihove javnom Spaceu ACE-Music/Ace-Step-v1.5. Ne šalji povjerljive podatke. Za prvu provjeru odaberi 30 sekundi i MP3. Studio provjerava status dok je otvoren. Provjera statusa dohvaća rezultat i sprema ga u privatni bucket songs. Ako zatvoriš Studio, otvori ga ponovno što prije jer rezultat na Spaceu može isteći. Ako provjera istekne, provjeri status prije novog generiranja. Trajanje je zahtjev modelu i ne jamči da će svi stihovi biti otpjevani. Promjene javnog API-ja ili ograničenja reda mogu prekinuti rad.

## 1. Privatni Supabase Storage

U projektu otvori Storage i stvori privatni bucket `songs`. U postavkama Storagea uključi S3 ako je potrebno i izradi S3 ključ. U Modalu pod **Secrets → Custom** spremi `slusalicai-storage` s četiri vrijednosti.

- `STORAGE_ENDPOINT` je cijeli S3 Endpoint iz Supabasea, uključujući `/storage/v1/s3`.
- `STORAGE_REGION` je Region iz istog prikaza.
- `STORAGE_ACCESS_KEY_ID` i `STORAGE_SECRET_ACCESS_KEY` su Access Key ID i Secret Access Key.

S3 ključevi imaju pristup svim spremnicima projekta i zaobilaze RLS. Čuvaj ih samo na poslužitelju. Nemoj ih slati u chat ili spremati u repozitorij. Ne koristi lozinku baze. Za provjeru rada odaberi MP3 i 30 sekundi. Provjeri kvotu i ograničenje veličine datoteke prije izrade dugog WAV-a.

Modal sprema snimke u `songs` pod `tracks/<uuid>.mp3` ili `.wav`. Svatko s potpisanom poveznicom može je koristiti do isteka nakon 15 minuta.

## 2. Modal

Provjeri cijenu GPU-a, pohrane i raspoloživu kvotu na svom računu. Postavi ograničenje potrošnje na računu ako je dostupno. Učitaj samo izvorni kod iz repozitorija. Sa stroja s Pythonom 3.11 ili 3.12 pokreni iz korijena projekta.

```sh
python -m venv .venv
# Windows PowerShell
.venv\Scripts\Activate.ps1
# Na Linuxu i macOS-u umjesto prethodne naredbe
# source .venv/bin/activate
python -m pip install -r cloud/requirements.txt
python cloud/test_worker.py
python -m modal setup
python -m modal deploy cloud/ace_modal.py
```

Izgradnja preuzima izvornu verziju ACE-Stepa iz priložene arhive po Git reviziji i pripadajuće težine na Modal. Nakon objave sačuvaj HTTPS adresu funkcije `gateway` koja završava na `.modal.run`. U postavkama Modala stvori **Proxy Auth Token** za zaštićeni web endpoint. Token CLI-ja ima druga ovlaštenja i ne pripada Vercelu.

## 3. Vercel

U Production varijable uz postojeće `ADMIN_PASSWORD`, `SUPABASE_DB_URL` i certifikat dodaj sljedeće. Nijedna se ne smije zvati VITE_*.

| Varijabla | Vrijednost |
|---|---|
| ACE_MODAL_URL | Adresa gateway funkcije s https:// |
| ACE_MODAL_KEY | Modal-Key iz Proxy Auth Tokena |
| ACE_MODAL_SECRET | Modal-Secret iz istog tokena |
| ACE_DAILY_LIMIT | Počni s 1 za probu. Zadano je 3. Vrijednost 0 zaustavlja nova generiranja. |

Pokreni Redeploy. Backend u privatnoj shemi Supabasea automatski stvara tablicu acesongs. Pohranjuje naslov, format, vrijeme, trajanje, identifikatore i status. Prikazuje zadnjih 50 zapisa. Tekst i opis šalju se Modalu radi obrade. Provjeri postavke zadržavanja podataka i logova prije unosa povjerljivih stihova.

## 4. Provjera

- Bez prijave gumb mora biti skriven. API mora odbiti akcije ace.create, ace.history i ace.status bez administratorske lozinke.
- Nakon prijave odaberi probu od 30 sekundi, hrvatski i jedan glas. Upiši vlastiti kratki tekst s riječima koje sadrže č, ć, dž, đ, š i ž. Tek potvrda u pregledniku šalje zadatak na GPU. Preslušaj početak i kraj te usporedi riječi i naglaske s unosom. Provjeri i preuzimanje. Za drugi glas ponovi test ako imaš budžet.
- Za instrumental odaberi opciju Instrumental. Prazni stihovi uz odabran vokal aktiviraju ACE-ov model za pisanje stihova. Odabir glasa, trajanja i izgovora je uputa modelu. Rezultat može odstupati. Unos je ograničen na 4095 znakova i nema automatskog rezanja. Titlovi su dostupni lokalno nakon preuzimanja snimke.
- GPU L40S obrađuje po jedan zadatak. Modal zadržava topli spremnik oko 60 sekundi. Zahtjevi mogu čekati u redu. Zatvaranje preglednika ne prekida obradu. Osvježavanje statusa ne pokreće novo generiranje. Pri nepoznatom ishodu provjeri Modal i Supabase Storage prije ponovnog slanja.
- Za Modal dnevna granica odnosi se na pokušaje slanja kroz portal, uključujući neuspjele zahtjeve, po UTC danu. Ne ograničava iznos na računu. Izravni pozivi s Modal vjerodajnicama zaobilaze Vercel pa ih čuvaj kao tajne.

## Sonic v6.1 preko AIMusicAPI-ja

U Vercelu za Production postavi sljedeće varijable i ponovno objavi projekt.

- **Secret** — `AIMUSICAPI_KEY`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY`
- **Config** — `AIMUSICAPI_MODEL=sonic-v6-1`, `STORAGE_ENDPOINT`, `STORAGE_REGION`

Koristi isti privatni bucket `songs`. Sonic radi neovisno o HF_TOKEN i postavkama Modala. U administraciji otvori Studio → Sonic v6.1. Provjera stanja kredita ne pokreće generiranje. Procjena od 14 kredita za dvije verzije temelji se na dostavljenom cjeniku. Stvarnu naplatu određuje AIMusicAPI. Ograničenje ACE_DAILY_LIMIT vrijedi samo za ACE-Step.

Nakon potvrde Studio šalje naslov, opis, stihove i odabir vokala i jezika vanjskom servisu. U bazi čuva naslov, vrijeme, identifikator zahtjeva i status. Dok je kartica Sonic otvorena, Studio do 15 minuta provjerava dovršetak i sprema dvije završne MP3 snimke. Ako zatvoriš Studio, ponovno ga otvori što prije i odaberi **Provjeri status**. Zahtjev s nepoznatim ishodom provjeri u AIMusicAPI nadzornoj ploči prije novog slanja. Potpisane poveznice vrijede 15 minuta.

Pokreni `npm run test:sonic` za lokalnu provjeru sa simuliranim odgovorima bez potrošnje kredita.

### Cover postojeće verzije

Otvori spremljenu Sonic pjesmu i odaberi **Napravi cover** uz željenu verziju. Studio pokušava dohvatiti opis, stihove i trajanje iz prethodnog zadatka na AIMusicAPI-ju. Ako ti podaci više nisu dostupni, ručno upiši opis i tekst. Promjena jezika prilagođava oznaku Croatian ili English u opisu. Prijevod stihova upiši sam.

Provjera dohvaća završni audio_url iz izvornog zadatka i provjerava početak MP3 snimke bez generiranja. Ako poveznica više nije dostupna, Studio zaustavlja slanje i zadržava kopiju u Supabaseu. Potvrda od 14 kredita šalje izvornu poveznicu odabrane verzije na `/api/v1/sonic/upload-cover`. Za Sonic v6.1 koristi se naziv `chirp-v6.1` iz dokumentacije tog poziva. Izvor smije trajati do osam minuta. Ciljano trajanje može biti od 10 do 360 sekundi. Utjecaj snimke postavljen je na 0,95 i eksperimentalnost na 0,1. Točan tempo i aranžman mogu se promijeniti. Cover dobiva vlastiti identifikator i zasebne datoteke. Otvaranje povijesti i odabir predloška ne pokreću generiranje.
