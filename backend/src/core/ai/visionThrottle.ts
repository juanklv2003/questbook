import { env } from '../../config/env';
import { ModelOverloadedError } from '../errors/ModelOverloadedError';
import { QuotaExceededError } from '../errors/QuotaExceededError';

/** Gemini free tier allows about 15 requests/minute; leave a safety margin. */
const MIN_INTERVAL_MS = 4_500;
/** A provider retry hint beyond this is unlikely to fit the exam budget. */
const MAX_RETRY_WAIT_MS = 90_000;
const MAX_RETRIES = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryDelayMs(error: unknown): number | null {
  if (!(error instanceof QuotaExceededError) && !(error instanceof ModelOverloadedError)) {
    return null;
  }
  const seconds = error.retryAfterSeconds;
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds * 1000) : null;
}

/**
 * Spaces vision calls and retries provider throttling with the reported delay.
 *
 * The exam pipeline sends many sequential vision calls; without pacing, a free
 * tier key hits 429 even though the overall generation budget is generous.
 */
export class VisionThrottle {
  private nextSlotAt = 0;

  constructor(private readonly minIntervalMs: number = MIN_INTERVAL_MS) {}

  async run<T>(call: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      // Reserve the slot before awaiting: concurrent callers must get distinct
      // start times, otherwise they all wake together and burst past the quota.
      const now = Date.now();
      const slot = Math.max(this.nextSlotAt, now);
      this.nextSlotAt = slot + this.minIntervalMs;
      if (slot > now) await sleep(slot - now);

      try {
        return await call();
      } catch (error) {
        const delay = retryDelayMs(error);
        if (delay === null || attempt >= MAX_RETRIES) throw error;
        console.warn(
          `[AI] Vision call throttled; retrying in ${Math.ceil(delay / 1000)}s ` +
            `(attempt ${attempt + 1}/${MAX_RETRIES}).`
        );
        await sleep(Math.min(delay, MAX_RETRY_WAIT_MS));
      }
    }
  }
}

/** One window shared by the exam filter and generator, including concurrent exams. */
export const examVisionThrottle = new VisionThrottle(env.EXAM_VISION_MIN_INTERVAL_MS);

/**
 * Groq needs its own window: the same singleton used to pace the outer Gemini
 * call AND every Groq chunk, so a fallback exam waited twice per chunk.
 */
export const examGroqVisionThrottle = new VisionThrottle(env.EXAM_VISION_GROQ_MIN_INTERVAL_MS);
