import { z } from 'zod';
import { ExamMode } from './Exam';

/**
 * Persisted exam item: one image plus mode-specific data.
 *
 * Mirrors the `exam_items` row. Nullable fields are filled by mode:
 * `written` items keep `prompt`/`options`/`correctIndex` NULL and only store a
 * `reference`; `test` items store all of `prompt`, `options`, `correctIndex`
 * and a `reference`.
 */
export interface ExamItem {
  id: string;
  examId: string;
  /** 0-based position within the exam (display order). */
  ordinal: number;
  imagePublicId: string;
  imageFormat: string;
  /** `test` only; NULL for `written`. */
  prompt: string | null;
  /** `test` only; choice labels. NULL for `written`. */
  options: string[] | null;
  /** `test` only; index of the correct option. NULL for `written`. */
  correctIndex: number | null;
  /** Stored reference explanation for both modes (hidden until review). */
  reference: string | null;
  /** Mode of the item: 'written' or 'test'. */
  mode: ExamMode;
}

/** Generator output for a `written` item: image + reference only, no question/options/key. */
export const writtenExamItemContentSchema = z.strictObject({
  mode: z.literal('written'),
  reference: z.string().min(1, 'reference is required'),
});

/** Generator output for a `test` item: question, options and exactly one correct index. */
export const testExamItemContentSchema = z.strictObject({
  mode: z.literal('test'),
  prompt: z.string().min(1, 'prompt is required'),
  options: z.array(z.string().min(1)).min(2, 'a test item needs at least two options'),
  correctIndex: z.number().int().min(0),
  reference: z.string().min(1, 'reference is required'),
});

/**
 * Discriminated by `mode`: the written shape cannot carry `prompt`, `options`
 * or `correctIndex` (strict objects reject extra keys), and the test shape must
 * provide all three. `correctIndex` must point to an existing option.
 */
export const generatedExamItemSchema = z
  .discriminatedUnion('mode', [writtenExamItemContentSchema, testExamItemContentSchema])
  .superRefine((item, ctx) => {
    if (item.mode === 'test' && item.correctIndex >= item.options.length) {
      ctx.addIssue({
        code: 'custom',
        message: 'correctIndex must point to an existing option',
        path: ['correctIndex'],
      });
    }
  });

export type GeneratedExamItem = z.infer<typeof generatedExamItemSchema>;
