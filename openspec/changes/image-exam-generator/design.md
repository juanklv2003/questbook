# Design — Image Exam Generator

## Technical Approach

New `backend/src/modules/exams/` (hex layering): `domain/` ports, `infra/` adapters (extraction, storage, generator, grader, repos), `useCases/`, `http/`. Mounted at `/api/v1/exams` behind `authMiddleware.requireAuth`.

Generation is one request: validate → normalize → worker extraction → dedupe/cap → Gemini photo/text filter → batched vision generation → validate JSON → private upload → insert in one transaction; failure before COMMIT persists nothing, and earlier uploads are deleted best-effort. Both AI steps run before any upload. Images stream through `GET /exams/:id/items/:itemId/image` after an ownership check, superseding the proposal's signed-URL mitigation: signed URLs cannot be owner-scoped.

## Architecture Decisions

| # | Decision | Rejected | Rationale |
|---|---|---|---|
| 1 | `exams` module, own tables | `mode` on `decks` | Different lifecycle; decks untouched. |
| 2 | `exams`, `exam_items`, `exam_attempts` | JSONB blob | Per-item grading, review, retake. |
| 3 | Worker `images`: pinned `pdfjs-dist` `paintImageXObject`, embedded figures only | OCR; whole-page raster | Text must never become an image item, even when its text layer is missing. |
| 4 | JPEG 1600px q82 (`@napi-rs/canvas`) | Originals | Bounds tokens; fixes EXIF. |
| 5 | Cloudinary `image`/`authenticated`, `IExamImageStoragePort` | Public URLs; `bytea` | Private; no DB bloat. |
| 6 | Stream after ownership check | Signed URL | Signed URLs leak. |
| 7 | `generateVisionLlmText` + `inlineData`, reuse `GeminiFailover`; no Groq | Extend `generateLlmText` | Groq is text-only. |
| 8 | 4 images/call (20 items → ≤5 calls), JSON mode, `thinkingBudget: 0` | One call per image | Quota is per model/day. |
| 9 | `GeminiExamGrader`: 0–100 + feedback/nuance/improvements; no pass/fail; failure stores nothing | Heuristic score | Result, not a verdict. |
| 10 | Test graded from `correct_index` | AI judge | Stored key decides. |
| 11 | `examGenerateLimiter` 3/h, `examGradeLimiter` 30/h | Reuse deck limiter | Vision costs more. |
| 12 | Hooks + containers; `BookCard.kind`; drawer tab | Separate screen | One library. |
| 13 | `IExamImageFilterPort` + `GeminiExamImageFilter`: 4 images/call, order preserved, strict label count | Pixel heuristics; OCR | Reuses the existing vision chain; a caption inside a real figure does not make it text. |

## Data Flow

```mermaid
sequenceDiagram
  participant U as Client
  participant C as Controller
  participant W as PdfWorker
  participant S as Store
  participant A as Gemini
  participant DB as Postgres
  U->>C: POST /exams (mode, images, pdfs)
  C->>W: mode=images (capped)
  W-->>C: images[] + skipped
  C->>A: classify photos vs text (4/call)
  A-->>C: labels -> photos + rejected
  C->>A: batched inlineData on photos
  A-->>C: items JSON
  C->>S: upload authenticated
  C->>DB: insert (1 tx)
  C-->>U: 201 exam
```

```mermaid
sequenceDiagram
  participant U as Client
  participant E as Router
  participant G as Grader
  participant S as Store
  participant DB as Postgres
  U->>E: POST answers {text}
  E->>DB: load attempt (owner)
  E->>S: fetch image
  E->>G: grade(image, reference, text)
  G-->>E: score, feedback, nuance
  E->>DB: store answer
  E-->>U: graded item
```

```mermaid
sequenceDiagram
  participant U as Client
  participant E as Router
  participant DB as Postgres
  U->>E: POST answers {selectedIndex}
  E->>DB: check correct_index, store
  U->>E: POST submit
  E->>DB: load answers, compute score
  E-->>U: attempt + review (keys visible)
```

## File Changes

| Path | Change |
|---|---|
| `modules/exams/**` | New module |
| `core/ai/generateLlmText.ts`, `workers/pdfExtractWorker.ts`, `modules/decks/infra/PdfTextExtractor.ts` | `generateVisionLlmText`, `inlineData`, `images` mode |
| `config/{env,uploadLimits,schemaGuard}.ts`, `core/middlewares/rateLimits.ts`, `app.ts`, `scripts/migrateExams.ts` | Limits, columns, limiters, mount, migration |
| `frontend/src/{hooks,containers,components,types,i18n}/**` | Exam UI, types, copy |
| `docs/project-context.md`, `docs/DEPLOYMENT.md` | Schema, endpoints, env |

## Interfaces / Contracts

`exams(id, user_id, name, mode ('written'|'test'), item_count, skipped_count, created_at)`; `exam_items(id, exam_id, ordinal, image_public_id, image_format, prompt, options JSONB, correct_index, reference)`; `exam_attempts(id, exam_id, user_id, status ('in_progress'|'submitted'), answers JSONB, score, max_score, started_at, finished_at)`. Indexes: `exams(user_id, created_at)`, `exam_items(exam_id, ordinal)`, `exam_attempts(exam_id, user_id, started_at)`. `written` items keep `prompt = NULL` (image only) plus `reference`; `test` items hold `prompt`, `options`, `correct_index`, `reference`.

Authenticated: `GET/POST /exams`; `GET /exams/:id`; `GET /exams/:id/items/:itemId/image`; `POST/GET /exams/:id/attempts`; `GET .../attempts/:attemptId`; `POST .../answers|submit`.

Pre-submit items: `{itemId, imageUrl}` (+ `prompt`/`options` for `test`); `reference`/`correctIndex` only post-submit. Item `score`: 0–100 `written`, 1/0 `test`. Submit scores unanswered items 0. Errors: `400` validation, `403` non-owner, `404` unknown, `422` no eligible image, `429` limiter/quota.

## Testing Strategy

No runner (`strict_tdd: false`). Gates: both `npm run build`s, then curl/UI: mixed sources, immutable mode, bad type, item cap, no eligible image (422, nothing saved), non-owner 403, grading failure keeps attempt usable, unanswered submit scores 0, retake keeps history, keys hidden pre-submit. Not auto-verifiable: vision, heuristics, quota.

## Threat Matrix

| Threat | Mitigation |
|---|---|
| Malicious upload | Magic bytes, size/page caps, timeout |
| Prompt injection from image text | Pixels are data; zod-validated output |
| IDOR on images/history | Ownership check per read |
| AI quota abuse | Dedicated limiters |
| Stored XSS from AI text | React escaping only |
| Routing, shell, subprocess, VCS, PR, executable classification | N/A: no new routing or shell |

## Migration / Rollout

`scripts/migrateExams.ts` creates tables/indexes (`IF NOT EXISTS`); `--down` drops in FK order. Rollback: revert + `--down`. Migrate → deploy. `schemaGuard` gains `exams.mode`, `exam_items.reference`, `exam_attempts.status` (warn-only). New env: `EXAM_MAX_ITEMS` 40, `EXAM_IMAGE_MAX_MB` 8, `EXAM_MAX_PDF_PAGES` 25, `AI_EXAM_*_TIMEOUT_MS`, `EXAM_ANSWER_MAX_CHARS` 2000, exposed via `/health` and `uploadConfig.ts`.

## Open Questions

- Figure thresholds may need tuning.
- No multimodal fallback; acceptable for now.
