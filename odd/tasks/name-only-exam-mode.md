# Name-only exam mode

Objective: add a third exam mode where the AI emits only the correct name of each image and grading is deterministic, so it spends less AI.
Branch: `main`. Delivery: `ask-on-risk`. Verification: `npm run build --prefix backend`, `npm run build --prefix frontend`, `npm run lint --prefix frontend`, plus deterministic scripts against compiled `dist/` (no test runner in this repo).

## Specs

- **S1** — User request, verbatim: "vale va perfe lo de los examenes pero hay q hacer un modo de examenes pero solo con poner el nombre de lo q es la imagen q sea correcta solo nombres nada de lo demas, es un modo q gasta menos IA"
- **S2** — User decision, verbatim: "Coincidencia normalizada (Recommended)" — grade the typed name by normalized equality (case, diacritics, extra whitespace and leading articles removed), with zero AI calls during grading.
- **S3** — New `ExamMode` value `name`: `EXAM_MODES`, zod discriminated unions for generated items and stored answers, and the `exams.mode` DB `CHECK` accept it. Existing written/test exams and answers keep working unchanged.
- **S4** — Generation asks for one short Spanish name per image only, with a smaller output token budget; the item stores it in `reference`, leaving `prompt`/`options`/`correct_index` NULL.
- **S5** — Grading for `name` compares the learner's text against the stored name with normalized equality, returns 0/100 without calling Gemini or Groq, and the review screen shows the correct name.
- **S6** — UI offers the new mode at creation and uses a short single-line answer field; i18n stays in European Spanish; `docs/project-context.md`, `docs/DEPLOYMENT.md` and the idempotent migration script are updated in the same change.

## Tasks

- [x] T1 (S3, S6) Domain + idempotent DB migration for the `name` mode. Route: inline. Evidence: `EXAM_MODES` includes `name`; `migrateExamNameMode.ts` + `migrate:exam-name-mode`.
- [x] T2 (S4) Generator prompt/schema and small token budget for `name`. Route: inline. Evidence: 12 images/call, 1,024 output tokens, name-only prompt; deterministic check produced 13 name items in 2 batches.
- [x] T3 (S2, S5) Deterministic normalized grading wired into submit and review. Route: inline. Evidence: `normalizeExamName` + `gradeName`, zero AI calls, 5 grading cases passed.
- [x] T4 (S1, S6) Frontend mode selector, short answer input, review copy. Route: inline. Evidence: `ExamUploader`, `ExamPlayer`, `ExamReview`, es/en keys; build + lint exit 0.
- [x] T5 (S6) Docs, deployment migration order, DTO validation. Route: inline. Evidence: `docs/DEPLOYMENT.md`, `docs/project-context.md`, `examModeSchema` accepts `name`.
- [x] T6 (S1-S6) Build + lint + deterministic checks; report results. Route: inline. Evidence: backend build, frontend build, lint and `name-mode-check.cjs` all exit 0.

## Log

- **L1** (user, verbatim): "vale va perfe lo de los examenes pero hay q hacer un modo de examenes pero solo con poner el nombre de lo q es la imagen q sea correcta solo nombres nada de lo demas, es un modo q gasta menos IA"
- **L2** (user choice): "Coincidencia normalizada (Recommended)" — normalized exact match, no AI grading; other options were flexible contains-match and AI synonym grading.
- **L3** finding: `exams.mode` has `CHECK (mode IN ('written', 'test'))` in `migrateExams.ts`, so a new mode needs a separate idempotent migration; `ExamMode` appears in backend domain, item/attempt zod unions, generator, grader and frontend types.
- **L4** decision: implement grading as a pure function in the grader port so submit/review need no provider call; keep `written` and `test` paths untouched.
- **L5** verification: backend build, frontend build and lint exit 0; deterministic script against `dist/` passed: 13 name items in 2 batches (12+1), strict schema keeps only `mode`/`reference`, grading normalizes case/diacritics/articles and scores 0/100 without any provider call, and the use case persists NULL prompt/options/correct_index.
- **L6** also completed from the earlier request: `cursor-pointer` on `ModeEdgeSwitch`, `es.ts` switched to European Spanish (verified no voseo forms remain), and `QuotaCountdownAlert` wired into exam creation via `useExams`/`ExamUploader`.
- **L7** pending: apply `npm run migrate:exam-name-mode` manually before deploying (Render does not run migrations); no commit yet.
