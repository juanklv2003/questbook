import { ExamAttempt, ExamAttemptStatus } from './ExamAttempt';

export interface ExamAttemptRecord {
  id: string;
  examId: string;
  userId: string;
  status: string;
  answers: any[];
  startedAt: string;
  perItemGraded: any[];
}

export interface ExamAttemptSummary {
  id: string;
  examId: string;
  userId: string;
  status: string;
  startedAt: string;
}

export interface IExamAttemptRepository {
  /** Creates a new exam attempt (status = in_progress). */
  createAttempt(input: {
    userId: string;
    examId: string;
    status: 'in_progress' | 'submitted';
    answers: any[];
    startedAt: string;
  }): Promise<ExamAttemptRecord>;

  /** Saves a submitted attempt with per-item graded results. */
  saveAttempt(input: {
    examId: string;
    userId: string;
    status: 'submitted';
    answers: any[];
    startedAt: string;
    perItemGraded?: Array<{ ordinal: number; score: number; feedback: string; nuance: string | null; improvements: string[] }>;
  }): Promise<{ id: string; perItemGraded: any[] }>;

  /** Owner-scoped attempt read. */
  findAttemptById(attemptId: string, userId: string): Promise<ExamAttemptRecord | null>;

  /** List attempts for a user, optionally filtered by exam. */
  findAttemptsByUser(userId: string, examId?: string): Promise<ExamAttemptSummary[]>;

  /** Deletes the prior attempt and any later attempts for the same user and exam (used for retake cleanup). */
  deleteAttemptsAfter(attemptId: string, userId: string): Promise<void>;
}
