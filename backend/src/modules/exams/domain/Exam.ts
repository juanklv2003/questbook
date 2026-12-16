import { z } from 'zod';

/** Interaction mode chosen once at creation and never changed afterwards. */
export type ExamMode = 'written' | 'test' | 'name';

export const EXAM_MODES = ['written', 'test', 'name'] as const;

export const examModeSchema = z.enum(EXAM_MODES);

/**
 * A persisted image exam owned by a single learner.
 *
 * `itemCount` is the number of items actually generated and stored;
 * `skippedCount` records how many inputs yielded no eligible image.
 */
export interface Exam {
  id: string;
  userId: string;
  name: string;
  mode: ExamMode;
  /** Same palette as decks: `#rrggbb` or a legacy name. */
  color: string;
  itemCount: number;
  skippedCount: number;
  createdAt: Date;
}
