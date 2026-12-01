/**
 * Normalized image bytes shared by the extraction, storage, generation and
 * grading ports. Adapters normalize to JPEG before handing images off.
 */
export interface ExamImage {
  /** Normalized JPEG (or source) bytes. */
  data: Buffer;
  /** MIME type, e.g. `image/jpeg`. */
  mimeType: string;
}
