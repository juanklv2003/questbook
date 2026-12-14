import { z } from 'zod';
import { env } from '../../../config/env';

export type ExamAttemptStatus = 'in_progress' | 'submitted';

export const examAttemptStatusSchema = z.enum(['in_progress', 'submitted']);

/** Stored answer for a `test` item: the selected option index. */
export const testAnswerSchema = z.strictObject({
  mode: z.literal('test'),
  selectedIndex: z.number().int().min(0),
});

/** Stored answer for a `written` item: bounded text plus its AI grade (0-100). */
export const writtenAnswerSchema = z.strictObject({
  mode: z.literal('written'),
  text: z.string().min(1).max(env.EXAM_ANSWER_MAX_CHARS),
  score: z.number().min(0).max(100),
  feedback: z.string(),
  /** What the learner missed or confused, in the grader's words. */
  nuance: z.string(),
  /** Concrete improvement points. */
  improvements: z.array(z.string()),
});

/** Stored answer for a `name` item: the typed name plus its deterministic grade. */
export const nameAnswerSchema = z.strictObject({
  mode: z.literal('name'),
  text: z.string().min(1).max(env.EXAM_ANSWER_MAX_CHARS),
  score: z.number().min(0).max(100),
  feedback: z.string(),
});

/**
 * Discriminated by `mode`: written and name answers carry a 0-100 score, test
 * answers carry the selected index. There is deliberately no pass/fail field;
 * an unanswered item is scored 0 by the session layer, not modeled here.
 */
export const examAnswerSchema = z.discriminatedUnion('mode', [
  testAnswerSchema,
  writtenAnswerSchema,
  nameAnswerSchema,
]);

export type TestAnswer = z.infer<typeof testAnswerSchema>;
export type WrittenAnswer = z.infer<typeof writtenAnswerSchema>;
export type NameAnswer = z.infer<typeof nameAnswerSchema>;
export type ExamAnswer = z.infer<typeof examAnswerSchema>;

/** A persisted, owner-scoped attempt with stored answers and the computed score. */
export interface ExamAttempt {
  id: string;
  examId: string;
  userId: string;
  status: ExamAttemptStatus;
  /** Map of itemId -> stored answer. Empty until the learner answers. */
  answers: Record<string, ExamAnswer>;
  /** Exam-level score on submit; NULL while in progress. */
  score: number | null;
  /** Maximum possible score for this attempt's mode; NULL while in progress. */
  maxScore: number | null;
  startedAt: Date;
  finishedAt: Date | null;
}
