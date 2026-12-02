export const UPLOAD_CONFIG = {
  maxFileSize: 8 * 1024 * 1024, // 8MB
  acceptedTypes: ['image/jpeg', 'image/png', 'image/webp'],
  folder: 'questbook/exams',
  chunkSize: 5 * 1024 * 1024, // 5MB chunks for large files
};

/** Maximum number of images per exam (from env) */
export const MAX_EXAM_IMAGES = 20;

/** Maximum PDF pages to scan for images */
export const MAX_PDF_PAGES = 25;