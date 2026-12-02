import { examImageMaxBytes, formatExamImageMaxSize } from '../../../config/uploadLimits';
import { AppError } from '../../../core/errors/AppError';

/** Source formats accepted for exam images. Everything is normalized to JPEG afterwards. */
export type ExamImageFormat = 'jpg' | 'png' | 'webp';

export interface ValidatedExamImage {
  /** Detected source format (from the bytes, never from the filename). */
  format: ExamImageFormat;
  /** MIME type of the detected source format. */
  mimeType: string;
}

const MIME_BY_FORMAT: Record<ExamImageFormat, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP_RIFF = Buffer.from('RIFF', 'latin1');
const WEBP_TAG = Buffer.from('WEBP', 'latin1');

/**
 * Detects a supported image format from its magic bytes.
 * Returns `null` when the bytes are not a JPEG, PNG or WEBP payload, so a
 * renamed file cannot slip through on its extension alone.
 */
export function detectExamImageFormat(buffer: Buffer): ExamImageFormat | null {
  if (buffer.length >= JPEG_SIGNATURE.length && buffer.subarray(0, 3).equals(JPEG_SIGNATURE)) {
    return 'jpg';
  }

  if (buffer.length >= PNG_SIGNATURE.length && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return 'png';
  }

  // WEBP is a RIFF container: "RIFF" <4-byte size> "WEBP".
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).equals(WEBP_RIFF) &&
    buffer.subarray(8, 12).equals(WEBP_TAG)
  ) {
    return 'webp';
  }

  return null;
}

/**
 * Validates one uploaded exam image against the accepted formats and the
 * configured size cap. Throws `AppError` (400 empty/unsupported, 413 too large)
 * so the routes can surface a stable contract without extra branching.
 */
export function validateExamImage(buffer: Buffer): ValidatedExamImage {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new AppError(400, 'El archivo de imagen está vacío.');
  }

  const maxBytes = examImageMaxBytes();
  if (buffer.length > maxBytes) {
    throw new AppError(413, `La imagen supera el máximo de ${formatExamImageMaxSize()}.`);
  }

  const format = detectExamImageFormat(buffer);
  if (!format) {
    throw new AppError(400, 'Formato de imagen no soportado. Subí un archivo JPG, PNG o WEBP.');
  }

  return { format, mimeType: MIME_BY_FORMAT[format] };
}
