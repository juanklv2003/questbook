# QuestBook - Project Context

> **Note for AI Agents**: This document is the single source of truth for the architecture, tech stack, and conventions of the QuestBook project. Read it carefully before making any structural changes or implementations.

## 1. Project Overview
QuestBook is an AI-powered flashcard generation and study application. It allows users to upload PDF documents or text, automatically generates flashcards using AI, and provides a study interface that evaluates user answers using AI to give accurate feedback and scores.

## 2. Tech Stack

### Backend (`backend`)
- **Runtime**: Node.js 24 (fijado en `.node-version` y `engines.node`; `pdf-parse` exige ≥ 22.3 y el driver de Neon ≥ 21 por el WebSocket global)
- **Framework**: Express.js 5
- **Language**: TypeScript
- **Database**: PostgreSQL (Neon) vía `@neondatabase/serverless` (`Pool` sobre WebSocket, queries SQL a mano)
- **AI Integration**: Google Generative AI (`@google/generative-ai`) con failover de claves y respaldo Groq
- **PDF parsing**: `pdf-parse` in a `worker_threads` worker when a compiled `pdfExtractWorker.js` exists; otherwise (and if the worker fails) extraction runs in-process. The TS worker + `ts-node/register` path is not used — it typechecks without Node types and 422s every upload. `PdfTextExtractor` returns `{ text, totalCharacters }`: the worker clips to `maxChars` **before** posting (so the IPC and heap never hold the 2-3M chars of a 300-page book) while `totalCharacters` stays the real count for the upload budget bar. Buffers go to pdf-parse without copying (pdfjs takes ownership) and a valid-but-empty PDF is NOT re-parsed in-process.
- **Question bank reading**: `pdfjs-dist@5.4.296` and `@napi-rs/canvas@0.1.80` are **direct** dependencies pinned to the versions `pdf-parse@2.4.5` already resolves (mixing versions throws `The API version ... does not match the Worker version`). `questionBankLines` requires both lazily (`await import` in the worker) because they are ESM-only and the backend compiles to CommonJS; Node 24 can `require()` ESM, so no module-system change was needed. Never render with `page.render` + `@napi-rs/canvas` directly: pdfjs passes its own `Path2D` and `ctx.fill(path)` throws. Use `PDFParse.getScreenshot({ partial: [n], scale })` and draw that PNG onto a canvas only to read pixels.

- **Other tools**: `multer` (upload en memoria), `zod` (validación), `helmet` (headers), `compression` (gzip), `express-rate-limit`.

### Hardening y despliegue
- Node 24 en ambos paquetes; no bajarlo (ver arriba) y recordar que el build de Render necesita
  `npm ci --include=dev` porque `NODE_ENV=production` hace que npm omita `devDependencies` (typescript).
- Frontend: `VITE_API_URL` es obligatoria en builds de producción (guard en `frontend/vite.config.ts`);
  `frontend/vercel.json` define cache inmutable de `/assets/*` y headers de seguridad.
- API: `helmet`, CORS con allowlist (`FRONTEND_URL` + `CORS_ORIGINS`), body limit de 1 MB, 404 en JSON,
  `keepAliveTimeout`/`headersTimeout` en 480 s/485 s (`src/server.ts`, para generaciones de IA de varios
  minutos) y cierre ordenado ante `SIGTERM`.
- Bundle: vendor separado por `manualChunks` (react / motion / icons) para que el chunk de la app
  (≈48 KB gzip) se invalide solo cuando cambia código propio.
- **Esquema vs código**: `src/config/schemaGuard.ts` verifica al arrancar las columnas que el código
  usa siempre (`decks.color/shelf_index/position/studied_count/correct_count/pdf_source_names`) y
  loguea en el hosting `❌ FALTAN COLUMNAS...` con el `npm run migrate:*` a correr. Además el error
  handler mapea Postgres `42703`/`42P01` a `500 { code: 'SCHEMA_MISMATCH', hint }` en vez del
  `Internal Server Error` opaco. Regla: al agregar una columna, sumá su migración a
  `docs/DEPLOYMENT.md` y al chequeo — y migrá antes de deployar.
- Checklist y pasos: [`DEPLOYMENT.md`](./DEPLOYMENT.md).

### Frontend (`frontend`)
- **Framework**: React 19 + Vite
- **Language**: TypeScript
- **Styling**: Tailwind CSS v4, `clsx`, `tailwind-merge`
- **Icons**: `lucide-react`
- **Animations**: `framer-motion`
- **HTTP Client**: `axios`

## 3. Architecture

### Backend: Screaming / Hexagonal Architecture
The backend is organized by feature modules, shouting what the application does. Inside each module, Hexagonal Architecture (Ports and Adapters) principles are applied.

**Directory Structure:**
```
backend/src/
├── core/             # Shared logic, middlewares, errors
├── config/           # Database and environment configs
└── modules/          # Feature modules (Screaming Architecture)
    ├── auth/         # Authentication and user management
    ├── decks/
    ├── flashcards/
    ├── exams/        # Exámenes a partir de imágenes (generación + intentos)
    └── evaluations/
```

**Inside a Module (e.g., `decks/`):**
- `domain/`: Entities (`Deck.ts`) and Ports (`IDeckRepository.ts`, `IFlashcardGeneratorPort.ts`, `ICloudStoragePort.ts`). Contains NO external dependencies.
- `useCases/`: Application specific business rules (e.g., `GenerateDeckUseCase.ts`, `ListDecksUseCase.ts`, `DeleteDeckUseCase.ts`). Depends only on Domain.
- `infra/`: Adapters that implement Ports (e.g., `PostgresDeckRepository.ts`, `GeminiFlashcardGenerator.ts`, `CloudinaryStorageAdapter.ts`). Depends on external tools like `pg`, `@google/generative-ai`, or `cloudinary`.
- `http/`: Controllers and Routers (e.g., `DeckController.ts`, `DeckRouter.ts`). Express specific layer.

### Frontend: Atomic Design + Container/Presentational Pattern
The frontend uses a strict combination of Atomic Design for UI components and the Container/Presentational pattern for logic separation.

**Directory Structure:**
```
frontend/src/
├── components/
│   ├── atoms/        # Basic UI blocks (Button, Input)
│   ├── molecules/    # Combinations of atoms (Form fields)
│   ├── organisms/    # Complex UI sections (DeckUploader)
│   └── containers/   # Logic wrappers (DeckDashboardContainer, handles state/hooks)
├── hooks/            # Custom React hooks containing business logic and API calls
├── lib/              # Utility functions
└── types/            # Global TypeScript interfaces
```

**Rule**: Presentational components (`atoms`, `molecules`, `organisms`) should NOT contain data-fetching logic or heavy state. They should receive data and callbacks via props. Stateful logic and hook consumption happens in `containers`.

**Library / Dashboard UI (QuestBook):**
- `organisms/Navbar.tsx` — glassmorphism topbar rendered as a **floating pill**: `sticky top-3`, rounded-2xl, `bg-white/55 backdrop-blur-xl border-white/25` with drop+inset shadow. Logo left; "Perfil / Progreso / Ajustes" links, CTA "+ Nuevo Libro / Subir PDF", avatar and logout right. Labels collapse to icons below `sm`. `Progreso`/`Ajustes` open drawer panels via `onNavigate`; the exam icon opens the image-exam library (`onOpenExams`).
- Topbar CTA wiring: `App.tsx` bumps `createSignal` (passed to `DeckDashboardContainer`, which already opens `CreateDeckDrawer` when it changes). From a study session the CTA navigates to the library first and defers the increment one frame (`window.setTimeout(..., 0)`) so the freshly-mounted dashboard baseline ref doesn't absorb the signal.
- `organisms/CreateDeckDrawer.tsx` renders through a **React portal** (`createPortal(..., document.body)`): the modal used to be trapped inside the dashboard's `relative z-10` wrapper (which creates a stacking context), so the sticky navbar (`z-40`) painted over it and the modal appeared "below the top menu". With the portal the drawer escapes that context and covers the viewport, navbar included.
- Background: fully CSS-generated (NO photos). `MysticForestBackground` renders pure gradients (deep forest green base, moonlit glow top-center, mist band, light shaft and vignette). The `biblioteca.jpg` / `ramas.png` / `alfombra.png` / `hero.png` photo assets were **deleted** from the repo — nothing image-based remains in the UI.
- Dashboard: single-viewport layout centered on screen. No hero — the bookshelf starts right under the navbar. Removed the old "Mi Biblioteca" hero panel, stat chips (`HeroStat`) and `shelfTitles` category plates. The app shell is `flex h-screen flex-col` (App.tsx), the dashboard root is `flex-1 flex flex-col justify-center`, and the container is `mx-auto max-w-6xl` — so the bookshelf is centered both vertically and horizontally. Shelf containers are `h-[min(180px,calc((100vh-170px)/3))]` (180px on tall screens, auto-shrinks on short ones so it never overflows) + inter-shelf boards `h-3`. **Page scroll is disabled entirely**: `html, body { overflow: hidden; height: 100% }` and `<main>` uses `overflow-clip`. The template footer was removed.
- `molecules/Bookshelf.tsx` — wooden furniture only (no category plates after user removal). Shelf containers are `h-[min(180px,calc((100vh-170px)/3))]` (fixed 180px on tall screens, shrinks on short ones to prevent overflow) + inter-shelf boards `h-3`. Dashboard default: no titles on baldas (removed per user request).
- `molecules/BookCard.tsx` — **original clean look restored** (per user feedback "ponlos como estaban, eran feos"): solid-color spines, NO gradient overlay, NO gold tooling, NO raised bands. `h-28..h-44 × w-7..w-14` vertical spines (`text-[10px]` semibold vertical title), `h-8` horizontal variant (`text-[10px]`). Only addition kept from the brief: subtle `progressPercent` bar (3px vertical / 2px horizontal, white/35) at the spine base + HoverCard secondary "N flashcards · X% completo". El color del título sale de `deckColorPrefersDarkText` (`lib/deckColor.ts`): negro cuando el blanco baja de 3:1 de contraste (colores claros), blanco en el resto, así los cinco presets históricos conservan su look.
- Color del libro: `molecules/DeckColorPicker.tsx` es un botón con la muestra que abre un panel con área de arrastre (saturación/brillo), barra de tono, entradas R/G/B y los cinco presets. Se usa en `DeckUploader` al crear el mazo. `lib/deckColor.ts` resuelve el color (`resolveDeckColor`) y hace la matemática RGB/HSV: `hexToHsv` devuelve h/s/v **en flotante** a propósito — redondearlas rompía el round-trip (`#7c3aed` volvía `#7b39ed`); el redondeo queda sólo en los enteros de RGB y en lo que se muestra. `BookCard` pinta lomo/bookmark/badge/glow desde `--deck-accent` con `color-mix()`, así un color libre pinta igual que los cinco fijos de antes. Colores guardados: el panel tiene "Guardar color" y una fila "Mis colores" con × para borrar. Viven en `localStorage` (clave `questbook-deck-colors`, máx. 12, sólo `#rrggbb`, sin duplicados) vía `lib/deckSavedColors.ts` + `hooks/useDeckSavedColors.ts`; `DeckUploader` los pasa por props, así el selector sigue siendo presentacional. No hay tabla ni endpoint: es preferencia de UI, igual que los colores guardados del fondo en `lib/theme.ts`.
- `Deck.progressPercent` (frontend type) is **real persisted data**: `decks.studied_count` / `decks.correct_count` accumulate on every successful evaluation (`recordEvaluation`, atomic UPDATE); `progressPercent = round(100*correct/studied)`, null while studied = 0. `GET /decks` includes it; the dashboard passes it as-is (`?? null`, honest "sin datos").

## 4. Database Schema
The system uses PostgreSQL.

### Table: `users`
- `id` (UUID, Primary Key)
- `email` (VARCHAR(255)) — identity is case-insensitive: the app normalizes every email with trim + lowercase before validation/storage, lookups match with `LOWER(email)`, and uniqueness is enforced by `UNIQUE (LOWER(email))` (`uq_users_email_ci`; applied via `backend/src/scripts/migrateEmailCi.ts`, which aborts with a report when legacy collisions exist)
- `password_hash` (VARCHAR(255))
- `created_at` (Timestamp)
- `updated_at` (Timestamp)

### Table: `password_reset_tokens`
- `id` (UUID, Primary Key, default `gen_random_uuid()`)
- `user_id` (UUID, FK to `users.id` ON DELETE CASCADE, NOT NULL)
- `token_hash` (TEXT, UNIQUE, NOT NULL — SHA-256 of the raw token; the raw value is never stored)
- `expires_at` (Timestamptz, NOT NULL — 15 min TTL from issuance)
- `used_at` (Timestamptz, nullable — single use; set on successful reset)
- `created_at` (Timestamptz, default NOW())
- Applied via `backend/src/scripts/migratePasswordReset.ts` (idempotent `IF NOT EXISTS` + index `idx_password_reset_tokens_user_id`)

### Table: `decks`
- `id` (UUID, Primary Key)
- `user_id` (UUID, Foreign Key to `users.id`)
- `name` (Text)
- `folder_id` (UUID, Optional/Nullable)
- `shelf_index` (INT, default 0), `position` (INT, default 0)
- `color` (VARCHAR(20), nullable) — color del lomo: `#rrggbb` elegido por el usuario en el panel, o uno de los cinco nombres históricos (`primary|violet|emerald|amber|rose`). Los nombres viejos siguen siendo válidos a propósito (no se migró ninguna fila); `primary` resuelve a `hsl(var(--primary))` y sigue al tema, el resto a un hex fijo. Se valida al crear el mazo (`domain/deckColor.ts`) y un valor desconocido cae a `primary` en vez de fallar.
- `studied_count` (INT, default 0), `correct_count` (INT, default 0) — cumulative study progress; `progressPercent = round(100*correct/studied)`, null when studied = 0
- `created_at` (Timestamp)
- `updated_at` (Timestamp)

### Table: `flashcards`
- `id` (UUID, Primary Key)
- `deck_id` (UUID, Foreign Key to `decks.id`)
- `question` (Text)
- `answer` (Text)
- `created_at` (Timestamp)
- `updated_at` (Timestamp)

### Table: `study_sessions`
- `user_id` (UUID, FK to `users.id` ON DELETE CASCADE) + `deck_id` (UUID, FK to `decks.id` ON DELETE CASCADE) — composite PK `(user_id, deck_id)`
- `current_index` (INT, default 0)
- `results` (JSONB, default `'{}'` — `{flashcardId: bool}`)
- `flashcards_hash` (TEXT, nullable — detects regenerated decks; stale hashes are ignored, never auto-deleted)
- `finished` (BOOLEAN, default false — finishing never deletes the row)
- `created_at` / `updated_at` (Timestamp)
- Rule: NO TTL, NO auto-clear on finish. Only an explicit `DELETE /decks/:id/session` removes the row. Decks themselves are only deleted via explicit `DELETE /decks/:id` (modal).

*(Note: Schema migrations are handled manually or through an external script not tracked in `.sql` files within the repo currently. Use the Repository pattern `infra` classes as the source of truth for queries).*

### Tables: `exams`, `exam_items`, `exam_attempts` (image exams)
- `exams`: `id` (UUID PK), `user_id` (FK `users.id` ON DELETE CASCADE), `name` (TEXT), `mode` (`written|test`, immutable after creation), `item_count`, `skipped_count`, `created_at`.
- `exam_items`: `id` (UUID PK), `exam_id` (FK `exams.id` ON DELETE CASCADE), `ordinal` (INT, `UNIQUE (exam_id, ordinal)`), `image_public_id` + `image_format` (Cloudinary **authenticated** asset, never a public URL), `prompt`/`options`/`correct_index` (NULL for `written`, filled for `test`), `reference` (stored explanation, revealed only in review).
- `exam_attempts`: `id` (UUID PK), `exam_id` (FK ON DELETE CASCADE), `user_id` (FK ON DELETE CASCADE), `status` (`in_progress|submitted`), `answers` (JSONB), `per_item_graded` (JSONB `[]`), `score`/`max_score`, `started_at`, `finished_at`.
- Applied via `backend/src/scripts/migrateExams.ts` (`npm run migrate:exams`); `initDb.ts` also creates the three tables. `schemaGuard` requires `exams.mode`, `exam_items.reference`, `exam_attempts.status` and `exam_attempts.per_item_graded`.

## 5. API Endpoints

The API is served at `/api/v1`.

### Authentication (`/api/v1/auth`)
- `POST /register`: Registers a new user. Expects JSON `{ email, password }`. Returns `{ user, token }` and sets an HttpOnly cookie with the JWT.
- `POST /login`: Logs in an existing user. Expects JSON `{ email, password, rememberMe }`. Returns `{ id, email }` and sets an HttpOnly cookie with the JWT.
- `POST /logout`: Logs out the current user by clearing the HttpOnly cookie.
- `GET /me`: Returns the current user's info based on the HttpOnly cookie.
- `POST /forgot-password`: Step 1 of password recovery (no SMTP in the project). Expects JSON `{ email, turnstileToken }`. Verifies Turnstile with the same `TURNSTILE_SECRET_KEY` as register (fail-closed 400 on human-verification failure), then returns `404` when the email does not exist (enumeration accepted in this version). On success returns `{ resetToken, expiresAt }` — `crypto.randomBytes(32)` hex, stored as SHA-256 with 15 min TTL, single use — and the frontend shows the new-password form directly.
- `POST /reset-password`: Step 2 of password recovery (no Turnstile here). Expects JSON `{ token, newPassword }` (`newPassword` length ≥ 8, same message as register). Validates the token is known, unused and unexpired (all three fail as generic `400 { error }` so internal state is not leaked), hashes the new password with the existing `BcryptPasswordHasher`, saves it and marks the token used. Returns `{ message }`.
- Cookie `auth_token` (`backend/src/modules/auth/http/AuthController.ts`): `HttpOnly`, `path=/`, `maxAge` alineado con la expiración del JWT (registro 7d, login 30d con `rememberMe` / 1d sin él), `secure` sólo con `NODE_ENV=production` y `sameSite` desde `COOKIE_SAME_SITE`. Default de esa variable: `none` en producción (frontend y backend en dominios distintos, ej. Vercel + Render — `strict`/`lax` harían que el login "funcione" pero `/me` devuelva 401 al recargar) y `lax` en desarrollo. Con subdominios del mismo dominio alcanza `lax`. `FRONTEND_URL` se normaliza (trim + sin barra final) para que CORS no falle por tipeo y `CORS_ORIGINS` (opcional, lista separada por comas) suma orígenes extra — por ejemplo los preview deployments de Vercel. Detalle de despliegue en [`DEPLOYMENT.md`](./DEPLOYMENT.md).
- Validation contract (controller-level zod via `parseBody`): any invalid body or route param returns `400 { error: string }` describing **only the first issue** as `"<path>: <message>"` (one problem per round trip); syntactically malformed JSON is also `400 { error }` via the `errorHandler` SyntaxError branch (it never reaches `parseBody`). Emails are trimmed + lowercased before format check on register and login. Passwords: register requires length ≥ 8, login requires non-empty. Re-registering an existing email — including a case variant (`User@x` vs `user@x`) — returns `409`.

### Decks (`/api/v1/decks`)
- Guard order: every protected deck route checks authentication **before** validating params/body — unauthenticated callers get `401` even when the id or body is also malformed. Every `:id` / `:deckId` is validated as UUID (`400 { error }` when malformed).
- `GET /`: Lists all decks, ordered by creation date descending. Returns an array of decks including a computed `flashcardsCount` and persisted `progressPercent` (null = no evaluations yet).
- `POST /generate`: Uploads a PDF or text to generate a new deck. Expects `multipart/form-data` with `file` (optional) and `name` (required). If a `file` is provided, its text is extracted with `pdf-parse` (`PdfTextExtractor`) before batched calls to Gemini (`GeminiFlashcardGenerator`). Source text is capped (`PDF_MAX_TEXT_CHARS`, default 1_000_000, hard max 4_000_000 ≈ 1M tokens): `combinePdfUploads` accumulates the PDFs into that budget, stops parsing the ones that no longer fit (`skippedFiles`) and never reads a >7 MB PDF into RAM just to archive it in Cloudinary (`cloudinaryAttachmentMaxBytes`). Every AI call only sees a **window** of `AI_DECK_PROMPT_CHARS_PER_CALL` chars (default 200_000 ≈ 50k tokens) taken in document order by `deckPromptWindow`, so a big document no longer repeats the whole prompt in each batch (bounded tokens/latency per call, TPM-friendly, consecutive batches cover different parts); documents that fit in one call are sent whole exactly as before. Each batch sets Gemini `maxOutputTokens` from `deckBatchMaxOutputTokens` (difficulty-aware). Wall-clock budget is `AI_DECK_TOTAL_TIMEOUT_MS` (default 480s). Each call gets the remaining budget minus `DECK_GENERATION_BATCH_RESERVE_MS` per queued batch, capped at `AI_DECK_TIMEOUT_MS` and never more than the time left. Empty-batch / `MAX_TOKENS` recovery splits a batch in half at most once (`DECK_GENERATION_MAX_SPLIT_DEPTH = 1`); a second truncation parses what Gemini returned. Logs under `[deck-gen]` include `finishReason` and token usage. A prompt blocked by Gemini (`promptFeedback.blockReason`) returns `502 { code: 'AI_CONTENT_BLOCKED' }`. Fallback model chain lives in `core/ai/geminiModels.ts` and only lists models verified live against the API (2.0/1.5 flash are shut down); a saturated (503) or quota-exhausted (429) model **skips to the next one in the chain**, because both limits are per model on the free tier (`GenerateRequestsPerDayPerProjectPerModel-FreeTier`, 20 req/day/model) — `gemini-flash-latest` is an alias of `gemini-2.5-flash` and shares its quota. A 503 that survives the whole chain is retried once after Gemini's own `RetryInfo` (capped by the remaining batch budget), in both the text and question-bank paths. On late-batch failure, partial decks above ~60% of the requested count (min 8 cards) may still be persisted (502/504/422 and 503 overload — not 429 quota). `GET /api/v1/health` exposes `ai.deckGeneration*TimeoutMs` and `ai.deckPromptCharsPerCall`: the client waits up to `deckGenerationClientTimeoutMs` but never less than the backend budget + upload + PDF-extract slack (the browser must outlast the backend's own 504). Node `requestTimeout`/keep-alive match `AI_DECK_TOTAL_TIMEOUT_MS`. Diagnostic script: `npm run diagnose:deck-gen -- <pdf>` (backend).
- `POST /generate` (question bank mode, `questionBank=true`): one flashcard per numbered question in the PDF. `questionBankLines` renders every page (`PDFParse.getScreenshot`, scale 2) and marks a text line as underlined when a dark pixel run covers >50% of its width in the 1–6 px band below the baseline — the PDF carries no annotations or underline operators, so the underline only exists as pixels. `parseQuestionBankLines` then splits lines into `N.` blocks, treats `●a.` lines as options, and marks a correct option when its line is underlined or, in blocks with no underline at all, when its text ends in a literal `V` (`F` = wrong). Blocks where several options are marked list every correct one. The answer is **always** the block's own text: the AI (`paraphraseQuestions`, 12 questions per call) only rewords the question, so a card can never mix concepts from another section. A batch the model fails to rewrite keeps the original wording — no card is dropped or invented. Detection runs inside the PDF worker (`mode: 'questionBank'`, 240 s timeout) and does not fall back silently to plain-text extraction: without underlines the answers would be unmarked.
- `POST /generate` accepts `cardCount` from 1 to 100 (`DECK_CARD_COUNT_MAX`); the frontend lets the user type or slide any number in that range (default 10) and shows the high-count notice above 50. Enabling question bank mode does not touch the count: the chosen number caps how many questions are included.
- `GET /:deckId/flashcards`: Retrieves all flashcards associated with a specific `deckId`.
- `DELETE /:id`: Deletes a specific deck. Uses DB cascades to remove associated flashcards and removes the source file from Cloudinary (via `ICloudStoragePort`).
- `GET /:id/session`: Returns the resumable study session `{ session: { userId, deckId, currentIndex, results, flashcardsHash, finished, createdAt, updatedAt } }`. 404 = deck not found OR no session yet. 403 = not the owner.
- `PATCH /:id/session`: Upserts study progress. Body `{ currentIndex: int>=0, results: {id: bool}, flashcardsHash?: string|null, finished?: bool }` — also accepts the `flashcards_hash` snake_case alias; unknown keys are ignored. Finishing (`finished: true`) preserves the row for review. 403/404 on ownership.- `DELETE /:id/session`: Explicit user action only — deletes the session row (204, idempotent). The ONLY way progress is removed.

### Exams (`/api/v1/exams`)
- Guard order: every route requires auth; every read is owner-scoped (`404` when the exam/attempt does not exist or belongs to another learner).
- `POST /direct-upload-token`: returns `{ token, uploadUrl, expiresInSeconds }` (15-min JWT). The browser posts the multipart exam **straight to the API host** with `Authorization: Bearer`, because Vercel aborts a proxied request (`rewrites` to an external host) after **120 s** with `ROUTER_EXTERNAL_TARGET_ERROR`, and building an exam from a PDF takes longer than that on the free plan (0.1 CPU / 512 MB). Requires `API_PUBLIC_BASE_URL`; without it the route answers `503` and the client falls back to the proxied `POST /` (local dev). `requireAuth` already accepts the Bearer header.
- `POST /`: `multipart/form-data` with `name`, `mode` (`written|test`), `images[]` (jpg/png/webp, magic-byte validated, ≤ `EXAM_IMAGE_MAX_MB`) and/or `pdfs[]` (**embedded figures only**, min edge 64 px so small microscopy photos are included, ≤ `EXAM_MAX_PDF_PAGES` per PDF). Whole pages are never rasterized: text pages and pages without an embedded figure count as skipped. Images are deduplicated (SHA-256), capped at `EXAM_MAX_ITEMS` (rejected, never sliced), then classified by Gemini vision in batches of six 640 px thumbnails (`IExamImageFilterPort` / `GeminiExamImageFilter`): images whose content is text (scanned paragraphs, screenshots, typeset formulas, text tables) are rejected **before** question generation and before any private upload. Surviving photos are AI-generated before upload, then stored in Cloudinary as `authenticated` assets in one transaction. The photo filter (6 images/call, 640 px thumbnails, so every batch can fall back to Groq) and question generation (6 images/call, 12 for `name`) share a 600 s default total budget (`AI_EXAM_TOTAL_TIMEOUT_MS`, clamped to 1,200 s); on expiry the request answers `503 AI_EXAM_TIMEOUT` and the deadline aborts the remaining scheduled vision work (in-flight SDK requests may finish, but no new batches, chunks, model attempts or retries are scheduled). Both run in pools of three through a shared `visionThrottle` that reserves slots ~4.5 s apart, paces calls and shares a provider hold on 429/503 without owning retries (no whole-fallback retry), so a long PDF fits the Gemini free-tier rate limit while hiding provider latency; a malformed batch is retried once before failing; each vision call has a 120 s ceiling across the whole model chain (`AI_EXAM_TIMEOUT_MS`), 45 s per model attempt: timeouts move to the next model and a model-level cooldown (60–600 s) skips recently overloaded, quota-exhausted or timed-out models. The vision chain includes lite fallbacks (`gemini-2.5-flash` → `gemini-3.1-flash-lite` → `gemini-3.5-flash-lite` → `gemini-flash-latest` → `gemini-3.5-flash`); the deck chain is unchanged. A model that rejects `thinkingConfig` with HTTP 400 (newer lite models do) is retried once without it before walking on down the chain. When Gemini hits quota/saturation, `generateExamVisionJson` falls back to Groq (`EXAM_VISION_FALLBACK=groq`, auto-enabled by `GROQ_API_KEY`) and skips the dead Gemini model chain for a 60–180 s Gemini cooldown, splitting batches into 3-image calls on `GROQ_VISION_MODEL` with a per-chunk prompt (exact image count for that chunk) and merging the JSON arrays in order; Groq fallback only applies to batches ≤6 images because the free tier allows ~7k ITPM (~1 request/min), so larger batches fail fast with the provider error; schema validation and the Spanish/zero-hallucination prompt stay the same. The browser's direct upload uses a matching total timeout. Skipped count = past-cap pages + pages without figures + duplicates + text-rejected images. No surviving photo → `422` with nothing persisted. Rate limit `examGenerateLimiter` (3/h).
- Modes: `written` (AI grades free text), `test` (options, deterministic) and `name` (the AI emits only a short Spanish name per image; grading is normalized exact equality — case, diacritics, punctuation, leading articles and extra whitespace removed — with **no AI call**). `name` batches are larger (12 images) and use a 1,024-token output budget; `exams.mode` accepts it via `migrate:exam-name-mode`.
- Frontend defaults: the uploader preselects `name`, an empty title falls back to the first PDF's file name, and `POST /` accepts an optional `color` (same palette as decks) stored in `exams.color` and exposed in the exam DTO.
- `GET /`: owner's exams, newest first. `GET /:examId`: exam + items with `imageUrl`; **no `reference`/`correctIndex` before submission**.
- `GET /:examId/items/:itemId/image`: owner-checked private image stream (`Cache-Control: private`); the only way to read an exam image.
- `DELETE /:examId`: deletes the exam (items/attempts cascade) and releases its private assets best-effort.
- `POST /:examId/attempts`: starts an `in_progress` attempt and returns the items to render. `GET /:examId/attempts`: attempt history.
- `POST /:examId/attempts/:attemptId/submit`: body `{ answers: [{ selectedIndex, text }] }` in item order. Written answers are graded against the stored reference (bounded by `EXAM_ANSWER_MAX_CHARS`), test answers deterministically against `correct_index`; the attempt is updated **in place** (never duplicated) and the response reveals `reference`/`correctIndex` plus `perItem` grades and the overall `score`/`maxScore` (mean, 0–100). Rate limit `examGradeLimiter` (30/h).
- `GET /:examId/attempts/:attemptId`: review of a submitted attempt (items with keys, `perItem`, stored `answers`). `POST /:examId/attempts/:attemptId/retake`: new attempt, prior one kept in history.
- `GET /health` exposes `exams.{maxItems,imageMaxMb,maxPdfPages,answerMaxChars}`; the frontend reads them through `lib/uploadConfig.ts`.

### Evaluations (`/api/v1/evaluations`)
- `POST /evaluate`: Evaluates a user's answer against a flashcard. Expects JSON `{ flashcardId, userAnswer }`. Uses Gemini AI to determine correctness, then atomically accumulates the result on the owning deck (`studied_count`+1, `correct_count`+0/1). Returns `{ isCorrect, score, feedback, deckId, deckProgress }`.

## 6. App AI & UX Guidelines

### AI Prompt Constraints (Gemini)
- **Deck batches**: JSON mode with explicit `maxOutputTokens` and `thinkingConfig.thinkingBudget = 0` (Gemini 2.5 otherwise spends the output budget on hidden thinking and returns empty JSON → 422). If JSON mode still returns empty `MAX_TOKENS`, retry as plain text. Truncated JSON is salvaged; only the missing cards are requested once (split depth ≤ 1).
- **Strict Spanish Output**: All generated flashcards, feedback, and AI interactions MUST be strictly in Spanish.
- **Zero Hallucination Policy (0%)**: The AI must extract information strictly from the provided context (e.g., uploaded PDFs) and must not invent or hallucinate outside information.

### UX/UI Principles
- **Split-Screen Layout**: The frontend uses a split-screen layout for optimal study focus, dividing the screen between the deck management/listing and the active flashcard interaction area.
- **Keyboard Navigation**: Support keyboard interactions across the app, specifically allowing users to submit inputs and forms by pressing `Enter`.
- **Clear Interactive Cursors**: All clickable or interactive elements must use standard cursor pointers (e.g., `cursor-pointer`) to clearly indicate interactivity.
- **Short viewports (`short` variant)**: `index.css` define `@custom-variant short (@media (max-height: 830px))`. El número sale de medir: la pantalla de acceso en su versión completa (título + separador + ritmo holgado) necesita 827px de viewport para no scrollear, y un portátil de 720p deja ~600px útiles por las barras del navegador. Por debajo de 830px `AuthContainer` acota el alto de la tarjeta (`100dvh - 5rem`), baja el padding del panel y los formularios ocultan el `h2` (el tab ya nombra la vista) y el separador "O continuar con"; en 1080p nada de eso se aplica. El panel conserva `overflow-y-auto` como red de seguridad para teclados móviles y Turnstile.

## 7. AI Agent Instructions
- **Do not bypass the Architecture**: If you add a feature, create the Domain Port, implement the Infra Adapter, build the UseCase, and wire it in the HTTP Controller.
- **Frontend State**: Keep API calls inside `hooks/` and consume them in `containers/`. Do not fetch data inside `organisms/`.
- **Shared deck store contract** (`DeckProvider` in `frontend/src/contexts/`, single access path via `frontend/src/hooks/useDecks.ts` — never import the raw context elsewhere): `GET /decks` fires exactly once per authenticated session (in-flight-guarded, so StrictMode double-effects collapse) and every consumer renders from that cache; unauthenticated sessions fetch nothing. `refetch()` is the only explicit refresh (study-exit guard calls it once on the deck-id null-transition). Logout clears the cache synchronously (`setDecks([])`) so the next account never sees the previous one, and the next login re-fetches.
- **Imports**: Avoid barrel files outside of their direct folder scopes. Use explicit paths when crossing boundaries.
- **STRICT DOCUMENTATION RULE**: ANY future updates, new endpoints, or architectural changes MUST be documented in this `project-context.md` file immediately so it never goes out of sync. This file is the absolute source of truth.
