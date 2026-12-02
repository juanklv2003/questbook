# Proposal: Image Exam Generator

## Intent
Users study image-heavy material (PDF figures, scans, photos of notes/diagrams), but the app only ingests PDF text — no vision, no image cards, no exam type. This adds image exams: AI shows an image; the user explains it (`written`, AI-graded) or answers an MCQ (`test`, auto-graded).

## Scope

### In Scope
- New "image exam" type via the "+ Nuevo Libro" entry, separate from decks.
- Sources: PDF embedded figures + rasterized scan pages; standalone jpg/png/webp; mixed.
- Modes: `written` (image-only, AI-graded), `test` (image + MCQ, auto-graded).
- Library persistence, retake, attempt history, item review.
- ES/EN copy.

### Out of Scope
- Handwriting guarantees; PDF text OCR; rich media; sharing/export; multi-user; auto-run migrations.

## Capabilities

### New Capabilities
- `exam-generation`: sources → images → exam items + persistence.
- `exam-session`: taking, vision grading, scoring, review, retake/history.

### Modified Capabilities
- None.

## Approach
- New `backend/src/modules/exams/{domain,useCases,infra,http}` module.
- Multimodal AI: image `inlineData` in `core/ai/generateLlmText.ts`, reusing `GeminiFailover`/`geminiModels`.
- Extraction: reuse `PdfTextExtractor`/`getScreenshot` + `@napi-rs/canvas` for figures and scans.
- Standalone uploads via multer; private Cloudinary storage.
- Tables `exams`, `exam_items`, `exam_attempts` + migration + `schemaGuard`.
- Frontend: hooks (`useExamGenerator`, `useExamSession`), containers, organisms; entry via `CreateDeckDrawer`/`DeckUploader`; i18n `{es,en}.ts`; types `index.ts`.
- Upload limits (`uploadLimits.ts`+env); dedicated vision limiter.

## Affected Areas

| Area | Impact | Description |
|------|--------|-------------|
| `backend/src/modules/exams/**` | New | Module layers |
| `backend/src/core/ai/generateLlmText.ts` | Modified | Image input |
| `backend/src/modules/decks/infra/PdfTextExtractor.ts` | Modified | Extraction |
| `backend/src/scripts/migrate*.ts`, `initDb.ts` | New/Modified | Exam tables |
| `backend/src/config/uploadLimits.ts`, `env.ts` | Modified | Limits |
| `backend/src/config/schemaGuard.ts` | Modified | Columns |
| `frontend/src/hooks/useExam*.ts` | New | Fetching |
| `frontend/src/containers/**`, `components/**` | New | Exam UI |
| `frontend/src/i18n/{es,en}.ts`, `types/index.ts` | Modified | Copy + types |

## Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| Image cost/latency/quota (5/hr tight) | High | Batch, item cap, separate limiter |
| Extraction/version coupling | Med | Pin deps; fall back to page raster |
| Written grading subjectivity | Med | Rubric prompt, structured score + nuance |
| Storage / privacy | Med | Private Cloudinary, signed URLs |
| Large PDFs / OOM | Med | Page caps, streamed temp files |
| Pages with no images | Med | Skip page, notify |

## Rollback Plan
Additive only: revert code, drop new tables via down-migration; new routes/UI unreachable until shipped. Existing flows unchanged.

## Success Criteria
- [ ] Both `npm run build`s pass.
- [ ] Written exam: explain image, grade + feedback, retake, history.
- [ ] Test exam: auto-grade + review wrong items.
- [ ] ES/EN copy on every new surface.
