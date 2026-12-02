# Apply Progress — Image Exam Generator

## Delivery Context

- Chain strategy: `stacked-to-main`
- Current batch: **U7 / PR7** (task 3.5, exam repository) — U1 / PR1 (1.1–1.2), U2 / PR2 (1.3–1.5), U3 / PR3 (2.1–2.2), U4 / PR4 (2.3), U5 / PR5 (3.1–3.2) and U6 / PR6 (3.3–3.4) complete.
- Mode: Standard (no test runner; `strict_tdd: false`)
- Batch scopes: U1 = migration script + `initDb` tables. U2 = config/env/limits/schemaGuard + `modules/exams/domain` entities/zod/ports. U3 = image magic-byte validation + JPEG normalization. U4 = PDF image extraction (worker `images` mode + port adapter). U5 = vision LLM call + batched exam generator adapter. U6 = private image storage + generation use case. U7 = Postgres exam repository. No later tasks.

## Completed Tasks (cumulative)

- [x] 1.1 `scripts/migrateExams.ts`: create `exams`/`exam_items`/`exam_attempts` + indexes; `--down` drops in FK order; add `migrate:exams` script.
- [x] 1.2 `scripts/initDb.ts`: add three tables (and indexes) for fresh installs.
- [x] 1.3 `config/schemaGuard.ts` guards `exams.mode`/`exam_items.reference`/`exam_attempts.status`; `config/env.ts` adds `EXAM_MAX_ITEMS=20`, `EXAM_IMAGE_MAX_MB=8`, `EXAM_MAX_PDF_PAGES=25`, `EXAM_ANSWER_MAX_CHARS=2000`, `AI_EXAM_TIMEOUT_MS`, `AI_EXAM_TOTAL_TIMEOUT_MS`.
- [x] 1.4 `config/uploadLimits.ts` exam file limits (`examImageMaxBytes`, `formatExamImageMaxSize`, `examMaxPdfPages`); `core/middlewares/rateLimits.ts` `examGenerateLimiter` 3/h + `examGradeLimiter` 30/h.
- [x] 1.5 `modules/exams/domain`: `Exam`/`ExamItem`/`ExamAttempt` entities + zod (discriminated written/test shapes), ports `IExamRepository`, `IExamAttemptRepository`, `IExamImageStoragePort`, `IExamGeneratorPort`, `IExamGraderPort`, `IPdfImageExtractorPort`. No infra.

- [x] 2.1 `modules/exams/infra/magicBytes.ts`: magic-byte detection (JPEG `FF D8 FF`, PNG 8-byte signature, WEBP `RIFF`+`WEBP`) plus size cap; throws `AppError` 400 (empty/unsupported) or 413 (over cap).
- [x] 2.2 `modules/exams/infra/imageNormalizer.ts`: `@napi-rs/canvas` JPEG output, longest edge ≤1600px, quality 82, white background for alpha, no upscale.

- [x] 2.3 `modules/exams/infra/pdfImages.ts` + `PdfImageExtractor.ts` + worker `images` mode: embedded figures via `getImage` (`paintImageXObject`), scan/text-less pages via `getScreenshot`, page cap, skipped count, 240s timeout.

- [x] 3.1 `core/ai/generateLlmText.ts`: `generateVisionLlmText` (images as `inlineData`), `generateVisionLlmJson` with one repair turn, `parseModelJson` (bare/fenced/prose-wrapped), shared model-chain reuse of `GeminiFailover`, thinking budget 0, Groq never used for vision.
- [x] 3.2 `modules/exams/infra/GeminiExamGenerator.ts`: 4 images per vision call, per-mode prompt, per-item zod validation; exactly one item per image, all-or-nothing (see U6 for the correction that removed salvage).
- [x] 3.3 `modules/exams/infra/CloudinaryExamImageStorage.ts`: authenticated upload via `upload_stream`, signed private download for reads, idempotent destroy with `type: 'authenticated'`.
- [x] 3.4 `modules/exams/useCases/GenerateExamUseCase.ts`: name/empty checks → dedupe → cap rejection → generate within total budget → sequential upload → atomic insert; best-effort cleanup of every uploaded publicId on any later failure.

Progress: **13/29 tasks complete.**

## Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `backend/src/scripts/migrateExams.ts` | Created | Idempotent `CREATE TABLE IF NOT EXISTS` for `exams`, `exam_items`, `exam_attempts`; indexes; `--down` drops `exam_attempts` → `exam_items` → `exams`. |
| `backend/src/scripts/initDb.ts` | Modified | Added the same three tables + indexes in dependency order after `study_sessions`. |
| `backend/package.json` | Modified | Added `"migrate:exams": "ts-node src/scripts/migrateExams.ts"`. |
| `backend/src/config/schemaGuard.ts` | Modified | Added `exams.mode`, `exam_items.reference`, `exam_attempts.status` to `REQUIRED_SCHEMA_COLUMNS` (warn-only startup guard). |
| `backend/src/config/env.ts` | Modified | Added exam env keys + exported clamped values: `EXAM_MAX_ITEMS` (20), `EXAM_IMAGE_MAX_MB` (8), `EXAM_MAX_PDF_PAGES` (25), `EXAM_ANSWER_MAX_CHARS` (2000), `AI_EXAM_TIMEOUT_MS` (120_000), `AI_EXAM_TOTAL_TIMEOUT_MS` (300_000). |
| `backend/src/config/uploadLimits.ts` | Modified | Derived exam file limits from env: `examImageMaxBytes()`, `formatExamImageMaxSize()`, `examMaxPdfPages()`. |
| `backend/src/core/middlewares/rateLimits.ts` | Modified | Added `examGenerateLimiter` (3/h) and `examGradeLimiter` (30/h), reusing the shared `userOrIpKey` + `rateLimitJsonHandler` factory. |
| `backend/src/modules/exams/domain/Exam.ts` | Created | `Exam` entity, `ExamMode`, `EXAM_MODES`, `examModeSchema`. |
| `backend/src/modules/exams/domain/ExamImage.ts` | Created | Shared `ExamImage` (`data`/`mimeType`) used across ports. |
| `backend/src/modules/exams/domain/ExamItem.ts` | Created | `ExamItem` entity (nullable per-mode row); `writtenExamItemContentSchema`, `testExamItemContentSchema`, discriminated `generatedExamItemSchema` with `correctIndex` range check. |
| `backend/src/modules/exams/domain/ExamAttempt.ts` | Created | `ExamAttempt` entity + status; `testAnswerSchema`, `writtenAnswerSchema` (text bounded by `EXAM_ANSWER_MAX_CHARS`, score 0–100), discriminated `examAnswerSchema`. |
| `backend/src/modules/exams/domain/IExamRepository.ts` | Created | Exam repo port (atomic create, owner-scoped reads, items). |
| `backend/src/modules/exams/domain/IExamAttemptRepository.ts` | Created | Attempt repo port (create/read/saveAnswers/submit). |
| `backend/src/modules/exams/domain/IExamImageStoragePort.ts` | Created | Private image storage port (upload/delete/fetch). |
| `backend/src/modules/exams/domain/IExamGeneratorPort.ts` | Created | `generateItems(images, mode)` port. |
| `backend/src/modules/exams/domain/IExamGraderPort.ts` | Created | `gradeWritten` port returning 0–100 + feedback/nuance/improvements. |
| `backend/src/modules/exams/domain/IPdfImageExtractorPort.ts` | Created | `extractImages(pdf)` port returning `{ images, skipped }`. |
| `backend/src/modules/exams/infra/magicBytes.ts` | Created | `detectExamImageFormat` (bytes, not extension) + `validateExamImage` enforcing `examImageMaxBytes()`; 400 empty/unsupported, 413 oversize. |
| `backend/src/modules/exams/infra/imageNormalizer.ts` | Created | `normalizeExamImage` → `ExamImage` JPEG, longest edge ≤1600px, q82, white fill for transparency, lazy `require('@napi-rs/canvas')`. |
| `backend/src/modules/exams/infra/pdfImages.ts` | Created | `extractPdfImages(bytes, maxPages)`: embedded figures via `PDFParse.getImage` (threshold 160px), screenshot fallback only for text-less pages (<40 non-whitespace chars), `MAX_IMAGES=40` safety cap, `skipped` counting past-cap and ineligible pages. |
| `backend/src/modules/exams/infra/PdfImageExtractor.ts` | Created | `PdfImageExtractor implements IPdfImageExtractorPort`: worker spawn (`workerScriptPath` parity with decks), 240s timeout, `[exam-pdf-images]` logs, in-process fallback when no compiled worker, never degrades a worker failure to an empty result. |
| `backend/src/workers/pdfExtractWorker.ts` | Modified | Added `images` mode: `workerData.maxPages`, `images`/`skipped` in `WorkerResult`, dynamic import of `pdfImages`, `Buffer`→`Uint8Array` before `postMessage`. |
| `backend/src/core/ai/generateLlmText.ts` | Modified | Added `generateVisionLlmText` (prompt + images as `inlineData`), `parseModelJson`, `generateVisionLlmJson` (one repair turn). Generalized the internal model chain to accept `string \| Part[]` and renamed `deckGenerationConfig` → `llmGenerationConfig`. Deck text path untouched. |
| `backend/src/modules/exams/infra/GeminiExamGenerator.ts` | Created | `GeminiExamGenerator implements IExamGeneratorPort`: batches 4 images per vision call, mode-specific prompt, stamps the creation mode (never trusts a model-echoed mode), zod-validates each item, drops unsalvageable items preserving order, 502 when nothing survives. |
| `backend/src/modules/exams/domain/IExamGeneratorPort.ts` | Modified | Doc now states the real contract: exactly one item per image in input order, all-or-nothing (adapter batches four per vision call; an item that cannot be produced or validated fails the generation). |
| `backend/src/modules/exams/infra/CloudinaryExamImageStorage.ts` | Created | `CloudinaryExamImageStorage implements IExamImageStoragePort`: `upload_stream` as `resource_type: image` + `type: authenticated` into `questbook/exams`, forced `jpg`; reads through `private_download_url` (300 s TTL) with a 30 s `AbortController`; idempotent `destroy` (`type: authenticated`, `invalidate: true`). |
| `backend/src/modules/exams/useCases/GenerateExamUseCase.ts` | Created | `GenerateExamUseCase(repo, storage, generator)`: name/empty guards, SHA-256 dedupe, cap rejection, total-budget generation, sequential upload, atomic insert, best-effort cleanup of every uploaded publicId. |
| `backend/src/modules/exams/infra/GeminiExamGenerator.ts` | Modified | Removed salvage: a missing or invalid item now fails the whole generation (502, names the 1-based position); `readRawItems` throws on a reply without an `items` array; explicit guard for an empty image list. |
| `openspec/changes/image-exam-generator/tasks.md` | Modified | Marked 1.1–1.2 (U1), 1.3–1.5 (U2) and 2.1–2.2 (U3) `[x]`; removed the duplicated 3.2 line. |

## Schema Implemented (U1)

- `exams(id UUID PK, user_id UUID NOT NULL → users(id) ON DELETE CASCADE, name TEXT NOT NULL, mode VARCHAR(20) CHECK IN ('written','test') NOT NULL, item_count INT NOT NULL DEFAULT 0, skipped_count INT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP)`.
- `exam_items(id UUID PK, exam_id UUID NOT NULL → exams(id) ON DELETE CASCADE, ordinal INT NOT NULL, image_public_id TEXT NOT NULL, image_format VARCHAR(20) NOT NULL, prompt TEXT NULL, options JSONB NULL, correct_index INT NULL, reference TEXT NULL, UNIQUE (exam_id, ordinal))`.
- `exam_attempts(id UUID PK, exam_id UUID NOT NULL → exams(id) ON DELETE CASCADE, user_id UUID NOT NULL → users(id) ON DELETE CASCADE, status VARCHAR(20) DEFAULT 'in_progress' CHECK IN ('in_progress','submitted') NOT NULL, answers JSONB NOT NULL DEFAULT '{}'::jsonb, score INT NULL, max_score INT NULL, started_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP, finished_at TIMESTAMPTZ NULL)`.
- Indexes: `idx_exams_user_created (user_id, created_at)`; `exam_items(exam_id, ordinal)` served by the `UNIQUE (exam_id, ordinal)` constraint; `idx_exam_attempts_exam_user_started (exam_id, user_id, started_at)`.

## Config + Domain (U2)

- Env (all clamped via existing `clampInt`): `EXAM_MAX_ITEMS=20`, `EXAM_IMAGE_MAX_MB=8`, `EXAM_MAX_PDF_PAGES=25`, `EXAM_ANSWER_MAX_CHARS=2000`, `AI_EXAM_TIMEOUT_MS=120_000`, `AI_EXAM_TOTAL_TIMEOUT_MS=300_000`.
- Zod invariants: written item content = `{mode:'written', reference}` only (strict object rejects prompt/options/correctIndex); test item content = `{mode:'test', prompt, options≥2, correctIndex, reference}` with `correctIndex < options.length`; written answer score bounded `0–100`, text bounded by `EXAM_ANSWER_MAX_CHARS`; test answer carries `selectedIndex`. No pass/fail field; unanswered is a session-layer score of 0.

## Work Unit Evidence (U6 / PR6)

| Evidence | Value |
|---|---|
| Focused build command and exact result | `npm run build --prefix backend` → exit code **0**; `dist/modules/exams/infra/CloudinaryExamImageStorage.js` and `dist/modules/exams/useCases/GenerateExamUseCase.js` emitted. |
| Runtime harness command/scenario and exact result | Independent harness (written by the orchestrator, not the executor) against compiled `dist/` with fake in-memory repo/storage/generator — no Cloudinary, no Gemini, no quota. (1) 3 images `written` → `items=3 skipped=0`, name trimmed, 3 uploads, `prompt/options/correctIndex` all `null`. (2) `[a,b,a]` → `items=2 skipped=1 sum=3`, 2 uploads, generator saw 2. (3) 21 distinct images → **400 `EXAM_TOO_MANY_ITEMS`** with `uploads=0 repo=0 gen=0` (generation never billed). (4) generator throws 429 → same error instance, `uploads=0`. (5) `repo.create` throws → all 3 uploads deleted, original message preserved. (6) upload #3 throws → `pub-1,pub-2` deleted, `repo=0`. (7) no images → **422 `EXAM_NO_ELIGIBLE_IMAGES`**. (8) name blank / 121 chars → **400 `EXAM_INVALID_NAME`**; 120 chars → accepted. (9) real `GeminiExamGenerator` with stubbed LLM, 1 of 3 items invalid → **502** `item 2 of 3 failed validation`; 3 of 3 valid → 3 items in order; reply without `items` → **502**. (10) total budget lowered to 30 ms → **503 `AI_EXAM_TIMEOUT`**, `uploads=0`. Harness exit **0**. |
| Cloudinary SDK surface verified against the installed package | `private_download_url(publicID, format, { resource_type, type, expires_at })` exists and signs `type` + `expires_at` (`node_modules/cloudinary/lib/utils/index.js:1212-1221`); `api_url('download', …)` honours `resource_type` (`:1067-1070`); `DeliveryType` includes `"authenticated"` (`types/index.d.ts:200-204`); `destroy` accepts `type` + `invalidate` (`:1308-1310`). |
| Cloudinary live check (authorized by the user) | Real account, one synthesized 1163-byte JPEG: `upload` → `questbook/exams/040dda7f-…` (`jpg`); **unsigned** public delivery URL → **401** (not publicly enumerable); signed `fetchImage` → **1163 bytes**, `image/jpeg`, signature `ffd8ff`; missing publicId → **404 `EXAM_IMAGE_NOT_FOUND`**; `deleteImage` twice → ok, ok; fetch after delete → **404**. Exit code **0**. Asset deleted; account left as found. |
| Rollback boundary | Delete `backend/src/modules/exams/infra/CloudinaryExamImageStorage.ts` and `backend/src/modules/exams/useCases/GenerateExamUseCase.ts`; revert the U6 changes to `GeminiExamGenerator.ts` and the `IExamGeneratorPort.ts` doc. No decks, frontend, or `app.ts` file touched. |

Authored lines: **156** (`CloudinaryExamImageStorage.ts`) + **202** (`GenerateExamUseCase.ts`) + **~20** net (`GeminiExamGenerator.ts` + port doc) = **378 new lines**, within the 350–450 U6 budget.

**Not verified, honestly:** no Cloudinary call was made, so the authenticated upload, the signed private-download URL actually resolving, `invalidate` semantics and the live 404 mapping are **SDK-surface-checked only**, not proven against the service. No Gemini call either.

## Work Unit Evidence (U5 / PR5)

| Evidence | Value |
|---|---|
| Focused build command and exact result | `npm run build --prefix backend` → exit code **0**; `dist/core/ai/generateLlmText.js` and `dist/modules/exams/infra/GeminiExamGenerator.js` emitted. |
| Runtime harness command/scenario and exact result | No network/quota spent: the compiled `generateLlmText` module object was stubbed in-process so `GeminiExamGenerator` ran its real batching, prompting and zod logic against scripted model output. (1) 5 images, `written` → **5 items, 2 calls** (4+1 batching), all stamped `written`; stray model key discarded. (2) 4 images, `test`, reply with 1 valid + 3 invalid items → **1 item kept** (this salvage behavior was **removed in U6**, see the deviation log). (3) Model echoes `mode:'test'` for a `written` exam → **1 item, mode `written`, no `prompt` key** — creation mode wins. (4) Every item invalid → **502 `AI_EXAM_GENERATION_FAILED`**. (5) Reply without `items` → **502 `AI_EXAM_GENERATION_FAILED`**. Exit code **0**. Separately, `parseModelJson` passed 8/8 shapes: bare object, bare array, ```` ```json ```` fence, plain fence, prose-wrapped object, prose-wrapped array, garbage → throws, whitespace-only → throws; and `generateVisionLlmText` with zero images throws **400 `AI_NO_IMAGES`**. |
| Rollback boundary | Revert `backend/src/core/ai/generateLlmText.ts` to its pre-U5 state and delete `backend/src/modules/exams/infra/GeminiExamGenerator.ts`; the `IExamGeneratorPort` doc edit is comment-only. Deck text generation is unaffected by the revert because the deck flow never used the new exports. |

Authored lines: **146** net additions (`generateLlmText.ts`) + **164** (`GeminiExamGenerator.ts`) + **4** (`IExamGeneratorPort.ts` doc) = **314 new lines**, within the 250–400 U5 budget.

**Not verified, honestly:** a real Gemini vision request (no quota was spent; the batch prompt/model behavior on actual exam photos is unproven), the repair turn against a live model, and provider-level quota/overload propagation end to end. Those belong to task 3.6's curl verification with real credentials.

## Work Unit Evidence (U4 / PR4)

| Evidence | Value |
|---|---|
| Focused build command and exact result | `npm run build --prefix backend` → exit code **0**; `dist/modules/exams/infra/{pdfImages,PdfImageExtractor}.js` and `dist/workers/pdfExtractWorker.js` emitted. |
| Runtime harness command/scenario and exact result | Synthetic PDFs with a real xref table, run against the **compiled worker**: (1) page with embedded JPEG figure + text → `images=1 skipped=0` (`image/png`, 3147 B) — figure taken, page not rasterized; (2) text-only page (81 chars) → `images=0 skipped=1` — **not** rasterized; (3) vector-only page (no text, no image) → `images=1 skipped=0` (rendered, 11169 B); (4) scan page (JPEG only, no text) → `images=1 skipped=0`. Exit code **0**. Worker log confirmed `dist/workers/pdfExtractWorker.js` was the execution path. |
| Rollback boundary | Delete `backend/src/modules/exams/infra/{pdfImages,PdfImageExtractor}.ts` and revert the `images` mode additions in `backend/src/workers/pdfExtractWorker.ts`. No decks file touched; text and questionBank modes unchanged. |

Authored lines: **148** (`pdfImages.ts`) + **145** (`PdfImageExtractor.ts`) + **38** net in the worker = **331 new lines**, within the 250–400 U4 budget.

## Work Unit Evidence (U3 / PR3)

| Evidence | Value |
|---|---|
| Focused build command and exact result | `npm run build --prefix backend` → exit code **0** (`tsc`, no errors). |
| Runtime harness command/scenario and exact result | Node smoke script against `dist/` (created, run, deleted): PNG 2400×1200 → `detect= png`, `validate= {png, image/png}`, normalized to **1600×800 JPEG** with valid `FF D8 FF` signature (8 687 bytes); PNG 300×200 → **300×200** (no upscale); empty buffer → **400** `El archivo de imagen está vacío.`; `GIF89a…` → **400** `Formato de imagen no soportado…`; 9 MB JPEG-signature buffer → **413** `La imagen supera el máximo de 8 MB.`; non-image bytes → **400** `No se pudo leer la imagen…`. Exit code **0**. |
| Rollback boundary | Delete `backend/src/modules/exams/infra/{magicBytes,imageNormalizer}.ts`. No existing file modified; U1/U2 stay intact. |

Authored lines: **72** (`magicBytes.ts`) + **96** (`imageNormalizer.ts`) = **168 new lines**, within the 150–250 U3 budget.

## Work Unit Evidence (U2 / PR2)

| Evidence | Value |
|---|---|
| Focused test command and exact result | `npm run build --prefix backend` → exit code **0**; `tsc` compiled with no errors (`npm notice run tsc`, `BUILD_EXIT=0`). |
| Runtime harness command/scenario and exact result | `N/A — config and domain types only; no runtime boundary in this unit` (no route, use case, storage, extraction, or AI adapter added). |
| Rollback boundary | Revert only the U2 config/domain edits: `backend/src/config/{env,schemaGuard,uploadLimits}.ts`, `backend/src/core/middlewares/rateLimits.ts`, and delete `backend/src/modules/exams/domain/**`. U1 migration files remain intact. |

Authored lines: ~78 insertions across the 4 config files + ~237 lines across the 10 new domain files ≈ **315 authored additions** (within the 250–400 U2 budget).

## Work Unit Evidence (U1 / PR1)

| Evidence | Value |
|---|---|
| Focused test command and exact result | `npm run build --prefix backend` → exit code **0**, `tsc` compiled with no errors (result: `ok`). |
| Runtime harness command/scenario and exact result | `N/A — migration not executed; no authorized disposable DB and destructive SQL is out of scope for this batch`. SQL reviewed statically only. |
| Rollback boundary | `migrateExams --down` drops `exam_attempts`, `exam_items`, `exams` in FK order; plus revert of the two script edits (`initDb.ts` table additions, `package.json` script line) and deletion of `migrateExams.ts`. No unrelated behavior touched. |

## Deviations from Design

- (U1) `exam_items(exam_id, ordinal)` index is realized via the required `UNIQUE (exam_id, ordinal)` constraint (identical btree on the same columns) instead of a separate redundant `CREATE INDEX`. Satisfies the uniqueness + index requirements without a duplicate index. No behavioral deviation.
- (U2) The design names `AI_EXAM_*_TIMEOUT_MS` as a glob only. Implemented the two-timeout pair mirroring the established deck convention: `AI_EXAM_TIMEOUT_MS` (per vision/grading call) and `AI_EXAM_TOTAL_TIMEOUT_MS` (total generation). No invented alias beyond this pair.
- (U2) Design's `/health` exposure of the new limits is deferred. `app.ts` (health payload + router mount) is assigned to task 3.5, outside this batch; the values are already available via `env` for that step. No route/files touched here.
- (U3) Design says "JPEG 1600px"; implemented as **longest edge ≤1600px** rather than width-only. Rationale: the stated purpose is bounding vision tokens, and a portrait scan capped by width alone (e.g. 3000×4000 → 1600×2133) costs more tokens than the longest-edge cap (1200×1600). No upscaling; JPEG quality 82 as specified.
- (U3) Alpha is flattened onto white before JPEG encoding. Design does not mention it; without it transparent PNG/WEBP regions encode as black, which would corrupt figures for the vision model.
- (U4) Task 2.3 names `PdfTextExtractor.ts` as the extraction client. Implemented the port adapter as `exams/infra/PdfImageExtractor.ts` instead, because `decks/infra/PdfTextExtractor.ts` is decks-owned and its worker plumbing is private; growing it would couple exams to decks internals and force exporting private helpers. The shared `workers/pdfExtractWorker.ts` **was** extended with the `images` mode exactly as the task names.
- (U4) `skipped` counts pages beyond `EXAM_MAX_PDF_PAGES` in addition to processed pages that yielded no eligible image, so a 30-page PDF with a 25-page cap reports 5 extra skipped pages. Matches the port doc ("inputs/pages that yielded no eligible image") and lets the UI explain why pages were ignored.
- (U4) A page with no embedded figure is rasterized only when it has fewer than 40 non-whitespace characters of extractable text, per the spec's "text-less" wording. The 40-character threshold is an implementation choice, not a spec value.
- (U4) `pdf-parse.getImage` re-encodes embedded images to PNG, so embedded WEBP sources never surface as `webp`; every extracted image still passes `detectExamImageFormat` and is normalized to JPEG downstream. No behavioral impact.
- (U4) Total extracted images are hard-capped at 40 inside the adapter as a memory safety net; `EXAM_MAX_ITEMS` (20) remains the product cap applied by the use case. Excess images are dropped and deliberately not counted as skipped.
- (U5) Design says "batched vision" without a size. Chose **4 images per call**: JSON for four items still fits `maxOutputTokens: 4096`, and a bad batch only risks four images. Batching is internal to `GeminiExamGenerator`; the port signature stays `generateItems(images, mode)`.
- (U5) Design does not say what happens when one image in a batch yields an unusable item. Chose **salvage**: drop that image's item, keep the rest in order, log the drop count, and only fail the exam when nothing survives. Rationale: an exam with 19 of 20 items is useful; a hard failure over one unreadable page discards a paid vision run.
- (U5) The creation mode is stamped by the adapter onto each item before validation; a model-echoed `mode` is discarded. The mode is immutable by product rule, so it must not be model-controlled.
- (U5) `generateVisionLlmJson` re-sends the images with the repair prompt. That costs a second vision call, but parsing a repair without the images would be guessing. Repair happens at most once, then 502 `AI_JSON_INVALID`.
- (U5) `generateLlmText.ts` gained no separate "vision" failover: it reuses the exact deck chain (`GeminiFailover` key rotation, model candidates, 429/503 mapping) with `Groq` explicitly excluded, because Groq is text-only.
- (U5) Embedding `Part[]` support required generalizing a private helper (`deckGenerationConfig` → `llmGenerationConfig`, `runGeminiModelChain(content: string | Part[])`). No public deck function signature changed.
- (U5 correction in U6) The U5 salvage behavior (drop the images whose item failed validation, keep the rest) **contradicted** `specs/exam-generation/spec.md:71` — "The system MUST generate exactly one item per selected image". Removed in U6: an invalid or missing item now fails the whole generation with 502 and names the position (`item 3 of 4 failed validation`). Documented instead of silently kept.
- (U6) The design's data flow uploads before generating. Implemented **generate first, upload after**, because the spec's all-or-nothing rule makes the generator result a precondition for having any item at all: a generation failure now costs zero private uploads, and an orphan asset is impossible because uploads and items are strictly 1:1. The invariants the design cared about (nothing persisted on failure, earlier uploads deleted) are unchanged.
- (U6) Duplicated images (identical normalized bytes) are counted into `skippedCount`, so `itemCount + skippedCount === number of submitted images` always holds. Rationale: the UI must be able to explain every input, and a duplicate is an input that produced no item. The spec's wording covers inputs that "yield no eligible image"; duplicates do yield one, so this is a deliberate, documented widening of the counter.
- (U6) `EXAM_MAX_ITEMS` is enforced **before** calling the AI (dedupe first, then cap), so an over-limit submission is rejected without spending vision quota. Duplicates are removed before the check, so `[a,b,a]` with a cap of 2 is accepted.
- (U6) New error codes introduced where the design named only behaviour: `EXAM_INVALID_NAME` (400), `EXAM_TOO_MANY_ITEMS` (400), `EXAM_NO_ELIGIBLE_IMAGES` (422), `AI_EXAM_TIMEOUT` (503), and storage `EXAM_IMAGE_{UPLOAD,FETCH,DELETE}_FAILED` (502) / `EXAM_IMAGE_NOT_FOUND` (404).
- (U6) The generation timeout is a `Promise.race` with `AI_EXAM_TOTAL_TIMEOUT_MS`. The losing vision promise cannot be cancelled (the SDK path used here has no `AbortController`), so the timer bounds the request, not the provider work. Recorded in a code comment rather than pretended to cancel.

## Issues Found

- None blocking. U1 SQL and U2 types verified by compile only (no runtime execution, by design of those units).
- (U4) Memory note: `getImage` for the whole capped page range can hold up to 25 re-encoded PNGs at once, plus one rendered page at a time. Bounded by `MAX_PDF_UPLOAD_BYTES` + `EXAM_MAX_PDF_PAGES` but worth watching on the free tier; chunking `getImage` per page is the cheap fix if it ever bites.
- (U4) A worker-thread failure surfaces as `422 EXAM_PDF_IMAGES_FAILED`, matching the decks `PDF_QUESTION_BANK_FAILED` precedent even though a crashed worker is arguably server-side. Chosen for contract consistency.
- (U5) The domain schema has no upper bound on `options.length` (only `.min(2)`), so a `test` item with 5+ options would validate even though the prompt asks for exactly 4. Left as-is: adding `.max(4)` would modify the U2-committed domain contract from inside U5 and would reject otherwise usable items. Cosmetic, not blocking.
- (U5) `GeminiExamGenerator` has **no total wall-clock budget**: it applies `AI_EXAM_TIMEOUT_MS` per call, so 5 batches could theoretically run up to 600s against `AI_EXAM_TOTAL_TIMEOUT_MS = 300_000`. Enforcing the total budget needs the abort/race wrapper that belongs to `GenerateExamUseCase` (task 3.4 / U6). U6 must not ship without it.
- (U6, resolved in U6) The total-budget wrapper now lives in `GenerateExamUseCase.generateWithinBudget`. The batch adapter still has no budget of its own; it is bounded by the use case.
- (U6) **Plan defect found and fixed:** `tasks.md` had no task creating `PostgresExamRepository` or `PostgresExamAttemptRepository` — the ports existed since 1.5 but no adapter was ever planned, so 3.5 could not be wired. Added task **3.5** (exam repository) and **4.1** (attempt repository), renumbered the remaining phase 3/4 tasks, and corrected the stale `feature-branch-chain` note (the chosen strategy is `stacked-to-main`). Task count 27 → 29.
- (U6) **Resolved with live evidence:** `CloudinaryExamImageStorage.fetchImage` uses `private_download_url` with `type: 'authenticated'`. Verified against the real account on 2026-12-02 (see the U6 live row): upload succeeded, an **unsigned** public delivery URL returned **401** (assets are not enumerable), the **signed** download returned the exact 1163 bytes with a valid JPEG signature, a missing publicId mapped to 404 `EXAM_IMAGE_NOT_FOUND`, double `destroy` was idempotent, and a fetch after deletion returned 404. The fallback to a signed delivery URL is not needed.

## Remaining Tasks

- [ ] 3.5–3.7 (U7–U8: exam repository, routes + mount, create/read verification), then Phases 4–6 (U9–U14). Not part of this batch.
