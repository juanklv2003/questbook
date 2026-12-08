import { PDFParse } from 'pdf-parse';
import { AppError } from '../../../core/errors/AppError';
import type { ExamImage } from '../domain/ExamImage';
import type { ExtractPdfImagesResult } from '../domain/IPdfImageExtractorPort';
import { detectExamImageFormat, type ExamImageFormat } from './magicBytes';

/*
 * `pdf-parse` already extracts embedded images and rasterizes pages on top of
 * pdfjs, so this module only decides eligibility: a real figure, or a page with
 * no extractable text (a scan).
 */

/** Embedded images below this edge are decoration (bullets, icons, logos). */
const IMAGE_THRESHOLD_PX = 160;

/** Hard safety cap on returned images; the use case applies `EXAM_MAX_ITEMS`. */
const MAX_IMAGES = 100;

/**
 * Below this many non-whitespace characters a page is a scan and gets rendered;
 * a page with real text is skipped instead (its text is not an image source).
 */
const TEXT_LESS_MAX_CHARS = 40;

const RENDER_SCALE = 2;

const MIME_BY_FORMAT: Record<ExamImageFormat, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

function imagesFailed(detail?: string): AppError {
  return new AppError(
    422,
    'No se pudieron extraer imágenes del PDF. Verificá que el archivo no esté dañado o tenga páginas escaneadas legibles.',
    true,
    'EXAM_PDF_IMAGES_FAILED',
    detail
  );
}

function errorDetail(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, ' ').trim().slice(0, 160);
}

/** Keeps only jpg/png/webp bytes; anything else is dropped. */
function toExamImage(bytes: Uint8Array): ExamImage | null {
  // Copy: the parser hands back views over buffers it may reuse.
  const data = Buffer.from(bytes);
  const format = detectExamImageFormat(data);
  if (!format) return null;
  return { data, mimeType: MIME_BY_FORMAT[format] };
}

function nonWhitespaceLength(text: string): number {
  return text.replace(/\s+/g, '').length;
}

/**
 * Renders a page only when it has no extractable text (scan). Text pages return
 * `null` so they count as skipped instead of becoming an item source.
 */
async function renderTextLessPage(parser: PDFParse, pageNumber: number): Promise<ExamImage | null> {
  const text = await parser.getText({ partial: [pageNumber] });
  const pageText = text.pages[0]?.text ?? text.text ?? '';
  if (nonWhitespaceLength(pageText) >= TEXT_LESS_MAX_CHARS) return null;

  const rendered = await parser.getScreenshot({
    partial: [pageNumber],
    scale: RENDER_SCALE,
    imageDataUrl: false,
    imageBuffer: true,
  });
  const shot = rendered.pages[0];
  if (!shot || shot.data.length === 0) return null;
  return toExamImage(shot.data);
}

/**
 * Extracts exam image candidates from a PDF.
 *
 * Pages `1..min(numPages, maxPages)` are eligible; the rest count as skipped.
 * Per page, embedded figures win; a page without figures is rasterized only when
 * it is text-less. `images` keeps page order and, inside a page, the order
 * reported by `getImage`. An empty `images` is a valid result: the use case owns
 * the "no eligible image" error.
 */
export async function extractPdfImages(
  bytes: Uint8Array,
  maxPages: number
): Promise<ExtractPdfImagesResult> {
  // pdf-parse takes ownership of the array; the caller keeps its own copy.
  const parser = new PDFParse({ data: new Uint8Array(bytes) });

  try {
    const info = await parser.getInfo();
    const totalPages = Math.max(0, info.total);
    const cap = Math.max(0, Math.floor(maxPages));
    const cappedPages = Math.min(totalPages, cap);

    /** Pages beyond the cap are not eligible, so they are reported as skipped. */
    let skipped = totalPages - cappedPages;
    if (cappedPages === 0) return { images: [], skipped };

    const pageNumbers = Array.from({ length: cappedPages }, (_, index) => index + 1);
    const embedded = await parser.getImage({
      partial: pageNumbers,
      imageThreshold: IMAGE_THRESHOLD_PX,
      imageDataUrl: false,
      imageBuffer: true,
    });

    const imagesByPage = new Map<number, ExamImage[]>();
    for (const page of embedded.pages) {
      const eligible: ExamImage[] = [];
      for (const image of page.images) {
        const examImage = toExamImage(image.data);
        if (examImage) eligible.push(examImage);
      }
      if (eligible.length > 0) imagesByPage.set(page.pageNumber, eligible);
    }

    const images: ExamImage[] = [];
    for (const pageNumber of pageNumbers) {
      const pageImages = imagesByPage.get(pageNumber);
      if (pageImages) {
        images.push(...pageImages);
        continue;
      }

      const rendered = await renderTextLessPage(parser, pageNumber);
      if (rendered) {
        images.push(rendered);
        continue;
      }
      skipped += 1;
    }

    return { images: images.slice(0, MAX_IMAGES), skipped };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw imagesFailed(errorDetail(error));
  } finally {
    await parser.destroy();
  }
}
