import { ExamAnswer, ExamAttempt } from './ExamAttempt';

export interface IExamAttemptRepository {
  /** Starts a new in-progress attempt for an owned exam. */
  create(examId: string, userId: string): Promise<ExamAttempt>;
  findById(id: string): Promise<ExamAttempt | null>;
  /** Owner-scoped read; null when the attempt is missing or owned by another user. */
  findByIdForUser(id: string, userId: string): Promise<ExamAttempt | null>;
  /** Attempt history for one exam, newest first, owner-scoped. */
  findByExamAndUser(examId: string, userId: string): Promise<ExamAttempt[]>;
  /** Persists the full answers map (per-item upsert) and returns the updated attempt. */
  saveAnswers(attemptId: string, answers: Record<string, ExamAnswer>): Promise<ExamAttempt>;
  /** Marks the attempt submitted with its computed score and max score. */
  submit(attemptId: string, score: number, maxScore: number): Promise<ExamAttempt>;
}
