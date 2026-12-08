# Tasks: Image Exam Generator

## Review Workload Forecast

Estimated 3100–4500 changed lines; 12 work units (U6/U8/U10/U11 sub-split if >400).

```text
Decision needed before apply: Yes
Chained PRs recommended: Yes
Chain strategy: stacked-to-main
400-line budget risk: High
```

### Work Units

Tests: B=`npm run build --prefix backend` · L=`npm run lint --prefix frontend` · F=`npm run build --prefix frontend`

|Unit (tasks)|PR|Lines|Test|Harness|Rollback|
|---|---|---|---|---|---|
|U1 migration+tables+initDb (1.1-1.2)|PR1|200-250|B|migrate+`--down`|revert+`--down`|
|U2 config/env/limits/ports+zod (1.3-1.5)|PR2|250-400|B|N/A: config only|revert|
|U3 magic bytes+normalizer (2.1-2.2)|PR3|150-250|B|N/A: covered in U7|revert infra|
|U4 worker images+extractor (2.3)|PR4|250-400|B|PDF→images+skipped|revert worker|
|U5 vision LLM+generator (3.1-3.2)|PR5|250-400|B|sample images→items|revert AI|
|U6 storage+use case+cleanup (3.3-3.4)|PR6|350-450|B|fail→no partial|revert storage/useCase|
|U7 exam repository (3.5)|PR7|250-350|B|N/A: no disposable DB|revert repo|
|U8 create/read/image routes+mount (3.6-3.7)|PR8|250-400|B|curl mixed/422/403|revert routes|
|U9 attempt repository+grader (4.1-4.2)|PR9|350-450|B|stub grader→0-100|revert repo/grader|
|U10 session use cases (4.3)|PR10|350-450|B|stub grader, in-memory repo|revert use cases|
|U11 attempt/answers/submit/review HTTP (4.4-4.5)|PR11|250-400|B|curl submit=0/403|revert routes|
|U12 FE generation (5.1-5.4)|PR12|350-450|L|UI create mixed|revert FE gen|
|U13 FE session (6.1-6.3)|PR13|350-450|F|UI take/retake/review|revert FE session|
|U14 docs+final verification (6.4-6.5)|PR14|100-200|B+F|full curl+UI matrix|revert docs|

Chain strategy: `stacked-to-main` — every PR targets `main` and merges in order (PR1 first).

## Phase 1: Foundation

- [x] 1.1 `scripts/migrateExams.ts`: create `exams`/`exam_items`/`exam_attempts`+indexes; `--down` drops FK order; add `migrate:exams` script.
- [x] 1.2 `scripts/initDb.ts`: add three tables.
- [x] 1.3 `config/schemaGuard.ts` `exams.mode`/`exam_items.reference`/`exam_attempts.status`; `config/env.ts` `EXAM_MAX_ITEMS=20`,`EXAM_IMAGE_MAX_MB=8`,`EXAM_MAX_PDF_PAGES=25`,`AI_EXAM_*_TIMEOUT_MS`,`EXAM_ANSWER_MAX_CHARS=2000`.
- [x] 1.4 `config/uploadLimits.ts` limits; `core/middlewares/rateLimits.ts` `examGenerateLimiter`3/h,`examGradeLimiter`30/h.
- [x] 1.5 `modules/exams/domain`: `Exam`/`ExamItem`/`ExamAttempt`, zod, ports `IExamRepository`,`IExamAttemptRepository`,`IExamImageStoragePort`,`IExamGeneratorPort`,`IExamGraderPort`,`IPdfImageExtractorPort`.

## Phase 2: Extraction

- [x] 2.1 `modules/exams/infra/magicBytes.ts`: validate jpg/png/webp magic bytes+size.
- [x] 2.2 `modules/exams/infra/imageNormalizer.ts`: `@napi-rs/canvas` JPEG 1600px q82.
- [x] 2.3 `workers/pdfExtractWorker.ts`+`PdfTextExtractor.ts`: `images` mode (`paintImageXObject`,`getScreenshot` fallback), page caps, skipped count.

## Phase 3: Generation + routes

- [x] 3.1 `core/ai/generateLlmText.ts`: `generateVisionLlmText` (`inlineData`), reuse `GeminiFailover`, `thinkingBudget:0`, JSON parse failure → one repair retry.
- [x] 3.2 `modules/exams/infra/GeminiExamGenerator.ts`: 4 images/call, per-mode shape, validated per item; exactly one item per image (all-or-nothing).
- [x] 3.3 `modules/exams/infra/CloudinaryExamImageStorage.ts`: `image`/`authenticated` upload+fetch+delete.
- [x] 3.4 `modules/exams/useCases/GenerateExamUseCase.ts`: validate→dedupe→cap→generate (total budget)→upload→tx insert; best-effort cleanup; no partial exam.
- [x] 3.5 `modules/exams/infra/PostgresExamRepository.ts`: `create` in one transaction (exam + all items, ordinals from array order), `findByIdForUser`, `findItems`, `findItemById`, `findAllByUser`.
- [x] 3.6 `modules/exams/http/ExamRouter.ts`+`ExamController.ts`+multer: POST/GET `/exams`, GET `/exams/:id`, owner-checked image stream; mount `app.ts`.
- [x] 3.7 Verify: `npm run build --prefix backend` green. Curl cases (mixed, bad type, cap, 422, non-owner) pending: no local `.env`/DB.

## Phase 4: Session + grading

- [x] 4.1 `modules/exams/infra/PostgresExamAttemptRepository.ts`: create, owner-scoped read, submit in place (score/max/status/finished_at/per_item_graded), history.
- [x] 4.2 `modules/exams/infra/GeminiExamGrader.ts`: 0–100+feedback/nuance/improvements; failure stores nothing.
- [x] 4.3 `modules/exams/useCases/ExamUseCases.ts`: StartAttempt, SubmitAttempt (grading before persist, unanswered=0), GetAttemptReview, ListAttempts, Retake, DeleteExam. Deviation: one submit endpoint instead of per-answer save endpoints (answers persist on submit; spec does not require per-answer persistence).
- [x] 4.4 `modules/exams/http`: attempts/submit/review/retake routes, owner checks, answer bounds, keys hidden pre-submit (revealed only in submit/review responses).
- [ ] 4.5 Verify: curl submit=0, grading failure keeps attempt, retake keeps history, non-owner 403 — pending (no local DB).

## Phase 5: Frontend generation

- [x] 5.1 `frontend/src/types/index.ts`: Exam/ExamItem/ExamAttempt/GradedItem/ExamAnswerInput DTOs.
- [x] 5.2 `frontend/src/hooks/useExams.ts` (`useExams`), `components/containers/ExamLibraryContainer.tsx`, `lib/uploadConfig.ts` exam limits from `/health`.
- [x] 5.3 `components/organisms/ExamUploader.tsx` in `CreateDeckDrawer`; navbar `onOpenExams` opens the exam library. `BookCard.kind` not used: exams live in their own view, not on the bookshelf.
- [x] 5.4 `i18n/es.ts`+`en.ts` exam keys; `npm run lint --prefix frontend` 0 errors (5 pre-existing warnings).

## Phase 6: Frontend session + docs

- [x] 6.1 `frontend/src/hooks/useExams.ts` (`useExamSession`), `components/containers/ExamSessionContainer.tsx`.
- [x] 6.2 `components/organisms/ExamPlayer.tsx` (written image-only / test MCQ), `ExamReview.tsx` (score, per-item review, retake).
- [x] 6.3 `i18n/es.ts`+`en.ts` session keys; `npm run build --prefix frontend` green (also simulated Vercel prod build).
- [ ] 6.4 Verification: builds + lint green; UI mixed/retake/review pending (no local `.env`). Threat review: magic bytes, owner-scoped routes, best-effort orphan cleanup, React escaping.
- [ ] 6.5 Docs: `docs/project-context.md` and `docs/DEPLOYMENT.md` updated; `backend/.env.example` update blocked by file permissions (vars documented in docs and `env.ts`).
