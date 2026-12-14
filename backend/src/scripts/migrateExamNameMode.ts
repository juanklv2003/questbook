import { neon } from '@neondatabase/serverless';
import * as dotenv from 'dotenv';

dotenv.config();

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is not defined in the environment or .env file');
}

const sql = neon(connectionString);

/**
 * The original CHECK is inline in `migrateExams.ts`, so Postgres named it
 * `exams_mode_check`. Replace it with the same constraint plus the new mode.
 * Idempotent: re-running drops and recreates the same definition.
 */
async function run() {
  const isRollback = process.argv.includes('--down');
  try {
    await sql`ALTER TABLE exams DROP CONSTRAINT IF EXISTS exams_mode_check`;
    const modes = isRollback ? "'written', 'test'" : "'written', 'test', 'name'";
    await sql.unsafe(
      `ALTER TABLE exams ADD CONSTRAINT exams_mode_check CHECK (mode IN (${modes}))`
    );
    console.log(`exams.mode now accepts: ${modes}`);
  } catch (error) {
    console.error('Error during exams.mode migration:', error);
    process.exit(1);
  }
}

run();
