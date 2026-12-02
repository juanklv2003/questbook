import { env } from '../../../config/env';
import { generateVisionLlmJson } from '../../../core/ai/generateLlmText';
import { GeminiFailover } from '../../../core/ai/GeminiFailover';
import { AppError } from '../../../core/errors/AppError';
import { ModelOverloadedError } from '../../../core/errors/ModelOverloadedError';
import { QuotaExceededError } from '../../../core/errors/QuotaExceededError';
import { ExamMode } from '../domain/Exam';
import { ExamImage } from '../domain/ExamImage';
import { GeneratedExamItem, generatedExamItemSchema } from '../domain/ExamItem';
import { IExamGeneratorPort } from '../domain/IExamGeneratorPort';

/**
 * One vision call carries at most four images: the JSON for four items still
 * fits the output budget with margin, and a bad batch only costs four images.
 */
const IMAGES_PER_CALL = 4;

/** Enough for four `test` items with four options each and a reference. */
const MAX_OUTPUT_TOKENS = 4096;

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

  if (mode === 'written') {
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
 * Sends the images in batches of four and validates every returned item against
 * the mode's discriminated schema. The contract is exactly one item per image,
 * in input order: a missing or invalid position fails the whole generation
 * instead of being dropped, so the use case persists nothing. Batch-level
 * failures (quota, overload, timeout, unparseable JSON) propagate the same way.
 */
export class GeminiExamGenerator implements IExamGeneratorPort {
  constructor(private readonly gemini: GeminiFailover) {}

  async generateItems(images: ExamImage[], mode: ExamMode): Promise<GeneratedExamItem[]> {
    if (images.length === 0) {
      throw generationFailed('no images to generate');
    }

    const generated: GeneratedExamItem[] = [];

    for (let offset = 0; offset < images.length; offset += IMAGES_PER_CALL) {
      const batch = images.slice(offset, offset + IMAGES_PER_CALL);
      const rawItems = await this.generateBatch(batch, mode);

      for (let index = 0; index < batch.length; index += 1) {
        const item = toGeneratedItem(mode, rawItems[index]);
        if (!item) {
          throw generationFailed(
            `item ${offset + index + 1} of ${images.length} failed validation`
          );
        }
        generated.push(item);
      }
    }

    return generated;
  }

  private async generateBatch(images: ExamImage[], mode: ExamMode): Promise<unknown[]> {
    try {
      const { value } = await generateVisionLlmJson(
        this.gemini,
        buildPrompt(mode, images.length),
        images,
        env.AI_EXAM_TIMEOUT_MS,
        { maxTokens: MAX_OUTPUT_TOKENS }
      );
      return readRawItems(value);
    } catch (error) {
      if (
        error instanceof AppError ||
        error instanceof QuotaExceededError ||
        error instanceof ModelOverloadedError
      ) {
        throw error;
      }
      throw generationFailed(
        error instanceof Error ? error.message.replace(/\s+/g, ' ').slice(0, 160) : undefined
      );
    }
  }
}
