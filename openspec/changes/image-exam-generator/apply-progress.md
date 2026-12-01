# Apply Progress — Image Exam Generator

## Delivery Context

- Chain strategy: `stacked-to-main`
- Current batch: **U1 / PR1** (tasks 1.1–1.2)
- Mode: Standard (no test runner; `strict_tdd: false`)
- Batch scope: migration script + `initDb` tables only. No later tasks.

## Completed Tasks (cumulative)

- [x] 1.1 `scripts/migrateExams.ts`: create `exams`/`exam_items`/`exam_attempts` + indexes; `--down` drops in FK order; add `migrate:exams` script.
- [x] 1.2 `scripts/initDb.ts`: add three tables (and indexes) for fresh installs.

Progress: **2/27 tasks complete.**

## Files Changed

| File | Action | What Was Done |
|------|--------|---------------|
| `backend/src/scripts/migrateExams.ts` | Created | Idempotent `CREATE TABLE IF NOT EXISTS` for `exams`, `exam_items`, `exam_attempts`; indexes; `--down` drops `exam_attempts` → `exam_items` → `exams`. |
| `backend/src/scripts/initDb.ts` | Modified | Added the same three tables + indexes in dependency order after `study_sessions`. |
| `backend/package.json` | Modified | Added `"migrate:exams": "ts-node src/scripts/migrateExams.ts"`. |
| `openspec/changes/image-exam-generator/tasks.md` | Modified | Marked 1.1 and 1.2 `[x]`. |

## Schema Implemented

- `exams(id UUID PK, user_id UUID NOT NULL → users(id) ON DELETE CASCADE, name TEXT NOT NULL, mode VARCHAR(20) CHECK IN ('written','test') NOT NULL, item_count INT NOT NULL DEFAULT 0, skipped_count INT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP)`.
- `exam_items(id UUID PK, exam_id UUID NOT NULL → exams(id) ON DELETE CASCADE, ordinal INT NOT NULL, image_public_id TEXT NOT NULL, image_format VARCHAR(20) NOT NULL, prompt TEXT NULL, options JSONB NULL, correct_index INT NULL, reference TEXT NULL, UNIQUE (exam_id, ordinal))`.
- `exam_attempts(id UUID PK, exam_id UUID NOT NULL → exams(id) ON DELETE CASCADE, user_id UUID NOT NULL → users(id) ON DELETE CASCADE, status VARCHAR(20) DEFAULT 'in_progress' CHECK IN ('in_progress','submitted') NOT NULL, answers JSONB NOT NULL DEFAULT '{}'::jsonb, score INT NULL, max_score INT NULL, started_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP, finished_at TIMESTAMPTZ NULL)`.
- Indexes: `idx_exams_user_created (user_id, created_at)`; `exam_items(exam_id, ordinal)` served by the `UNIQUE (exam_id, ordinal)` constraint; `idx_exam_attempts_exam_user_started (exam_id, user_id, started_at)`.

## Work Unit Evidence (U1 / PR1)

| Evidence | Value |
|---|---|
| Focused test command and exact result | `npm run build --prefix backend` → exit code **0**, `tsc` compiled with no errors (result: `ok`). |
| Runtime harness command/scenario and exact result | `N/A — migration not executed; no authorized disposable DB and destructive SQL is out of scope for this batch`. SQL reviewed statically only. |
| Rollback boundary | `migrateExams --down` drops `exam_attempts`, `exam_items`, `exams` in FK order; plus revert of the two script edits (`initDb.ts` table additions, `package.json` script line) and deletion of `migrateExams.ts`. No unrelated behavior touched. |

## Deviations from Design

- `exam_items(exam_id, ordinal)` index is realized via the required `UNIQUE (exam_id, ordinal)` constraint (identical btree on the same columns) instead of a separate redundant `CREATE INDEX`. This satisfies both the uniqueness requirement and the design's index requirement without a duplicate index. No behavioral deviation.

## Issues Found

- None. Static review only; migration intentionally not executed (see runtime harness note).

## Remaining Tasks

- [ ] 1.3–1.5 (U2 / PR2), then Phases 2–6 (U3–U12). Not part of this batch.
