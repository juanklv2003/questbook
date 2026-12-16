/**
 * Cooperative cancellation for the exam vision pipeline.
 *
 * The Gemini SDK path has no AbortController, so an in-flight provider request
 * may still settle after the deadline. Scheduling points (pools, throttles,
 * model chains, fetch) check the signal so no new provider work is started.
 */
export function abortError(): Error {
  const error = new Error('Exam generation aborted');
  error.name = 'AbortError';
  return error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}
