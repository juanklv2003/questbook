/** One graded item as persisted inside `exam_attempts.per_item_graded`. */
export interface GradedItemRecord {
  ordinal: number;
  score: number;
  feedback: string;
  nuance: string | null;
  improvements: string[];
}

export interface ExamAttemptRecord {
  id: string;
  examId: string;
  userId: string;
  status: string;
  answers: any[];
  score: number | null;
  maxScore: number | null;
  startedAt: string;
  finishedAt: string | null;
  perItemGraded: any[];
}

export interface ExamAttemptSummary {
  id: string;
  examId: string;
  userId: string;
  status: string;
  score: number | null;
  maxScore: number | null;
  startedAt: string;
  finishedAt: string | null;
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
    perItemGraded?: GradedItemRecord[];
  }): Promise<{ id: string; perItemGraded: any[] }>;

  /**
   * Submits an existing in-progress attempt in place, so an attempt is never
   * duplicated on submit. Returns null when the attempt is not owned by the
   * user or was already submitted.
   */
  submitAttempt(input: {
    attemptId: string;
    userId: string;
    answers: any[];
    perItemGraded: GradedItemRecord[];
    score: number;
    maxScore: number;
    finishedAt: string;
  }): Promise<ExamAttemptRecord | null>;

  /** Owner-scoped attempt read. */
  findAttemptById(attemptId: string, userId: string): Promise<ExamAttemptRecord | null>;

  /** List attempts for a user, optionally filtered by exam. */
  findAttemptsByUser(userId: string, examId?: string): Promise<ExamAttemptSummary[]>;

  /** Deletes the prior attempt and any later attempts for the same user and exam (used for retake cleanup). */
  deleteAttemptsAfter(attemptId: string, userId: string): Promise<void>;
}
