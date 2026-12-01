import { ExamMode } from './Exam';
import { ExamImage } from './ExamImage';
import { GeneratedExamItem } from './ExamItem';

export interface IExamGeneratorPort {
  /**
   * Generates exactly one item per image for the given mode, in input order.
   * The adapter batches images (4 per vision call) internally; each emitted
   * item is validated against the mode's discriminated shape.
   */
  generateItems(images: ExamImage[], mode: ExamMode): Promise<GeneratedExamItem[]>;
}
