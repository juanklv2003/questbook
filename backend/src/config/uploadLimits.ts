import { env } from './env';

/** Human-readable max upload size for API error messages. */
export function formatMaxPdfUploadSize(): string {
  const mb = env.MAX_PDF_UPLOAD_MB;
  return `${mb} MB`;
}

/**
 * Tamaño máximo del PDF que además se archiva en Cloudinary.
 *
 * Por encima de esto sólo se usa el texto: subir un PDF enorme no aporta nada
 * (Cloudinary free ≈10 MB y el plan free de Render se queda sin RAM al sostener
 * el buffer + la subida) y era el origen de los 502 por OOM. Se usa también para
 * NO leer a memoria el primer PDF cuando no se va a archivar.
 */
export function cloudinaryAttachmentMaxBytes(): number {
  return Math.min(env.CLOUDINARY_MAX_PDF_BYTES, 7 * 1024 * 1024);
}

/** Max size (bytes) of one exam image, derived from `EXAM_IMAGE_MAX_MB` (default 8 MB). */
export function examImageMaxBytes(): number {
  return env.EXAM_IMAGE_MAX_MB * 1024 * 1024;
}

/** Human-readable max exam image size for API error messages. */
export function formatExamImageMaxSize(): string {
  return `${env.EXAM_IMAGE_MAX_MB} MB`;
}

/** Max PDF pages scanned for a single exam, derived from `EXAM_MAX_PDF_PAGES` (default 25). */
export function examMaxPdfPages(): number {
  return env.EXAM_MAX_PDF_PAGES;
}
