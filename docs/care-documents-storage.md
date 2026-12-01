# Opieka: dokumenty i pliki w Azure Blob Storage

Plan migracji plików modułu opieki (zdjęcia, paragony, potwierdzenia przelewów,
dokumenty) z PostgreSQL do Azure Blob Storage. W Postgresie zostaje indeks
z metadanymi.

## Stan dzisiaj

- `care_photos.image_data bytea`: plik siedzi w bazie. Serwer przepisuje go
  przez `sharp` na JPEG o boku najwyżej 1024 px i jakości 65
  (`lib/server/care-photos-repository.ts`).
- Oryginał nie jest zapisywany. Paragon albo potwierdzenie przelewu po
  zmniejszeniu bywa nieczytelny, więc nie nadaje się na dowód ani do późniejszego
  odczytu przez OCR/AI.
- Obsługiwane są tylko obrazy, bez PDF-ów i dokumentów.
- Dowodem wydatku jest `care_expenses.photo_id`, czyli jeden plik na wpis.

## Cel

1. Oryginał każdego pliku leży w Blob Storage, a obok niego podgląd: JPEG
   1024 px plus miniatura.
2. Postgres trzyma tylko indeks: właściciela, typ, rozmiar, sumę SHA-256,
   ścieżki blobów, EXIF/miejsce, opis, status i powiązania.
3. Wpis, czyli wydatek, alimenty albo wydarzenie, może mieć wiele plików.
   Potwierdzenie to plik powiązany z wpisem rolą `proof`.
4. Później dokument przechodzi przez Azure AI Document Intelligence i model
   LLM, który proponuje dopasowanie do wpisu albo nowy wpis. Decyzja zawsze
   należy do użytkownika. Na MVP wszystko odbywa się ręcznie.

## Model danych (migracja 055+)

```sql
create table care_files (
  id uuid primary key,
  owner_user_id uuid not null references app_users(id) on delete cascade,
  kind text not null check (kind in ('photo', 'document')),
  mime_type text not null,
  original_name text not null default '',
  byte_size bigint not null,
  sha256 text not null,                      -- dowód integralności, deduplikacja
  blob_original text not null,               -- np. care/<owner>/<id>/original.pdf
  blob_preview text,                         -- JPEG 1024 px (obrazy, 1. strona PDF)
  blob_thumb text,
  width integer, height integer, page_count integer,
  taken_at timestamptz, latitude double precision, longitude double precision,
  exif jsonb not null default '{}'::jsonb,
  description text not null default '',
  status text not null default 'pending' check (status in ('pending', 'confirmed')),
  -- miejsce na przyszłe przetwarzanie (Document Intelligence / LLM)
  extraction_status text not null default 'none'
    check (extraction_status in ('none', 'queued', 'done', 'failed')),
  extraction jsonb,                          -- wynik OCR/DI i propozycja modelu
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_user_id, sha256)
);

-- Plik ↔ wpis (wiele do wielu); role: proof (dowód), attachment, receipt.
create table care_file_links (
  file_id uuid not null references care_files(id) on delete cascade,
  owner_user_id uuid not null references app_users(id) on delete cascade,
  target_type text not null check (target_type in ('expense', 'event_group', 'series')),
  target_id text not null,
  role text not null default 'attachment' check (role in ('proof', 'attachment', 'receipt')),
  created_at timestamptz not null default now(),
  primary key (file_id, target_type, target_id)
);
```

Statusy potwierdzenia (`expenseStatus`) dalej liczymy po stronie aplikacji:
wpis jest potwierdzony, kiedy ma co najmniej jeden link `proof`.
`care_expenses.photo_id` zostaje jako kolumna przejściowa do czasu, aż kod
przestanie z niej czytać.

## Blob Storage

- Konto `stclimberbook<env>`, kontener `care-files` z dostępem prywatnym.
- Aplikacja w App Service łączy się przez managed identity z rolą
  *Storage Blob Data Contributor* na kontenerze. Klucze konta są wyłączone.
- Lokalnie używamy Azurite w docker-compose; konfiguracja z `.env`
  (`AZURE_STORAGE_ACCOUNT_URL`, `AZURE_STORAGE_CONTAINER`).
- Odczyt idzie przez nasze API, które sprawdza właściciela i zwraca
  przekierowanie na krótki (np. 5 min) SAS z delegacją użytkownika. Publicznych
  URL-i nie ma.
- Ścieżka bloba: `care/<owner_user_id>/<file_id>/{original,preview.jpg,thumb.jpg}`.
- Soft delete i wersjonowanie bloba są włączone (retencja np. 30 dni). Usunięcie
  wpisu w aplikacji kasuje rekord indeksu i bloby.

## Przepływ uploadu

1. Klient wysyła plik do `/api/care/files`. Limit wynosi 25 MB; dozwolone są
   obrazy, HEIC i PDF.
2. Serwer liczy SHA-256. Jeśli taki plik już istnieje, zwraca istniejący rekord.
3. Serwer wysyła oryginał do bloba, a z obrazu (lub 1. strony PDF) robi podgląd
   i miniaturę.
4. Rekord `care_files` dostaje status `pending` i trafia do „Do zatwierdzenia”,
   tak jak dziś zdjęcia.
5. Użytkownik opisuje plik i łączy go ręcznie z wpisem, np. „to potwierdzenie
   alimentów za grudzień”.

## Migracja istniejących zdjęć

1. Migracja 055 tworzy `care_files` i `care_file_links`, bez usuwania starych
   kolumn.
2. Skrypt `scripts/migrate-care-photos-to-blob.mjs` działa idempotentnie,
   partiami. Każdy rekord `care_photos` przerabia tak:
   - wysyła `image_data` jako `original.jpg` i jako `preview.jpg`; oryginałów
     nie ma, więc to najlepsza dostępna kopia;
   - zakłada `care_files` z tym samym `id`, żeby nie zmieniać URL-i;
   - przepisuje `care_expenses.photo_id` na link `proof` lub `receipt`, a
     `group_id` zdjęcia na link `event_group`.
3. API zdjęć czyta najpierw z `care_files`, a w razie braku wraca do
   `care_photos`. Odczyt działa podwójnie przez jedno wydanie.
4. Po sprawdzeniu produkcji migracja 05x usuwa `care_photos.image_data`, a
   potem całą tabelę.

## Etap późniejszy (nie MVP)

- Kolejka zadań, np. Azure Storage Queue: po uploadzie `extraction_status = queued`.
- Worker wywołuje Azure AI Document Intelligence (modele `prebuilt-receipt`,
  `prebuilt-invoice`, `prebuilt-layout`). Wynik trafia do `care_files.extraction`.
- Model LLM (Azure AI Foundry) dostaje wynik DI i listę otwartych wpisów, np.
  niepotwierdzone alimenty i plany. Zwraca propozycję: „pasuje do wpisu X”
  albo „nowy wydatek: data, kwota, kategoria, na kogo”, z uzasadnieniem i
  pewnością.
- Propozycja pojawia się w „Do zatwierdzenia” jako sugestia. Bez akceptacji
  użytkownika nic nie trafia na oś ani do kalendarza.
