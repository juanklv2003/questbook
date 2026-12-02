import { Pool } from '@neondatabase/serverless';
import { Exam, ExamMode } from '../domain/Exam';
import { ExamItem } from '../domain/ExamItem';

export interface IExamRepository {
  /** Persists the exam and every item in a single transaction (all-or-nothing). */
  create(input: {
    userId: string;
    name: string;
    mode: ExamMode;
    skippedCount: number;
    items: Array<{
      imagePublicId: string;
      imageFormat: string;
      prompt: string | null;
      options: string[] | null;
      correctIndex: number | null;
      reference: string | null;
    }>;
  }): Promise<Exam>;

  findById(id: string): Promise<Exam | null>;
  findByIdForUser(id: string, userId: string): Promise<Exam | null>;
  findItems(examId: string): Promise<ExamItem[]>;
  findItemById(itemId: string): Promise<ExamItem | null>;
  findAllByUser(userId: string): Promise<Exam[]>;
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function query(sql: string, params?: unknown[]): Promise<any> {
  return pool.query(sql, params);
}

async function withTransaction(fn: (sql: (sql: string, params?: unknown[]) => Promise<any>) => Promise<any>): Promise<any> {
  await query('BEGIN');
  try {
    const result = await fn(query);
    await query('COMMIT');
    return result;
  } catch (error) {
    await query('ROLLBACK');
    throw error;
  }
}

export function setExamPool(p: any) {
  // allow test harness to replace the pool
}

export class PostgresExamRepository implements IExamRepository {
  async create(input: {
    userId: string;
    name: string;
    mode: ExamMode;
    skippedCount: number;
    items: Array<{
      imagePublicId: string;
      imageFormat: string;
      prompt: string | null;
      options: string[] | null;
      correctIndex: number | null;
      reference: string | null;
    }>;
  }): Promise<Exam> {
    return await withTransaction(async (query) => {
      // 1. Insert the exam and get its auto-generated ID.
      const examResult = await query(`
        INSERT INTO exams (user_id, name, mode, item_count, skipped_count)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id, user_id, name, mode, item_count, skipped_count, created_at
      `, [input.userId, input.name, input.mode, input.items.length, input.skippedCount]);
      const examRow = examResult.rows[0];
      if (!examRow) throw new Error('exam insert returned no row');

      // 2. Insert every item, preserving input order as ordinal.
      const itemInsertPromises = input.items.map((item, ordinal) =>
        query(`
          INSERT INTO exam_items (exam_id, ordinal, image_public_id, image_format, prompt, options, correct_index, reference)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        `, [
          examRow.id,
          ordinal,
          item.imagePublicId,
          item.imageFormat,
          item.prompt,
          item.options,
          item.correctIndex,
          item.reference,
        ])
      );
      await Promise.all(itemInsertPromises);

      return {
        id: examRow.id,
        userId: examRow.user_id,
        name: examRow.name,
        mode: examRow.mode,
        itemCount: examRow.item_count,
        skippedCount: examRow.skipped_count,
        createdAt: examRow.created_at,
      };
    });
  }

  async findById(id: string): Promise<Exam | null> {
    const result = await query(`
      SELECT id, user_id, name, mode, item_count, skipped_count, created_at FROM exams WHERE id = $1
    `, [id]);
    if (result.rows.length === 0) return null;
    return {
      id: result.rows[0].id,
      userId: result.rows[0].user_id,
      name: result.rows[0].name,
      mode: result.rows[0].mode,
      itemCount: result.rows[0].item_count,
      skippedCount: result.rows[0].skipped_count,
      createdAt: result.rows[0].created_at,
    };
  }

  async findByIdForUser(id: string, userId: string): Promise<Exam | null> {
    const result = await query(`
      SELECT id, user_id, name, mode, item_count, skipped_count, created_at FROM exams WHERE id = $1 AND user_id = $2
    `, [id, userId]);
    if (result.rows.length === 0) return null;
    return {
      id: result.rows[0].id,
      userId: result.rows[0].user_id,
      name: result.rows[0].name,
      mode: result.rows[0].mode,
      itemCount: result.rows[0].item_count,
      skippedCount: result.rows[0].skipped_count,
      createdAt: result.rows[0].created_at,
    };
  }

  async findItems(examId: string): Promise<ExamItem[]> {
    const result = await query(`
      SELECT id, exam_id, ordinal, image_public_id, image_format, prompt, options, correct_index, reference
      FROM exam_items WHERE exam_id = $1 ORDER BY ordinal
    `, [examId]);
    return result.rows.map((row: any) => ({
      id: row.id,
      examId: row.exam_id,
      ordinal: row.ordinal,
      imagePublicId: row.image_public_id,
      imageFormat: row.image_format,
      prompt: row.prompt,
      options: row.options,
      correctIndex: row.correct_index,
      reference: row.reference,
    }));
  }

  async findItemById(itemId: string): Promise<ExamItem | null> {
    const result = await query(`
      SELECT id, exam_id, ordinal, image_public_id, image_format, prompt, options, correct_index, reference
      FROM exam_items WHERE id = $1
    `, [itemId]);
    if (result.rows.length === 0) return null;
    return {
      id: result.rows[0].id,
      examId: result.rows[0].exam_id,
      ordinal: result.rows[0].ordinal,
      imagePublicId: result.rows[0].image_public_id,
      imageFormat: result.rows[0].image_format,
      prompt: result.rows[0].prompt,
      options: result.rows[0].options,
      correctIndex: result.rows[0].correct_index,
      reference: result.rows[0].reference,
    };
  }

  async findAllByUser(userId: string): Promise<Exam[]> {
    const result = await query(`
      SELECT id, user_id, name, mode, item_count, skipped_count, created_at FROM exams WHERE user_id = $1 ORDER BY created_at DESC
    `, [userId]);
    return result.rows.map((row: any) => ({
      id: row.id,
      userId: row.user_id,
      name: row.name,
      mode: row.mode,
      itemCount: row.item_count,
      skippedCount: row.skipped_count,
      createdAt: row.created_at,
    }));
  }
}
