import { ExamMode } from './Exam';
import { ExamImage } from './ExamImage';
import { GeneratedExamItem } from './ExamItem';

export interface IExamGeneratorPort {
  /**
   * Generates one item per image for the given mode, keeping input order.
   * The adapter batches images (4 per vision call) internally, validates each
   * emitted item against the mode's discriminated shape, and drops the images
   * whose item cannot be salvaged; a batch-level AI failure throws instead.
   */
  generateItems(images: ExamImage[], mode: ExamMode): Promise<GeneratedExamItem[]>;
}
