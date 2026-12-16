import { Exam, ExamMode } from './Exam';
import { ExamItem } from './ExamItem';

/** Item content to persist; the repository assigns `ordinal` from array order. */
export interface CreateExamItemInput {
  imagePublicId: string;
  imageFormat: string;
  prompt: string | null;
  options: string[] | null;
  correctIndex: number | null;
  reference: string | null;
}

export interface CreateExamInput {
  userId: string;
  name: string;
  mode: ExamMode;
  color?: string;
  skippedCount: number;
  items: CreateExamItemInput[];
}

export interface IExamRepository {
  /** Persists the exam and every item in a single transaction (all-or-nothing). */
  create(input: CreateExamInput): Promise<Exam>;
  findById(id: string): Promise<Exam | null>;
  /** Owner-scoped read; null when the exam is missing or owned by another user. */
  findByIdForUser(id: string, userId: string): Promise<Exam | null>;
  /** Items of an exam, ordered by ordinal, with the exam mode applied. */
  findItems(examId: string): Promise<ExamItem[]>;
  findItemById(itemId: string): Promise<ExamItem | null>;
  findAllByUser(userId: string): Promise<Exam[]>;
  /**
   * Deletes an owner's exam (items and attempts cascade) and returns the stored
   * image public ids so the caller can release the private assets.
   * Returns null when the exam does not exist or is owned by another user.
   */
  deleteForUser(examId: string, userId: string): Promise<string[] | null>;
}
