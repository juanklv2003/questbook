import { env } from '../../config/env';
import { AppError } from '../errors/AppError';
import { ModelOverloadedError } from '../errors/ModelOverloadedError';
import { QuotaExceededError } from '../errors/QuotaExceededError';
import { isModelOverloaded, isQuotaExhausted, parseRetryDelay } from './GeminiFailover';
import { chunk, mapPool } from './mapPool';
import { parseModelJson } from './generateLlmText';
import type { VisionLlmImage, VisionJsonResult, VisionLlmOptions } from './generateLlmText';
import { examGroqVisionThrottle } from './visionThrottle';

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
/** The current Groq vision model accepts at most three images per request. */
const MAX_IMAGES_PER_REQUEST = 3;
const MAX_OUTPUT_TOKENS = 16_384;

type GroqVisionResponse = {
  choices?: Array<{ message?: { content?: string; reasoning?: string } }>;
  error?: { message?: string };
};

/** Groq calls are chunked; the adapters validate the merged count against the images. */
function mergeChunkValues(values: unknown[]): unknown {
  const first = values[0];
  if (first && typeof first === 'object' && !Array.isArray(first)) {
    const record = first as Record<string, unknown>;
    for (const key of ['classifications', 'items']) {
      if (Array.isArray(record[key])) {
        return {
          ...record,
          [key]: values.flatMap((value) => {
            const part = value as Record<string, unknown> | null;
            return part && Array.isArray(part[key]) ? (part[key] as unknown[]) : [];
          }),
        };
      }
    }
  }
  return first;
}

async function callGroqVision(
  apiKey: string,
  prompt: string,
  images: VisionLlmImage[],
  timeoutMs: number,
  maxTokens: number,
  parentSignal?: AbortSignal
): Promise<unknown> {
  const payload: Record<string, unknown> = {
    model: env.GROQ_VISION_MODEL,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          ...images.map((image) => ({
            type: 'image_url',
            image_url: { url: `data:${image.mimeType};base64,${image.data.toString('base64')}` },
          })),
        ],
      },
    ],
    temperature: 0.3,
    max_completion_tokens: Math.min(maxTokens, MAX_OUTPUT_TOKENS),
    response_format: { type: 'json_object' },
    reasoning_effort: 'none',
  };

  // The parent deadline and the per-call ceiling both abort the fetch; without
  // a parent signal the per-call timeout behaves exactly as before.
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = parentSignal
    ? AbortSignal.any([parentSignal, timeoutSignal])
    : timeoutSignal;

  const response = await fetch(GROQ_CHAT_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  const body = (await response.json()) as GroqVisionResponse;

  if (!response.ok) {
    const errLike = { status: response.status, message: body.error?.message ?? response.statusText };
    if (isQuotaExhausted(errLike)) {
      const seconds = parseRetryDelay(errLike);
      throw new QuotaExceededError(
        seconds,
        new Date(Date.now() + seconds * 1000).toISOString(),
        'Groq agotó su cuota. Probá de nuevo más tarde.'
      );
    }
    if (isModelOverloaded(errLike)) {
      const seconds = parseRetryDelay(errLike, 25);
      throw new ModelOverloadedError(
        seconds,
        new Date(Date.now() + seconds * 1000).toISOString()
      );
    }
    throw new Error(body.error?.message ?? `Groq HTTP ${response.status}`);
  }

  const message = body.choices?.[0]?.message;
  const content = message?.content?.trim() || message?.reasoning?.trim() || '';
  if (!content) throw new Error('Groq returned an empty vision response.');

  try {
    return parseModelJson(content);
  } catch (error) {
    throw new AppError(
      502,
      'La IA devolvió una respuesta inválida. Probá de nuevo en unos minutos.',
      true,
      'AI_JSON_INVALID',
      error instanceof Error ? error.message.replace(/\s+/g, ' ').slice(0, 120) : undefined
    );
  }
}

/**
 * Vision fallback for exams. Groq's model takes at most three images per call,
 * so batches are split and their JSON arrays merged in order. The prompt is
 * built per chunk so each request asks for exactly the images it carries.
 */
export async function generateVisionJsonWithGroq(
  buildPrompt: (imageCount: number) => string,
  images: VisionLlmImage[],
  timeoutMs: number,
  options?: VisionLlmOptions
): Promise<VisionJsonResult> {
  const apiKey = env.GROQ_API_KEY;
  if (!apiKey) {
    throw new QuotaExceededError(60, undefined, 'No hay una clave de Groq configurada.');
  }

  const signal = options?.signal;
  const chunks = chunk(images, MAX_IMAGES_PER_REQUEST);
  const values = await mapPool(
    chunks,
    3,
    (part) =>
      examGroqVisionThrottle.run(
        () =>
          callGroqVision(
            apiKey,
            buildPrompt(part.length),
            part,
            timeoutMs,
            options?.maxTokens ?? MAX_OUTPUT_TOKENS,
            signal
          ),
        signal
      ),
    signal
  );

  return { value: mergeChunkValues(values) };
}
