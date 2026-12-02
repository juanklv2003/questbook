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
  skippedCount: number;
  items: CreateExamItemInput[];
}

export interface IExamRepository {
  /** Persists the exam and every item in a single transaction (all-or-nothing). */
  create(input: CreateExamInput): Promise<Exam>;
  /** Owner-scoped attempt read. */
  findAttemptById(attemptId: string, userId: string): Promise<{ id: string; examId: string; userId: string; status: string; answers: any[]; startedAt: string; perItemGraded: any[] } | null>;
  /** List attempts for a user, optionally filtered by exam. */
  findAttemptsByUser(userId: string, examId?: string): Promise<Array<{ id: string; examId: string; userId: string; status: string; startedAt: string }>>;
  /** Creates a new exam attempt (status = in_progress). */
  createAttempt(input: { userId: string; examId: string; status: 'in_progress' | 'submitted'; answers: any[]; startedAt: string }): Promise<{ id: string }>;
  /** Saves a submitted attempt with per-item graded results. */
  saveAttempt(input: { examId: string; userId: string; status: 'submitted'; answers: any[]; startedAt: string; perItemGraded?: Array<{ ordinal: number; score: number; feedback: string; nuance: string | null; improvements: string[] }> }): Promise<{ id: string; perItemGraded: any[] }>;
  /** Deletes any attempts with a later ordinal than the given attemptId (used for retake cleanup). */
  deleteAttemptsAfter(attemptId: string, userId: string): Promise<void>;
  findById(id: string): Promise<Exam | null>;
  /** Owner-scoped read; null when the exam is missing or owned by another user. */
  findByIdForUser(id: string, userId: string): Promise<Exam | null>;
  findItems(examId: string): Promise<ExamItem[]>;
  findItemById(itemId: string): Promise<ExamItem | null>;
  findAllByUser(userId: string): Promise<Exam[]>;
}
