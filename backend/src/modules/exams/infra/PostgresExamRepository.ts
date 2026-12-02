import { sql } from '@neondatabase/serverless';
import { env } from '../../../config/env';
import { Exam, ExamMode } from './Exam';
import { ExamItem } from './ExamItem';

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

function query(sqlText: string, params?: unknown[]): Promise<any> {
  return sql(sqlText, params);
}

function withTransaction<T>(fn: () => Promise<T>): Promise<T> {
  return query('BEGIN')
    .then(() => fn())
    .then((result) => query('COMMIT').then(() => result))
    .catch((err) => query('ROLLBACK').then(() => { throw err; }));
}

function mapExamRow(row: any): Exam {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    mode: row.mode,
    itemCount: row.item_count,
    skippedCount: row.skipped_count,
    createdAt: row.created_at,
  };
}

function mapExamItemRow(row: any): ExamItem {
  return {
    id: row.id,
    examId: row.exam_id,
    ordinal: row.ordinal,
    imagePublicId: row.image_public_id,
    imageFormat: row.image_format,
    prompt: row.prompt,
    options: row.options,
    correctIndex: row.correct_index,
    reference: row.reference,
  };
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
    return withTransaction(async () => {
      // 1. Insert the exam and get its auto-generated ID.
      const examResult = await query(
        `INSERT INTO exams (user_id, name, mode, item_count, skipped_count)
         VALUES (\$1, \$2, \$3, \$4, \$5)
         RETURNING id, user_id, name, mode, item_count, skipped_count, created_at`,
        [input.userId, input.name, input.mode, input.items.length, input.skippedCount]
      );
      const examRow = examResult.rows[0];
      if (!examRow) throw new Error('exam insert returned no row');

      // 2. Insert every item, preserving input order as ordinal.
      const itemInsertPromises = input.items.map((item, ordinal) =>
        query(
          `INSERT INTO exam_items (exam_id, ordinal, image_public_id, image_format, prompt, options, correct_index, reference)
           VALUES (\$1, \$2, \$3, \$4, \$5, \$6, \$7, \$8)`,
          [
            examRow.id,
            ordinal,
            item.imagePublicId,
            item.imageFormat,
            item.prompt,
            item.options,
            item.correctIndex,
            item.reference,
          ]
        )
      );
      await Promise.all(itemInsertPromises);

      return mapExamRow(examRow);
    });
  }

  async findById(id: string): Promise<Exam | null> {
    const result = await query(
      `SELECT id, user_id, name, mode, item_count, skipped_count, created_at FROM exams WHERE id = \$1`,
      [id]
    );
    if (result.rows.length === 0) return null;
    return mapExamRow(result.rows[0]);
  }

  async findByIdForUser(id: string, userId: string): Promise<Exam | null> {
    const result = await query(
      `SELECT id, user_id, name, mode, item_count, skipped_count, created_at FROM exams WHERE id = \$1 AND user_id = \$2`,
      [id, userId]
    );
    if (result.rows.length === 0) return null;
    return mapExamRow(result.rows[0]);
  }

  async findItems(examId: string): Promise<ExamItem[]> {
    const result = await query(
      `SELECT id, exam_id, ordinal, image_public_id, image_format, prompt, options, correct_index, reference FROM exam_items WHERE exam_id = \$1 ORDER BY ordinal`,
      [examId]
    );
    return result.rows.map(mapExamItemRow);
  }

  async findItemById(itemId: string): Promise<ExamItem | null> {
    const result = await query(
      `SELECT id, exam_id, ordinal, image_public_id, image_format, prompt, options, correct_index, reference FROM exam_items WHERE id = \$1`,
      [itemId]
    );
    if (result.rows.length === 0) return null;
    return mapExamItemRow(result.rows[0]);
  }

  async findAllByUser(userId: string): Promise<Exam[]> {
    const result = await query(
      `SELECT id, user_id, name, mode, item_count, skipped_count, created_at FROM exams WHERE user_id = \$1 ORDER BY created_at DESC`,
      [userId]
    );
    return result.rows.map(mapExamRow);
  }
}
