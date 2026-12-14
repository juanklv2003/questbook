import { env } from '../../config/env';
import { ModelOverloadedError } from '../errors/ModelOverloadedError';
import { QuotaExceededError } from '../errors/QuotaExceededError';
import { generateVisionLlmJson } from './generateLlmText';
import type { VisionJsonResult, VisionLlmImage, VisionLlmOptions } from './generateLlmText';
import { generateVisionJsonWithGroq } from './GroqVisionClient';
import type { GeminiFailover } from './GeminiFailover';

/** Only provider failures fall back; schema/JSON validation stays authoritative. */
function isProviderFailure(error: unknown): boolean {
  if (error instanceof QuotaExceededError || error instanceof ModelOverloadedError) return true;
  const detail = `${(error as { hint?: unknown })?.hint ?? ''} ${(error as { message?: unknown })?.message ?? ''}`;
  return /timed out|timeout|overload|quota|429|503/i.test(detail);
}

/**
 * Exam vision call: Gemini first, Groq when Gemini runs out of quota or is
 * saturated. The prompt, strict schemas and response shape stay unchanged.
 */
export async function generateExamVisionJson(
  gemini: GeminiFailover,
  prompt: string,
  images: VisionLlmImage[],
  timeoutMs: number,
  options?: VisionLlmOptions
): Promise<VisionJsonResult> {
  try {
    return await generateVisionLlmJson(gemini, prompt, images, timeoutMs, options);
  } catch (error) {
    if (env.EXAM_VISION_FALLBACK !== 'groq' || !isProviderFailure(error)) throw error;
    const detail = (error as { hint?: unknown })?.hint ?? (error as { message?: unknown })?.message;
    console.warn(`[exam-vision] Gemini unavailable (${String(detail).slice(0, 120)}); using Groq.`);
    return generateVisionJsonWithGroq(prompt, images, timeoutMs, options);
  }
}
