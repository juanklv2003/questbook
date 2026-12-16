import { env } from '../../config/env';
import { ModelOverloadedError } from '../errors/ModelOverloadedError';
import { QuotaExceededError } from '../errors/QuotaExceededError';
import { abortError, throwIfAborted } from './abort';

/** Gemini free tier allows about 15 requests/minute; leave a safety margin. */
const MIN_INTERVAL_MS = 4_500;
/** A provider retry hint beyond this is unlikely to fit the exam budget. */
const MAX_RETRY_WAIT_MS = 90_000;
const MAX_RETRIES = 3;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      if (timer) clearTimeout(timer);
      reject(abortError());
    };
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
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
  /**
   * Provider-wide cooldown: when any call is told to back off (429/503), every
   * caller on this window waits it out instead of re-bursting the same limit.
   */
  private holdUntil = 0;

  constructor(private readonly minIntervalMs: number = MIN_INTERVAL_MS) {}

  async run<T>(call: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      await this.reserveSlot(signal);

      try {
        return await call();
      } catch (error) {
        const delay = retryDelayMs(error);
        if (delay === null || attempt >= MAX_RETRIES) throw error;
        throwIfAborted(signal);
        const waitMs = Math.min(delay, MAX_RETRY_WAIT_MS);
        // A 429/503 is a window-wide signal: hold every caller on this
        // provider until the cooldown passes, not just this retrying call.
        this.holdUntil = Math.max(this.holdUntil, Date.now() + waitMs);
        console.warn(
          `[AI] Vision call throttled; retrying in ${Math.ceil(waitMs / 1000)}s ` +
            `(attempt ${attempt + 1}/${MAX_RETRIES}).`
        );
        await sleep(waitMs, signal);
      }
    }
  }

  /**
   * Reserves one slot and runs `call` once. A provider 429/503 extends the
   * shared hold but is rethrown immediately: the caller owns retries (model
   * chain or fallback), so this layer never retries or sleeps after errors.
   */
  async pace<T>(call: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    await this.reserveSlot(signal);
    try {
      return await call();
    } catch (error) {
      const delay = retryDelayMs(error);
      if (delay !== null) {
        const waitMs = Math.min(delay, MAX_RETRY_WAIT_MS);
        this.holdUntil = Math.max(this.holdUntil, Date.now() + waitMs);
      }
      throw error;
    }
  }

  /**
   * Reserves the next paced slot, honoring both the spacing window and the
   * shared provider cooldown. Concurrency-safe: the slot is reserved before
   * awaiting so concurrent callers get distinct start times.
   */
  private async reserveSlot(signal?: AbortSignal): Promise<void> {
    for (;;) {
      throwIfAborted(signal);
      const now = Date.now();
      const slot = Math.max(this.nextSlotAt, this.holdUntil, now);
      this.nextSlotAt = slot + this.minIntervalMs;
      if (slot > now) await sleep(slot - now, signal);
      // Another caller may have extended the cooldown while we slept: wait
      // that out and reserve again instead of bursting past the limit.
      if (this.holdUntil > Date.now()) continue;
      return;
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
