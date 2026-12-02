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
  /** Owner-scoped attempt read. */
  findAttemptById(attemptId: string, userId: string): Promise<{ id: string; examId: string; userId: string; status: string; answers: any[]; startedAt: string; perItemGraded: any[] } | null>;
  /** List attempts for a user, optionally filtered by exam. */
  findAttemptsByUser(userId: string, examId?: string): Promise<Array<{ id: string; examId: string; userId: string; status: string; startedAt: string }>>;
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function query(sql: string, params?: unknown[]): Promise<any> {
  // Avoid TypeScript strict pool client typing issues by casting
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
      SELECT id, exam_id, ordinal, image_public_id, image_format, prompt, options, correct_index, reference, mode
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
      mode: row.mode || 'written',
    }));
  }

  async findItemById(itemId: string): Promise<ExamItem | null> {
    const result = await query(`
      SELECT id, exam_id, ordinal, image_public_id, image_format, prompt, options, correct_index, reference, mode
      FROM exam_items WHERE id = $1
    `, [itemId]);
    if (result.rows.length === 0) return null;
    const r = result.rows[0];
    return {
      id: r.id,
      examId: r.exam_id,
      ordinal: r.ordinal,
      imagePublicId: r.image_public_id,
      imageFormat: r.image_format,
      prompt: r.prompt,
      options: r.options,
      correctIndex: r.correct_index,
      reference: r.reference,
      mode: r.mode || 'written',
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

  // ---- Attempt helpers ----

  async createAttempt(input: {
    userId: string;
    examId: string;
    status: 'in_progress' | 'submitted';
    answers: any[];
    startedAt: string;
  }): Promise<{ id: string }> {
    const result = await query(`
      INSERT INTO exam_attempts (user_id, exam_id, status, answers, started_at)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING id
    `, [input.userId, input.examId, input.status, JSON.stringify(input.answers), input.startedAt]);
    return { id: result.rows[0].id };
  }

  async saveAttempt(input: {
    examId: string;
    userId: string;
    status: 'submitted';
    answers: any[];
    startedAt: string;
    perItemGraded?: Array<{ ordinal: number; score: number; feedback: string; nuance: string | null; improvements: string[] }>;
  }): Promise<{ id: string; perItemGraded: any[] }> {
    const result = await query(`
      INSERT INTO exam_attempts (user_id, exam_id, status, answers, started_at, per_item_graded)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING id, per_item_graded
    `, [input.userId, input.examId, input.status, JSON.stringify(input.answers), input.startedAt, JSON.stringify(input.perItemGraded)]);
    return { id: result.rows[0].id, perItemGraded: result.rows[0].per_item_graded };
  }

  async findAttemptById(attemptId: string, userId: string): Promise<{ id: string; examId: string; userId: string; status: string; answers: any[]; startedAt: string; perItemGraded: any[] } | null> {
    const result = await query(`
      SELECT id, exam_id, user_id, status, answers, started_at, per_item_graded FROM exam_attempts WHERE id = $1 AND user_id = $2
    `, [attemptId, userId]);
    if (result.rows.length === 0) return null;
    return {
      id: result.rows[0].id,
      examId: result.rows[0].exam_id,
      userId: result.rows[0].user_id,
      status: result.rows[0].status,
      answers: result.rows[0].answers ? JSON.parse(result.rows[0].answers) : [],
      startedAt: result.rows[0].started_at,
      perItemGraded: result.rows[0].per_item_graded ? JSON.parse(result.rows[0].per_item_graded) : [],
    };
  }

  async findAttemptsByUser(userId: string, examId?: string): Promise<Array<{ id: string; examId: string; userId: string; status: string; startedAt: string }>> {
    if (examId) {
      const result = await query(`
        SELECT id, exam_id, user_id, status, started_at FROM exam_attempts WHERE user_id = $1 AND exam_id = $2 ORDER BY started_at DESC
      `, [userId, examId]);
      return result.rows.map((row: any) => ({
        id: row.id,
        examId: row.exam_id,
        userId: row.user_id,
        status: row.status,
        startedAt: row.started_at,
      }));
    } else {
      const result = await query(`
        SELECT id, exam_id, user_id, status, started_at FROM exam_attempts WHERE user_id = $1 ORDER BY started_at DESC
      `, [userId]);
      return result.rows.map((row: any) => ({
        id: row.id,
        examId: row.exam_id,
        userId: row.user_id,
        status: row.status,
        startedAt: row.started_at,
      }));
    }
  }

  async deleteAttemptsAfter(attemptId: string, userId: string): Promise<void> {
    const prior = await this.findAttemptById(attemptId, userId);
    if (!prior) return;

    // Delete the prior attempt itself
    await query(`DELETE FROM exam_attempts WHERE id = $1`, [attemptId]);
    // Delete any later attempts for the same user and exam (started after the prior one)
    if (prior.exam_id) {
      await query(
        `DELETE FROM exam_attempts WHERE exam_id = $1 AND user_id = $2 AND started_at > $3`,
        [prior.exam_id, userId, prior.started_at]
      );
    }
  }
}
