import { Pool } from '@neondatabase/serverless';
import {
  ExamAttemptRecord,
  ExamAttemptSummary,
  GradedItemRecord,
  IExamAttemptRepository,
} from '../domain/IExamAttemptRepository';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function query(sql: string, params?: unknown[]): Promise<any> {
  return pool.query(sql, params);
}

/** JSONB columns come back as strings from some drivers and as objects from others. */
function parseJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

function toRecord(row: any): ExamAttemptRecord {
  return {
    id: row.id,
    examId: row.exam_id,
    userId: row.user_id,
    status: row.status,
    answers: parseJson<any[]>(row.answers, []),
    score: row.score === null || row.score === undefined ? null : Number(row.score),
    maxScore: row.max_score === null || row.max_score === undefined ? null : Number(row.max_score),
    startedAt: row.started_at,
    finishedAt: row.finished_at ?? null,
    perItemGraded: parseJson<any[]>(row.per_item_graded, []),
  };
}

function toSummary(row: any): ExamAttemptSummary {
  return {
    id: row.id,
    examId: row.exam_id,
    userId: row.user_id,
    status: row.status,
    score: row.score === null || row.score === undefined ? null : Number(row.score),
    maxScore: row.max_score === null || row.max_score === undefined ? null : Number(row.max_score),
    startedAt: row.started_at,
    finishedAt: row.finished_at ?? null,
  };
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
      RETURNING id, exam_id, user_id, status, answers, score, max_score, started_at, finished_at, per_item_graded
    `, [input.userId, input.examId, input.status, JSON.stringify(input.answers), input.startedAt]);
    return toRecord(result.rows[0]);
  }

  async saveAttempt(input: {
    examId: string;
    userId: string;
    status: 'submitted';
    answers: any[];
    startedAt: string;
    perItemGraded?: GradedItemRecord[];
  }): Promise<{ id: string; perItemGraded: any[] }> {
    const result = await query(`
      INSERT INTO exam_attempts (user_id, exam_id, status, answers, started_at, per_item_graded)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING id, per_item_graded
    `, [input.userId, input.examId, input.status, JSON.stringify(input.answers), input.startedAt, JSON.stringify(input.perItemGraded ?? [])]);
    return { id: result.rows[0].id, perItemGraded: parseJson<any[]>(result.rows[0].per_item_graded, []) };
  }

  async submitAttempt(input: {
    attemptId: string;
    userId: string;
    answers: any[];
    perItemGraded: GradedItemRecord[];
    score: number;
    maxScore: number;
    finishedAt: string;
  }): Promise<ExamAttemptRecord | null> {
    const result = await query(`
      UPDATE exam_attempts
         SET status = 'submitted',
             answers = $3,
             per_item_graded = $4,
             score = $5,
             max_score = $6,
             finished_at = $7
       WHERE id = $1 AND user_id = $2 AND status = 'in_progress'
       RETURNING id, exam_id, user_id, status, answers, score, max_score, started_at, finished_at, per_item_graded
    `, [
      input.attemptId,
      input.userId,
      JSON.stringify(input.answers),
      JSON.stringify(input.perItemGraded),
      input.score,
      input.maxScore,
      input.finishedAt,
    ]);
    if (result.rows.length === 0) return null;
    return toRecord(result.rows[0]);
  }

  async findAttemptById(attemptId: string, userId: string): Promise<ExamAttemptRecord | null> {
    const result = await query(`
      SELECT id, exam_id, user_id, status, answers, score, max_score, started_at, finished_at, per_item_graded
        FROM exam_attempts
       WHERE id = $1 AND user_id = $2
    `, [attemptId, userId]);
    if (result.rows.length === 0) return null;
    return toRecord(result.rows[0]);
  }

  async findAttemptsByUser(userId: string, examId?: string): Promise<ExamAttemptSummary[]> {
    const params: unknown[] = [userId];
    let where = 'user_id = $1';
    if (examId) {
      params.push(examId);
      where += ' AND exam_id = $2';
    }
    const result = await query(`
      SELECT id, exam_id, user_id, status, score, max_score, started_at, finished_at
        FROM exam_attempts
       WHERE ${where}
       ORDER BY started_at DESC
    `, params);
    return result.rows.map(toSummary);
  }

  async deleteAttemptsAfter(attemptId: string, userId: string): Promise<void> {
    const prior = await query(`
      SELECT exam_id, started_at FROM exam_attempts WHERE id = $1 AND user_id = $2
    `, [attemptId, userId]);
    if (prior.rows.length === 0) return;

    const examId = prior.rows[0].exam_id;
    const priorStartedAt = prior.rows[0].started_at;

    await query(`DELETE FROM exam_attempts WHERE id = $1`, [attemptId]);
    if (examId) {
      await query(
        `DELETE FROM exam_attempts WHERE exam_id = $1 AND user_id = $2 AND started_at > $3`,
        [examId, userId, priorStartedAt]
      );
    }
  }
}
