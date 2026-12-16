import { neon } from '@neondatabase/serverless';
import * as dotenv from 'dotenv';

dotenv.config();

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is not defined in the environment or .env file");
}

const sql = neon(connectionString);

async function initDb() {
  try {
    console.log("Connecting to the database via Neon Serverless Driver...");

    // Folders table
    await sql`
      CREATE TABLE IF NOT EXISTS folders (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name TEXT NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;
    console.log("Created table: folders");

    // Decks table
    await sql`
      CREATE TABLE IF NOT EXISTS decks (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name TEXT NOT NULL,
        folder_id UUID REFERENCES folders(id) ON DELETE SET NULL,
        shelf_index INT NOT NULL DEFAULT 0,
        position INT NOT NULL DEFAULT 0,
        studied_count INT NOT NULL DEFAULT 0,
        correct_count INT NOT NULL DEFAULT 0,
        color VARCHAR(20),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;
    console.log("Created table: decks");

    // Shelf columns for databases created before this change
    await sql`
      ALTER TABLE decks ADD COLUMN IF NOT EXISTS shelf_index INT NOT NULL DEFAULT 0;
    `;
    await sql`
      ALTER TABLE decks ADD COLUMN IF NOT EXISTS position INT NOT NULL DEFAULT 0;
    `;
    console.log("Ensured columns: decks.shelf_index, decks.position");

    // Study-progress counters for databases created before this change.
    // progress_percent is derived (round(100*correct/studied), null when 0).
    await sql`
      ALTER TABLE decks ADD COLUMN IF NOT EXISTS studied_count INT NOT NULL DEFAULT 0;
    `;
    await sql`
      ALTER TABLE decks ADD COLUMN IF NOT EXISTS correct_count INT NOT NULL DEFAULT 0;
    `;
    console.log("Ensured columns: decks.studied_count, decks.correct_count");

    // Spine accent chosen at creation. NULL = legacy deck, falls back to name hash.
    await sql`
      ALTER TABLE decks ADD COLUMN IF NOT EXISTS color VARCHAR(20);
    `;
    console.log("Ensured columns: decks.color");

    await sql`
      ALTER TABLE decks ADD COLUMN IF NOT EXISTS pdf_source_names JSONB;
    `;
    console.log("Ensured columns: decks.pdf_source_names");

    // Flashcards table
    await sql`
      CREATE TABLE IF NOT EXISTS flashcards (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        deck_id UUID NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
        question TEXT NOT NULL,
        answer TEXT NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `;
    console.log("Created table: flashcards");

    // Study sessions: resumable per-user progress. Never auto-deleted —
    // only an explicit DELETE /decks/:id/session removes the row.
    await sql`
      CREATE TABLE IF NOT EXISTS study_sessions (
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        deck_id UUID NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
        current_index INT NOT NULL DEFAULT 0,
        results JSONB NOT NULL DEFAULT '{}'::jsonb,
        flashcards_hash TEXT,
        finished BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, deck_id)
      );
    `;
    console.log("Created table: study_sessions");

    // Exams: one owned image exam per row. mode is immutable after creation.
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
    console.log("Created table: exams");

    // Exam items: one row per selected image. written items keep prompt/options/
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
    console.log("Created table: exam_items");

    // Exam attempts: owner-scoped attempts with answers and grading.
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
    console.log("Created table: exam_attempts");

    await sql`
      CREATE INDEX IF NOT EXISTS idx_exams_user_created ON exams (user_id, created_at);
    `;
    // exam_items(exam_id, ordinal) is covered by the UNIQUE (exam_id, ordinal) constraint.
    await sql`
      CREATE INDEX IF NOT EXISTS idx_exam_attempts_exam_user_started
        ON exam_attempts (exam_id, user_id, started_at);
    `;
    console.log("Created exam indexes: idx_exams_user_created, unique(exam_items.exam_id, ordinal), idx_exam_attempts_exam_user_started");

    console.log("Database schema initialized successfully.");
  } catch (error) {
    console.error("Error initializing database schema:", error);
    process.exit(1);
  }
}

initDb();
