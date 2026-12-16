import { z } from 'zod';
import { env } from '../../../config/env';
import { isAbortError } from '../../../core/ai/abort';
import { generateExamVisionJson } from '../../../core/ai/visionFallback';
import { GeminiFailover } from '../../../core/ai/GeminiFailover';
import { chunk, mapPool } from '../../../core/ai/mapPool';
import { examVisionThrottle } from '../../../core/ai/visionThrottle';
import { AppError } from '../../../core/errors/AppError';
import { ModelOverloadedError } from '../../../core/errors/ModelOverloadedError';
import { QuotaExceededError } from '../../../core/errors/QuotaExceededError';
import type { ExamImage } from '../domain/ExamImage';
import type { FilterExamImagesResult, IExamImageFilterPort } from '../domain/IExamImageFilterPort';

/** One vision call classifies up to sixteen labels; halving the calls halves paced time. */
const IMAGES_PER_CALL = 16;

/** Sixteen labels plus the JSON envelope fit far below this. */
const MAX_OUTPUT_TOKENS = 768;

/** Paced calls dominate the filter; a small pool only hides provider latency. */
const CONCURRENCY = 3;

const filterResponseSchema = z.strictObject({
  classifications: z.array(z.enum(['photo', 'text'])),
});

type Classification = z.infer<typeof filterResponseSchema>['classifications'][number];

function filterFailed(detail?: string): AppError {
  return new AppError(
    502,
    'No se pudo revisar las imágenes del examen. Probá de nuevo en unos minutos.',
    true,
    'AI_EXAM_IMAGE_FILTER_FAILED',
    detail
  );
}

function buildPrompt(count: number): string {
  return [
    `You are filtering images for a photo-only exam. There are ${count} image(s).`,
    'For EACH image, in order, classify it as "photo" or "text".',
    '"photo": a real photograph, figure, diagram, chart, drawing, map or illustration. A caption or a few labels inside a figure are fine.',
    '"text": a scanned paragraph or page of text, a screenshot of text, a list, typeset formulas, a text table, or any image whose content is essentially written text.',
    'Classify by the visual content, not by the presence of a single letter.',
    `Return JSON only, exactly in this shape: {"classifications":["photo","text", ...]} with exactly ${count} label(s), in the same order as the images.`,
    'No extra keys, no markdown fences, no commentary.',
  ].join('\n');
}

/**
 * Gemini vision adapter for the photo-only gate.
 *
 * Sends images in batches of sixteen and requires exactly one classification per
 * image. A missing, extra or invalid label fails the whole exam: unlike the
 * generator, this gate must never silently drop or invent an image.
 */
export class GeminiExamImageFilter implements IExamImageFilterPort {
  constructor(private readonly gemini: GeminiFailover) {}

  async filterPhotos(
    images: ExamImage[],
    signal?: AbortSignal
  ): Promise<FilterExamImagesResult> {
    if (images.length === 0) return { photos: [], rejected: 0 };

    const batches = chunk(images, IMAGES_PER_CALL);
    const labelsPerBatch = await mapPool(
      batches,
      CONCURRENCY,
      (batch, index) => this.classifyBatch(batch, index * IMAGES_PER_CALL, signal),
      signal
    );

    const photos: ExamImage[] = [];
    let rejected = 0;
    for (let batchIndex = 0; batchIndex < batches.length; batchIndex += 1) {
      const batch = batches[batchIndex];
      const labels = labelsPerBatch[batchIndex];
      for (let index = 0; index < batch.length; index += 1) {
        if (labels[index] === 'photo') {
          photos.push(batch[index]);
        } else {
          rejected += 1;
        }
      }
    }

    return { photos, rejected };
  }

  private async classifyBatch(
    images: ExamImage[],
    offset: number,
    signal?: AbortSignal
  ): Promise<Classification[]> {
    let value: unknown;

    try {
      ({ value } = await examVisionThrottle.pace(
        () =>
          generateExamVisionJson(
            this.gemini,
            buildPrompt,
            images,
            env.AI_EXAM_TIMEOUT_MS,
            { maxTokens: MAX_OUTPUT_TOKENS, signal }
          ),
        signal
      ));
    } catch (error) {
      // Abort is the exam deadline, not a filter failure: let the use case
      // answer with the 503 timeout error.
      if (isAbortError(error)) throw error;
      if (
        error instanceof AppError ||
        error instanceof QuotaExceededError ||
        error instanceof ModelOverloadedError
      ) {
        throw error;
      }
      throw filterFailed(
        error instanceof Error
          ? error.message.replace(/\s+/g, ' ').slice(0, 160)
          : undefined
      );
    }

    const parsed = filterResponseSchema.safeParse(value);
    if (!parsed.success || parsed.data.classifications.length !== images.length) {
      throw filterFailed(
        `expected ${images.length} classification(s) for batch starting at ${offset}`
      );
    }

    return parsed.data.classifications;
  }
}
