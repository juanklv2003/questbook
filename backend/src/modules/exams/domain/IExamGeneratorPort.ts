import { ExamMode } from './Exam';
import { ExamImage } from './ExamImage';
import { GeneratedExamItem } from './ExamItem';

export interface IExamGeneratorPort {
  /**
   * Generates exactly one item per image for the given mode, preserving input
   * order. The adapter batches images internally (four per vision call) and
   * validates every emitted item against the mode's discriminated shape; an
   * item that cannot be produced or validated fails the whole generation, so
   * the result is all-or-nothing.
   */
  generateItems(images: ExamImage[], mode: ExamMode): Promise<GeneratedExamItem[]>;
}
