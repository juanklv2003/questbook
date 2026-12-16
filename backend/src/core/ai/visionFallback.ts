import { env } from '../../config/env';
import { ModelOverloadedError } from '../errors/ModelOverloadedError';
import { QuotaExceededError } from '../errors/QuotaExceededError';
import { isAbortError } from './abort';
import { generateVisionLlmJson } from './generateLlmText';
import type { VisionJsonResult, VisionLlmImage, VisionLlmOptions } from './generateLlmText';
import { generateVisionJsonWithGroq } from './GroqVisionClient';
import type { GeminiFailover } from './GeminiFailover';

/** Gemini cooldown after a provider failure, clamped to this window. */
const GEMINI_COOLDOWN_MIN_S = 60;
const GEMINI_COOLDOWN_MAX_S = 180;
const GEMINI_COOLDOWN_FALLBACK_S = 60;

/**
 * Groq free tier for qwen/qwen3.8-27b allows ~7000 input tokens/min and
 * 3 images/request (~6200 tokens per request, ~1 request/min); only up to two
 * chunks (6 images) is feasible in the exam budget.
 */
const GROQ_FALLBACK_MAX_IMAGES = 6;

/**
 * Process-wide Gemini cooldown for the exam vision path. Once the Gemini chain
 * fails for provider reasons, walking all dead models again for every batch
 * burns the whole exam budget, so later batches go straight to Groq.
 */
let geminiCooldownUntil = 0;

/** Only provider failures fall back; schema/JSON validation stays authoritative. */
function isProviderFailure(error: unknown): boolean {
  if (isAbortError(error)) return false;
  if (error instanceof QuotaExceededError || error instanceof ModelOverloadedError) return true;
  const detail = `${(error as { hint?: unknown })?.hint ?? ''} ${(error as { message?: unknown })?.message ?? ''}`;
  return /timed out|timeout|overload|quota|429|503/i.test(detail);
}

function providerRetryAfterSeconds(error: unknown): number {
  const seconds = (error as { retryAfterSeconds?: unknown })?.retryAfterSeconds;
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0
    ? seconds
    : GEMINI_COOLDOWN_FALLBACK_S;
}

/** Marks Gemini unavailable for a clamped cooldown; logs once per extension. */
function startGeminiCooldown(error: unknown): void {
  const seconds = Math.min(
    Math.max(providerRetryAfterSeconds(error), GEMINI_COOLDOWN_MIN_S),
    GEMINI_COOLDOWN_MAX_S
  );
  const until = Date.now() + seconds * 1000;
  if (until <= geminiCooldownUntil) return;
  geminiCooldownUntil = until;
  console.warn(
    `[exam-vision] Gemini cooling down for ${Math.round(seconds)}s; routing vision calls to Groq.`
  );
}

/**
 * Exam vision call: Gemini first, Groq when Gemini runs out of quota or is
 * saturated. `buildPrompt` receives the image count so Groq's 3-image chunks
 * ask for exactly their own images while Gemini gets the whole batch prompt.
 * The prompt, strict schemas and response shape stay unchanged.
 */
export async function generateExamVisionJson(
  gemini: GeminiFailover,
  buildPrompt: (imageCount: number) => string,
  images: VisionLlmImage[],
  timeoutMs: number,
  options?: VisionLlmOptions
): Promise<VisionJsonResult> {
  const useGroq = env.EXAM_VISION_FALLBACK === 'groq';
  const canFallbackToGroq = useGroq && images.length <= GROQ_FALLBACK_MAX_IMAGES;

  if (canFallbackToGroq && Date.now() < geminiCooldownUntil) {
    return generateVisionJsonWithGroq(buildPrompt, images, timeoutMs, options);
  }

  try {
    return await generateVisionLlmJson(
      gemini,
      buildPrompt(images.length),
      images,
      timeoutMs,
      options
    );
  } catch (error) {
    if (!useGroq || !isProviderFailure(error)) throw error;
    if (!canFallbackToGroq) {
      console.warn(
        `[exam-vision] Groq fallback skipped for ${images.length} images ` +
          '(free tier allows ~1 request/min).'
      );
      throw error;
    }
    startGeminiCooldown(error);
    const detail = (error as { hint?: unknown })?.hint ?? (error as { message?: unknown })?.message;
    console.warn(`[exam-vision] Gemini unavailable (${String(detail).slice(0, 120)}); using Groq.`);
    return generateVisionJsonWithGroq(buildPrompt, images, timeoutMs, options);
  }
}
