import { throwIfAborted } from './abort';

/**
 * Runs `fn` over `items` with bounded concurrency, preserving input order.
 *
 * Used by the exam vision adapters: calls are paced by the shared throttle, so
 * a small pool hides provider latency without raising the request rate.
 *
 * `signal` stops the pool from pulling new items once aborted (the exam
 * deadline), and a failing `fn` likewise sets an internal stop so other
 * workers do not keep burning provider quota. In-flight calls settle
 * naturally; the pool rejects with the first error.
 */
export async function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  let stopped = false;

  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    for (;;) {
      if (stopped) return;
      throwIfAborted(signal);
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      try {
        results[index] = await fn(items[index], index);
      } catch (error) {
        stopped = true;
        throw error;
      }
    }
  });

  await Promise.all(workers);
  return results;
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let offset = 0; offset < items.length; offset += size) {
    batches.push(items.slice(offset, offset + size));
  }
  return batches;
}
