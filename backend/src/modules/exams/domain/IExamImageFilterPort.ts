import type { ExamImage } from './ExamImage';

/** Result of removing text-only images from a set of exam image candidates. */
export interface FilterExamImagesResult {
  /** Images classified as real photos/figures, in their original relative order. */
  photos: ExamImage[];
  /** Images rejected because their content is text, not a photo. */
  rejected: number;
}

/**
 * Gate before question generation: an exam accepts photos, diagrams and
 * figures only. Images whose content is text (scanned paragraphs, screenshots,
 * typeset formulas, text tables) must never become exam items.
 */
export interface IExamImageFilterPort {
  filterPhotos(images: ExamImage[], signal?: AbortSignal): Promise<FilterExamImagesResult>;
}
