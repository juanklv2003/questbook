import { env } from '../../../config/env';
import { isAbortError } from '../../../core/ai/abort';
import { generateExamVisionJson } from '../../../core/ai/visionFallback';
import { GeminiFailover } from '../../../core/ai/GeminiFailover';
import { chunk, mapPool } from '../../../core/ai/mapPool';
import { examVisionThrottle } from '../../../core/ai/visionThrottle';
import { AppError } from '../../../core/errors/AppError';
import { ModelOverloadedError } from '../../../core/errors/ModelOverloadedError';
import { QuotaExceededError } from '../../../core/errors/QuotaExceededError';
import { ExamMode } from '../domain/Exam';
import { ExamImage } from '../domain/ExamImage';
import { GeneratedExamItem, generatedExamItemSchema } from '../domain/ExamItem';
import { IExamGeneratorPort } from '../domain/IExamGeneratorPort';

/**
 * One vision call carries up to six images: fewer paced calls for a long PDF,
 * while a bad batch still costs at most six images.
 */
const IMAGES_PER_CALL = 6;

/** `name` items are a single short label, so batches can be larger and cheaper. */
const NAME_IMAGES_PER_CALL = 12;
const NAME_OUTPUT_TOKENS = 1024;

/** Enough for six `test` items with four options each and a reference. */
const MAX_OUTPUT_TOKENS = 6144;

function imagesPerCall(mode: ExamMode): number {
  return mode === 'name' ? NAME_IMAGES_PER_CALL : IMAGES_PER_CALL;
}

function maxOutputTokens(mode: ExamMode): number {
  return mode === 'name' ? NAME_OUTPUT_TOKENS : MAX_OUTPUT_TOKENS;
}

/** Paced calls stay under the provider rate limit while hiding their latency. */
const CONCURRENCY = 3;

function generationFailed(detail?: string): AppError {
  return new AppError(
    502,
    'La IA no pudo generar el examen a partir de las imágenes. Probá de nuevo en unos minutos.',
    true,
    'AI_EXAM_GENERATION_FAILED',
    detail
  );
}

function buildPrompt(mode: ExamMode, imageCount: number): string {
  if (mode === 'name') {
    return [
      `You are naming ${imageCount} microscopy image(s) for a learner.`,
      'The images are provided in order: image 1 first, then image 2, and so on.',
      'For EACH image, in the same order, give ONLY the name of what it shows.',
      'Return JSON only, in this shape:',
      '{"items":[{"reference":"short name"}]}',
      'Rules:',
      `- Exactly ${imageCount} item(s), in the order the images were provided. Never merge or skip an image.`,
      '- "reference" is a name of 1-5 words: the structure, cell type or object in that image.',
      '- No sentences, no explanation, no numbering, no "image 1" prefixes.',
      '- Use only the key shown above. No extra keys, no markdown fences, no commentary.',
      '- Write every name in Spanish; default to Spanish when it is ambiguous.',
    ].join('\n');
  }

  const shape =
    mode === 'written'
      ? '{"items":[{"reference":"model answer the grader will compare against"}]}'
      : '{"items":[{"prompt":"question","options":["a","b","c","d"],"correctIndex":0,"reference":"why the correct option is correct"}]}';

  const perItem =
    mode === 'written'
      ? [
          '"reference" is the model answer used later for grading: 2-4 sentences, specific,',
          'and fully derivable from that image alone.',
        ]
      : [
          '"prompt" is a single question answerable from that image alone.',
          'Provide exactly 4 short, mutually exclusive options with exactly one correct answer.',
          '"correctIndex" is the 0-based index of the correct option.',
          '"reference" explains why that option is correct in 1-3 sentences.',
        ];

  return [
    `You are building a ${mode} exam for a learner from ${imageCount} image(s).`,
    'The images are provided in order: image 1 first, then image 2, and so on.',
    `For EACH image, in the same order, produce exactly one item. Return JSON only, in this shape:`,
    shape,
    'Rules:',
    `- Exactly ${imageCount} item(s), in the order the images were provided. Never merge or skip an image.`,
    ...perItem.map((rule) => `- ${rule}`),
    '- Use only the keys shown above. No extra keys, no markdown fences, no commentary.',
    '- Write every text in the language of the material in the image; default to Spanish when it is ambiguous.',
  ].join('\n');
}

function readRawItems(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') {
    const items = (value as Record<string, unknown>).items;
    if (Array.isArray(items)) return items;
  }
  throw generationFailed('model reply had no items array');
}

/**
 * Keeps only the keys the mode's strict schema allows and stamps the mode.
 *
 * The mode is chosen at creation, so it is never taken from the model: a model
 * that echoes the wrong mode (or adds stray keys) still produces a valid item.
 */
function normalizeRawItem(mode: ExamMode, raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const record = raw as Record<string, unknown>;

  if (mode === 'written' || mode === 'name') {
    return { mode, reference: record.reference };
  }
  return {
    mode,
    prompt: record.prompt,
    options: record.options,
    correctIndex: record.correctIndex,
    reference: record.reference,
  };
}

/** Returns the validated item, or `null` when the model output does not match the mode's schema. */
function toGeneratedItem(mode: ExamMode, raw: unknown): GeneratedExamItem | null {
  const parsed = generatedExamItemSchema.safeParse(normalizeRawItem(mode, raw));
  return parsed.success ? parsed.data : null;
}

/**
 * Gemini vision adapter for exam item generation.
 *
 * Sends the images in batches of six and validates every returned item against
 * the mode's discriminated schema. The contract is exactly one item per image,
 * in input order: a malformed batch gets one retry, then fails the whole
 * generation instead of dropping an item, so the use case persists nothing.
 * Quota, overload, timeout and unparseable JSON propagate the same way.
 */
export class GeminiExamGenerator implements IExamGeneratorPort {
  constructor(private readonly gemini: GeminiFailover) {}

  async generateItems(
    images: ExamImage[],
    mode: ExamMode,
    signal?: AbortSignal
  ): Promise<GeneratedExamItem[]> {
    if (images.length === 0) {
      throw generationFailed('no images to generate');
    }

    const perCall = imagesPerCall(mode);
    const batches = chunk(images, perCall);
    const validatedPerBatch = await mapPool(
      batches,
      CONCURRENCY,
      (batch, batchIndex) =>
        this.validatedBatch(batch, mode, batchIndex, images.length, perCall, signal),
      signal
    );

    return validatedPerBatch.flat();
  }

  /**
   * Validates one batch and retries it once: a single malformed model reply
   * should not discard an entire long PDF exam. Order is preserved by the pool.
   */
  private async validatedBatch(
    images: ExamImage[],
    mode: ExamMode,
    batchIndex: number,
    totalImages: number,
    perCall: number,
    signal?: AbortSignal
  ): Promise<GeneratedExamItem[]> {
    for (let attempt = 0; attempt <= 1; attempt += 1) {
      const rawItems = await this.generateBatch(images, mode, signal);
      const items: GeneratedExamItem[] = [];
      let failedAt = -1;

      for (let index = 0; index < images.length; index += 1) {
        const item = toGeneratedItem(mode, rawItems[index]);
        if (!item) {
          failedAt = index;
          break;
        }
        items.push(item);
      }

      if (failedAt === -1) return items;
      if (attempt === 0) {
        console.warn(
          `[exam-generate] batch ${batchIndex + 1} item ` +
            `${batchIndex * perCall + failedAt + 1} failed validation; retrying once.`
        );
      }
    }

    throw generationFailed(
      `item ${batchIndex * perCall + 1} of ${totalImages} failed validation after retry`
    );
  }

  private async generateBatch(
    images: ExamImage[],
    mode: ExamMode,
    signal?: AbortSignal
  ): Promise<unknown[]> {
    try {
      const { value } = await examVisionThrottle.pace(
        () =>
          generateExamVisionJson(
            this.gemini,
            (imageCount) => buildPrompt(mode, imageCount),
            images,
            env.AI_EXAM_TIMEOUT_MS,
            { maxTokens: maxOutputTokens(mode), signal }
          ),
        signal
      );
      return readRawItems(value);
    } catch (error) {
      // Abort is the exam deadline, not a generation failure: let the use case
      // answer with the 503 timeout error.
      if (isAbortError(error)) throw error;
      if (
        error instanceof AppError ||
        error instanceof QuotaExceededError ||
        error instanceof ModelOverloadedError
      ) {
        throw error;
      }
      const detail =
        error instanceof Error ? error.message.replace(/\s+/g, ' ').slice(0, 160) : undefined;
      console.warn('[exam-generate] vision batch failed:', detail);
      throw generationFailed(detail);
    }
  }
}
