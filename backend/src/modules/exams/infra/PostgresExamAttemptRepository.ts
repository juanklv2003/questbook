import { Pool } from '@neondatabase/serverless';
import { ExamAttempt, ExamAttemptStatus } from '../domain/ExamAttempt';
import { IExamAttemptRepository, ExamAttemptRecord, ExamAttemptSummary } from '../domain/IExamAttemptRepository';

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

export function setExamAttemptPool(p: any) {
  // allow test harness to replace the pool
}

export class PostgresExamAttemptRepository implements IExamAttemptRepository {
  async createAttempt(input: {
    userId: string;
    examId: string;
    status: 'in_progress' | 'submitted';
    answers: any[];
    startedAt: string;
  }): Promise<ExamAttemptRecord> {
    const result = await query(`
      INSERT INTO exam_attempts (user_id, exam_id, status, answers, started_at)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING id, exam_id, user_id, status, answers, started_at, per_item_graded
    `, [input.userId, input.examId, input.status, JSON.stringify(input.answers), input.startedAt]);
    const row = result.rows[0];
    return {
      id: row.id,
      examId: row.exam_id,
      userId: row.user_id,
      status: row.status,
      answers: row.answers ? (typeof row.answers === 'string' ? JSON.parse(row.answers) : row.answers) : [],
      startedAt: row.started_at,
      perItemGraded: row.per_item_graded
        ? (typeof row.per_item_graded === 'string' ? JSON.parse(row.per_item_graded) : row.per_item_graded)
        : [],
    };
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

  async findAttemptById(attemptId: string, userId: string): Promise<ExamAttemptRecord | null> {
    const result = await query(`
      SELECT id, exam_id, user_id, status, answers, started_at, per_item_graded FROM exam_attempts WHERE id = $1 AND user_id = $2
    `, [attemptId, userId]);
    if (result.rows.length === 0) return null;
    const row = result.rows[0];
    return {
      id: row.id,
      examId: row.exam_id,
      userId: row.user_id,
      status: row.status,
      answers: row.answers ? (typeof row.answers === 'string' ? JSON.parse(row.answers) : row.answers) : [],
      startedAt: row.started_at,
      perItemGraded: row.per_item_graded
        ? (typeof row.per_item_graded === 'string' ? JSON.parse(row.per_item_graded) : row.per_item_graded)
        : [],
    };
  }

  async findAttemptsByUser(userId: string, examId?: string): Promise<ExamAttemptSummary[]> {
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
    // Find the prior attempt's exam_id and started_at
    const prior = await query(`
      SELECT exam_id, started_at FROM exam_attempts WHERE id = $1 AND user_id = $2
    `, [attemptId, userId]);
    if (prior.rows.length === 0) return;

    const examId = prior.rows[0].exam_id;
    const priorStartedAt = prior.rows[0].started_at;

    // Delete the prior attempt itself
    await query(`DELETE FROM exam_attempts WHERE id = $1`, [attemptId]);
    // Delete any later attempts for the same user and exam (started after the prior one)
    if (examId) {
      await query(
        `DELETE FROM exam_attempts WHERE exam_id = $1 AND user_id = $2 AND started_at > $3`,
        [examId, userId, priorStartedAt]
      );
    }
  }
}