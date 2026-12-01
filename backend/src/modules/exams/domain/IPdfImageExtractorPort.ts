import { ExamImage } from './ExamImage';

export interface ExtractPdfImagesResult {
  /** Eligible images in page order, capped by `EXAM_MAX_PDF_PAGES`. */
  images: ExamImage[];
  /** Inputs/pages that yielded no eligible image. */
  skipped: number;
}

export interface IPdfImageExtractorPort {
  /** Extracts embedded figures or renders scanned/text-less pages from a PDF buffer. */
  extractImages(pdf: Buffer): Promise<ExtractPdfImagesResult>;
}
