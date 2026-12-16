import { Pool } from '@neondatabase/serverless';
import { Exam } from '../domain/Exam';
import { ExamItem } from '../domain/ExamItem';
import { CreateExamInput, IExamRepository } from '../domain/IExamRepository';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function query(sql: string, params?: unknown[]): Promise<any> {
  return pool.query(sql, params);
}

/**
 * Runs `fn` inside a single connection transaction.
 *
 * `pool.query` may hand every statement a different connection, so BEGIN/COMMIT
 * issued through the pool would not be atomic. A dedicated client keeps the
 * exam + its items in one real transaction.
 */
async function withTransaction<T>(fn: (run: (sql: string, params?: unknown[]) => Promise<any>) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn((sql, params) => client.query(sql, params));
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // The original error is the one that matters.
    }
    throw error;
  } finally {
    client.release();
  }
}

/** JSONB comes back as a string from some drivers and as a parsed value from others. */
function parseOptions(value: unknown): string[] | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return Array.isArray(value) ? (value as string[]) : null;
}

function toExam(row: any): Exam {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    mode: row.mode,
    color: row.color ?? 'primary',
    itemCount: Number(row.item_count),
    skippedCount: Number(row.skipped_count),
    createdAt: row.created_at,
  };
}

function toItem(row: any): ExamItem {
  return {
    id: row.id,
    examId: row.exam_id,
    ordinal: Number(row.ordinal),
    imagePublicId: row.image_public_id,
    imageFormat: row.image_format,
    prompt: row.prompt ?? null,
    options: parseOptions(row.options),
    correctIndex: row.correct_index === null || row.correct_index === undefined ? null : Number(row.correct_index),
    reference: row.reference ?? null,
    mode: row.exam_mode ?? row.mode ?? 'written',
  };
}

/** Columns written per exam_items row, used to build the multi-row placeholders. */
const ITEM_COLUMNS = 8;

/** Item columns plus the owning exam's immutable mode. */
const ITEM_SELECT = `
  SELECT i.id, i.exam_id, i.ordinal, i.image_public_id, i.image_format,
         i.prompt, i.options, i.correct_index, i.reference, e.mode AS exam_mode
    FROM exam_items i
    JOIN exams e ON e.id = i.exam_id
`;

export function setExamPool(p: any) {
  // allow test harness to replace the pool
}

export class PostgresExamRepository implements IExamRepository {
  async create(input: CreateExamInput): Promise<Exam> {
    return withTransaction(async (run) => {
      const examResult = await run(`
        INSERT INTO exams (user_id, name, mode, color, item_count, skipped_count)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING id, user_id, name, mode, color, item_count, skipped_count, created_at
      `, [input.userId, input.name, input.mode, input.color ?? 'primary', input.items.length, input.skippedCount]);

      const examRow = examResult.rows[0];
      if (!examRow) throw new Error('exam insert returned no row');

      if (input.items.length > 0) {
        // One round-trip for the whole item set. `ordinal` keeps the exact
        // photo order (and exam_items has UNIQUE (exam_id, ordinal)), so the
        // row order semantics are identical to the previous per-item loop.
        // EXAM_MAX_ITEMS caps items at 500 → 4_000 bind params, far below the
        // Postgres limit, so no chunking is needed.
        const values: unknown[] = [];
        const tuples = input.items.map((item, ordinal) => {
          const base = ordinal * ITEM_COLUMNS;
          values.push(
            examRow.id,
            ordinal,
            item.imagePublicId,
            item.imageFormat,
            item.prompt,
            item.options === null ? null : JSON.stringify(item.options),
            item.correctIndex,
            item.reference
          );
          return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}::jsonb, $${base + 7}, $${base + 8})`;
        });

        await run(`
          INSERT INTO exam_items (exam_id, ordinal, image_public_id, image_format, prompt, options, correct_index, reference)
          VALUES ${tuples.join(', ')}
        `, values);
      }

      return toExam(examRow);
    });
  }

  async findById(id: string): Promise<Exam | null> {
    const result = await query(`
      SELECT id, user_id, name, mode, color, item_count, skipped_count, created_at FROM exams WHERE id = $1
    `, [id]);
    if (result.rows.length === 0) return null;
    return toExam(result.rows[0]);
  }

  async findByIdForUser(id: string, userId: string): Promise<Exam | null> {
    const result = await query(`
      SELECT id, user_id, name, mode, color, item_count, skipped_count, created_at
        FROM exams WHERE id = $1 AND user_id = $2
    `, [id, userId]);
    if (result.rows.length === 0) return null;
    return toExam(result.rows[0]);
  }

  async findItems(examId: string): Promise<ExamItem[]> {
    const result = await query(`${ITEM_SELECT} WHERE i.exam_id = $1 ORDER BY i.ordinal`, [examId]);
    return result.rows.map(toItem);
  }

  async findItemById(itemId: string): Promise<ExamItem | null> {
    const result = await query(`${ITEM_SELECT} WHERE i.id = $1`, [itemId]);
    if (result.rows.length === 0) return null;
    return toItem(result.rows[0]);
  }

  async findAllByUser(userId: string): Promise<Exam[]> {
    const result = await query(`
      SELECT id, user_id, name, mode, color, item_count, skipped_count, created_at
        FROM exams WHERE user_id = $1 ORDER BY created_at DESC
    `, [userId]);
    return result.rows.map(toExam);
  }

  async deleteForUser(examId: string, userId: string): Promise<string[] | null> {
    const owned = await query(`SELECT id FROM exams WHERE id = $1 AND user_id = $2`, [examId, userId]);
    if (owned.rows.length === 0) return null;

    const items = await query(`SELECT image_public_id FROM exam_items WHERE exam_id = $1`, [examId]);
    const publicIds: string[] = items.rows.map((row: any) => row.image_public_id);

    // exam_items and exam_attempts reference exams with ON DELETE CASCADE.
    await query(`DELETE FROM exams WHERE id = $1 AND user_id = $2`, [examId, userId]);
    return publicIds;
  }
}
