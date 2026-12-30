# Privatni ACE-Step 1.5

Generator se otvara nakon prijave na `/admin` kroz **Studio → ACE-Step 1.5**. Javni obrazac narudžbe ne pokreće GPU. Lokalni Studio ostaje dostupan bez Modala. Za aktivaciju treba jednom postaviti infrastrukturu ispod. GitHub i Vercel sami ne objavljuju Modal aplikaciju.

## 1. Privatni Cloudflare R2

U Cloudflare R2 stvori spremnik za pjesme. Ne uključuj javni pristup ni r2.dev. Stvori S3 vjerodajnice s pravom čitanja i pisanja objekata samo u tom spremniku. U Modalu otvori **Secrets** i dodaj vlastiti secret naziva `slusalicai-r2` s četiri vrijednosti.

- `R2_ACCOUNT_ID` je identifikator Cloudflare računa.
- `R2_BUCKET` je naziv privatnog spremnika.
- `R2_ACCESS_KEY_ID` i `R2_SECRET_ACCESS_KEY` su R2 pristupni podaci za S3.

Spremnik koristi standardni R2 endpoint. Modal sprema audio pod `songs/<uuid>.mp3` ili `.wav`. Pristupne poveznice traju 15 minuta. Svaka osoba kojoj pošalješ takvu poveznicu može je koristiti do isteka.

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
- GPU L40S obrađuje po jedan zadatak. Modal zadržava topli spremnik oko 60 sekundi. Zahtjevi mogu čekati u redu. Zatvaranje preglednika ne prekida obradu. Osvježavanje statusa ne pokreće novo generiranje. Pri nepoznatom ishodu provjeri Modal i R2 prije ponovnog slanja.
- Dnevna granica odnosi se na pokušaje slanja kroz portal, uključujući neuspjele zahtjeve, po UTC danu. Ne ograničava iznos na računu. Izravni pozivi s Modal vjerodajnicama zaobilaze Vercel pa ih čuvaj kao tajne.
