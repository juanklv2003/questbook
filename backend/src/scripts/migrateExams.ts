import { neon } from '@neondatabase/serverless';
import * as dotenv from 'dotenv';

dotenv.config();

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('DATABASE_URL is not defined in the environment or .env file');
}

const sql = neon(connectionString);

async function run() {
  const isRollback = process.argv.includes('--down');

  try {
    if (isRollback) {
      console.log('Rolling back migration: dropping exam_attempts, exam_items, exams...');
      // Drop in FK dependency order: attempts and items reference exams first.
      await sql`DROP TABLE IF EXISTS exam_attempts;`;
      await sql`DROP TABLE IF EXISTS exam_items;`;
      await sql`DROP TABLE IF EXISTS exams;`;
      console.log('Rollback successful.');
      return;
    }

    console.log('Running migration: creating exams, exam_items, exam_attempts...');

    // exams: one owned image exam. mode is immutable after creation.
    await sql`
      CREATE TABLE IF NOT EXISTS exams (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        mode VARCHAR(20) NOT NULL CHECK (mode IN ('written', 'test', 'name')),
        color VARCHAR(20),
        item_count INT NOT NULL DEFAULT 0,
        skipped_count INT NOT NULL DEFAULT 0,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;

    // exam_items: one row per selected image. written items keep prompt/options/
    // correct_index NULL (image only) and rely on reference; test items fill all.
    await sql`
      CREATE TABLE IF NOT EXISTS exam_items (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
        ordinal INT NOT NULL,
        image_public_id TEXT NOT NULL,
        image_format VARCHAR(20) NOT NULL,
        prompt TEXT,
        options JSONB,
        correct_index INT,
        reference TEXT,
        UNIQUE (exam_id, ordinal)
      );
    `;

    // exam_attempts: owner-scoped attempts with answers and grading.
    await sql`
      CREATE TABLE IF NOT EXISTS exam_attempts (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status VARCHAR(20) NOT NULL DEFAULT 'in_progress'
          CHECK (status IN ('in_progress', 'submitted')),
        answers JSONB NOT NULL DEFAULT '{}'::jsonb,
        per_item_graded JSONB NOT NULL DEFAULT '[]'::jsonb,
        score INT,
        max_score INT,
        started_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        finished_at TIMESTAMP WITH TIME ZONE
      );
    `;

    // Index: owning learner's exams in recency order.
    await sql`
      CREATE INDEX IF NOT EXISTS idx_exams_user_created ON exams (user_id, created_at);
    `;
    // Older rows were created before grading was stored per item; the column is
    // added here so `migrate:exams` also repairs an already-created table.
    await sql`
      ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS per_item_graded JSONB NOT NULL DEFAULT '[]'::jsonb;
    `;
    // Same repair for exams.color: tables created before the color feature.
    await sql`
      ALTER TABLE exams ADD COLUMN IF NOT EXISTS color VARCHAR(20);
    `;
    // Index: exam_items(exam_id, ordinal) is already covered by the UNIQUE
    // (exam_id, ordinal) constraint above; only the two remaining indexes are created.
    // Index: attempt history lookups per exam/owner ordered by start time.
    await sql`
      CREATE INDEX IF NOT EXISTS idx_exam_attempts_exam_user_started
        ON exam_attempts (exam_id, user_id, started_at);
    `;

    console.log('Migration successful (exams, exam_items, exam_attempts + indexes).');
  } catch (error) {
    console.error('Error during migration:', error);
    process.exit(1);
  }
}

run();
