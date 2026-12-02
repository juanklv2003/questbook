import path from 'path';
import fs from 'fs';
import { Worker } from 'worker_threads';
import { AppError } from '../../../core/errors/AppError';
import { examMaxPdfPages } from '../../../config/uploadLimits';
import type { ExamImage } from '../domain/ExamImage';
import type { ExtractPdfImagesResult, IPdfImageExtractorPort } from '../domain/IPdfImageExtractorPort';

/**
 * Rendering pages and pulling embedded figures is far more expensive than
 * reading the text layer: 25 pages can take minutes, so the text timeout (60s)
 * is not enough.
 */
const EXTRACT_TIMEOUT_MS = 240_000;

const LOG_PREFIX = '[exam-pdf-images]';

interface ImagesWorkerInput {
  /** No copy: the worker gets its own clone of the Buffer. */
  buffer: Uint8Array;
  maxPages: number;
  mode: 'images';
}

interface ImagesWorkerMessage {
  images?: Array<{ data: Uint8Array; mimeType: string }>;
  skipped?: number;
  error?: string;
}

function imagesFailed(detail?: string): AppError {
  return new AppError(
    422,
    'No se pudieron extraer imágenes del PDF. Verificá que el archivo no esté dañado o tenga páginas escaneadas legibles.',
    true,
    'EXAM_PDF_IMAGES_FAILED',
    detail
  );
}

function timeoutError(): AppError {
  return new AppError(
    422,
    'La extracción de imágenes del PDF tardó demasiado. Probá con un archivo más pequeño.'
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  try {
    return typeof error === 'string' ? error : JSON.stringify(error);
  } catch {
    return 'unknown worker error';
  }
}

function workerScriptPath(): string | null {
  const compiledNextToThis = path.join(__dirname, '../../../workers/pdfExtractWorker.js');
  if (fs.existsSync(compiledNextToThis)) return compiledNextToThis;

  const distFromSrc = path.join(__dirname, '../../../../dist/workers/pdfExtractWorker.js');
  if (fs.existsSync(distFromSrc)) return distFromSrc;

  return null;
}

function runImagesWorker(
  workerFile: string,
  workerData: ImagesWorkerInput
): Promise<ExtractPdfImagesResult> {
  return new Promise((resolve, reject) => {
    console.info(`${LOG_PREFIX} starting worker`, { workerFile, maxPages: workerData.maxPages });
    const worker = new Worker(workerFile, { workerData });
    let settled = false;

    const settle = (finish: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      finish();
    };

    const timer = setTimeout(() => {
      worker.terminate().catch(() => undefined);
      settle(() => reject(timeoutError()));
    }, EXTRACT_TIMEOUT_MS);

    worker.once('message', (message: ImagesWorkerMessage) => {
      if (message.error) {
        console.error(`${LOG_PREFIX} worker reported error:`, message.error);
        settle(() => reject(imagesFailed(message.error?.replace(/\s+/g, ' ').slice(0, 160))));
        return;
      }
      if (!Array.isArray(message.images)) {
        settle(() => reject(imagesFailed('worker returned no images field')));
        return;
      }
      const images: ExamImage[] = message.images.map((image) => ({
        data: Buffer.from(image.data),
        mimeType: image.mimeType,
      }));
      settle(() => resolve({ images, skipped: message.skipped ?? 0 }));
    });

    worker.once('error', (error) => {
      console.error(`${LOG_PREFIX} worker error event:`, error);
      settle(() => reject(imagesFailed(errorMessage(error).replace(/\s+/g, ' ').slice(0, 160))));
    });

    worker.once('exit', (code) => {
      // A worker that dies without posting a result must not look like "no images".
      settle(() => reject(imagesFailed(`worker exited with code ${code}`)));
    });
  });
}

/**
 * Extracts embedded figures and scanned pages from a PDF in a worker thread
 * (keeps the event loop free). `maxPages` bounds the eligible pages.
 */
export class PdfImageExtractor implements IPdfImageExtractorPort {
  constructor(private readonly maxPages: number = examMaxPdfPages()) {}

  async extractImages(pdf: Buffer): Promise<ExtractPdfImagesResult> {
    const workerFile = workerScriptPath();
    if (!workerFile) {
      // Dev/ts-node without `dist/`: the event loop pays for it, but a production
      // build always ships the compiled worker.
      console.warn(`${LOG_PREFIX} no compiled worker; extracting images in process`);
      const { extractPdfImages } = await import('./pdfImages');
      return extractPdfImages(pdf, this.maxPages);
    }

    try {
      return await runImagesWorker(workerFile, {
        buffer: pdf,
        maxPages: this.maxPages,
        mode: 'images',
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw imagesFailed(errorMessage(error).replace(/\s+/g, ' ').slice(0, 160));
    }
  }
}
