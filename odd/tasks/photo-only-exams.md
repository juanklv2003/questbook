# Photo-only exams (no text treated as images)

Objective: exams must use only real photos/figures from the source PDF; never turn text into an image item.
Branch: `main` (working tree changes, no commits requested). Delivery: `ask-on-risk`.
Verification: `npm run build --prefix backend`, `npm run build --prefix frontend`, `npm run lint --prefix frontend` (no test runner in this repo).

## Specs

- **S1** — User request, verbatim: "actualiza el repo y revisa los examenes hay q corregir lo q muestra, ahora mismo enseña fotos del pdf y pregunta eso esta bien el problema es q hay cosas como los textos q los coge como si fueran imagenes y no queremos eso solo queremos fotos no texto del pdf"
- **S2** — Decision, verbatim: "Ambos filtros (recomendado)" = stop rendering text-less/text-scanned whole pages into images AND classify embedded images with the existing Gemini vision chain, rejecting those whose content is text (captures, formulas, text tables). Keep real photos, diagrams, charts and figures.
- **S3** — `extractPdfImages` must never rasterize a page. A page with no eligible embedded image is skipped and counted; `renderTextLessPage`, `TEXT_LESS_MAX_CHARS` and `RENDER_SCALE` are removed.
- **S4** — A new `IExamImageFilterPort` + Gemini adapter classifies images in batches of four, preserving order, returning only photos/figures and a rejected count. Text-only/captured-text images are rejected before AI question generation and before any Cloudinary upload. Captions/labels inside a real figure do not make it text.
- **S5** — `GenerateExamUseCase` runs filter -> dedupe -> generate inside one wall-clock budget. Skipped count includes past-cap pages, pages without embedded images, duplicates and text-rejected images. Zero surviving photos fails with `EXAM_NO_ELIGIBLE_IMAGES` and nothing is persisted/uploaded.
- **S6** — `FormasInclusionesExam` renders the image for the current question (`items[index]`), not always the last item's image.
- **S7** — `docs/project-context.md` and the `image-exam-generator` OpenSpec specs describe photo-only extraction and the AI text filter.

## Tasks

- [x] T1 (S3) Remove whole-page rasterization from `pdfImages.ts`. Route: inline.
- [x] T2 (S4) Add filter port + Gemini vision adapter. Route: inline.
- [x] T3 (S5) Wire filter into `GenerateExamUseCase` and `ExamRouter` DI. Route: inline.
- [x] T4 (S6) Fix per-question image in `FormasInclusionesExam.tsx`. Route: inline.
- [x] T5 (S7) Update docs and OpenSpec specs. Route: inline.
- [x] T6 (S1-S7) Build + lint verification; report results. Route: inline.

## Log

- **L1** (user, verbatim, sent twice in the same message): "actualiza el repo y revisa los examenes hay q corregir lo q muestra, ahora mismo enseña fotos del pdf y pregunta eso esta bien el problema es q hay cosas como los textos q los coge como si fueran imagenes y no queremos eso solo queremos fotos no texto del pdf"
- **L2** (user choice): "Ambos filtros (recomendado)" — chosen from three options; the other two were "Solo imágenes embebidas" and "Filtrar con IA las imágenes".
- **L3** finding: `pdfImages.ts` extracts EVERY embedded image >=160px and rasterizes a page when it has <40 non-whitespace characters of extractable text. The spec explicitly intended "scanned or text-less PDF pages rendered as images"; the user now wants that removed.
- **L4** finding: `frontend/src/components/organisms/FormasInclusionesExam.tsx` uses `items[items.length - 1].imageUrl` for every question, so the same (last) image is shown throughout the exam.
- **L5** decision: classification uses the existing `generateVisionLlmJson` + `GeminiFailover` chain (same as question generation). No new dependency, no OCR library. A malformed or short reply fails generation so no partial exam is persisted.
- **L6** repo updated with `git pull --ff-only` from `1381786` to `01c98ac`; local `.atl/*` skill-registry edits were left untouched.
- **L7** verification: `npm.cmd run build --prefix backend` exit 0; `npm.cmd run build --prefix frontend` exit 0 (the VITE_API_URL warning is expected in dev); `npm.cmd run lint --prefix frontend` exit 1 with 1 error + 6 warnings, all in files untouched by this change (`GuidedTour.tsx:148`, `useFlashcardStudy.ts:145`). `GuidedTour.tsx:148` was confirmed present at HEAD via `git show HEAD:...`, so it is pre-existing and out of scope. `npm.ps1` is blocked by the machine's PowerShell execution policy, so `npm.cmd` was used.
- **L8** delivery: commit `9b46f9b` (`fix(exams): keep only photos, reject text images from PDFs`) pushed to `origin/main`; `.atl/*` local skill-registry edits intentionally excluded.
- **L9** follow-up (user: "commit push y sigues"): fixed the pre-existing lint error in `GuidedTour.tsx:148` (expression statement -> `if (selector)`) and removed the outer-scope `LAST_INDEX` from that effect's dependency array. `npm.cmd run lint --prefix frontend` now exits 0 with 5 pre-existing warnings in `useFlashcardStudy.ts:145`; `npm.cmd run build --prefix frontend` still exits 0. Second commit pushed to `origin/main`.
- **L10** follow-up 2 (user: "sigue"): wrapped the conditional `tarjetas` initialization in `useMemo`, stabilizing the reference used by `orderedTarjetas`, the resume/autosave effects and the resume/restart callbacks. The `?? []` branch no longer creates a fresh array on every render, so those effects and timers are no longer restarted needlessly. `npm.cmd run lint --prefix frontend` exits 0 with 0 warnings; frontend build exits 0. Third commit pushed to `origin/main`.
