import { GoogleGenerativeAI, type Part } from '@google/generative-ai';
import { GeminiFailover } from './GeminiFailover';
import {
  geminiModelCandidates,
  geminiVisionModelCandidates,
  isGeminiModelNotFoundError,
} from './geminiModels';
import { generateWithGroq, isGroqConfigured } from './GroqClient';
import { QuotaExceededError } from '../errors/QuotaExceededError';
import { ModelOverloadedError } from '../errors/ModelOverloadedError';
import { AppError } from '../errors/AppError';
import { abortError, isAbortError, throwIfAborted } from './abort';

export type DeckLlmUsage = {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
  thoughtsTokenCount?: number;
};

export type DeckLlmResult = {
  text: string;
  finishReason?: string;
  usage?: DeckLlmUsage;
};

type GeminiPart = { text?: string; thought?: boolean };

type GeminiGenerateResult = {
  response: {
    text: () => string;
    candidates?: Array<{
      finishReason?: string;
      content?: { parts?: GeminiPart[] };
    }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      totalTokenCount?: number;
      thoughtsTokenCount?: number;
    };
    promptFeedback?: { blockReason?: string };
  };
};

function readUsage(result: GeminiGenerateResult): DeckLlmUsage | undefined {
  const usageRaw = result.response.usageMetadata;
  if (!usageRaw) return undefined;
  return {
    promptTokenCount: usageRaw.promptTokenCount,
    candidatesTokenCount: usageRaw.candidatesTokenCount,
    totalTokenCount: usageRaw.totalTokenCount,
    thoughtsTokenCount: usageRaw.thoughtsTokenCount,
  };
}

function isMaxTokensFinishReason(reason: string | undefined): boolean {
  if (!reason) return false;
  return reason === 'MAX_TOKENS' || reason.endsWith('_MAX_TOKENS');
}

function readCandidateText(result: GeminiGenerateResult): string {
  try {
    const fromSdk = result.response.text()?.trim();
    if (fromSdk) return fromSdk;
  } catch {
    // SDK throws when there are no candidates / malformed JSON-mode payload.
  }
  const parts = result.response.candidates?.[0]?.content?.parts ?? [];
  return parts
    .filter((part) => Boolean(part.text) && !part.thought)
    .map((part) => part.text as string)
    .join('')
    .trim();
}

/**
 * 2.5 Flash thinks by default. Thought tokens count against maxOutputTokens and
 * often yield empty JSON + finishReason MAX_TOKENS (the generator then 422s).
 * Budget 0 turns thinking off; the JS SDK still forwards unknown config keys.
 *
 * Shared by the deck, exam-vision and grading flows.
 */
function llmGenerationConfig(
  maxOutputTokens: number | undefined,
  json: boolean,
  includeThinkingBudget = true
) {
  return {
    temperature: 0.3,
    ...(json ? { responseMimeType: 'application/json' as const } : {}),
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    ...(includeThinkingBudget ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
  };
}

function readGeminiLlmResponse(result: GeminiGenerateResult): DeckLlmResult {
  const blockReason = result.response.promptFeedback?.blockReason;
  if (blockReason) {
    throw new AppError(
      502,
      'El servicio de IA no pudo procesar este documento. Probá con otro archivo o más tarde.',
      true,
      'AI_CONTENT_BLOCKED',
      sanitizeBlockReason(blockReason)
    );
  }

  const finishReason = result.response.candidates?.[0]?.finishReason;
  const text = readCandidateText(result);

  if (!text) {
    throw new Error(
      isMaxTokensFinishReason(finishReason)
        ? 'Gemini returned empty text (MAX_TOKENS; thinking likely consumed the budget).'
        : 'Gemini returned empty text.'
    );
  }

  return { text, finishReason, usage: readUsage(result) };
}

function sanitizeBlockReason(reason: string): string {
  return reason.replace(/\s+/g, ' ').trim().slice(0, 80);
}

class ModelTimeoutError extends Error {
  constructor(label: string, timeoutMs: number) {
    super(`${label} timed out after ${timeoutMs}ms`);
    this.name = 'ModelTimeoutError';
  }
}

/**
 * Gemini rejects some configs (e.g. thinkingConfig on newer lite models) with an
 * instant HTTP 400 invalid-argument error. Never dump the raw error object.
 */
function isInvalidArgumentError(error: unknown): boolean {
  if (isAbortError(error)) return false;
  if (
    error instanceof QuotaExceededError ||
    error instanceof ModelOverloadedError ||
    error instanceof AppError
  ) {
    return false;
  }
  if (
    error instanceof ModelTimeoutError ||
    (error instanceof Error && error.name === 'ModelTimeoutError')
  ) {
    return false;
  }

  if (error && typeof error === 'object') {
    const record = error as {
      status?: unknown;
      statusCode?: unknown;
      response?: { status?: unknown };
    };
    if (
      record.status === 400 ||
      record.statusCode === 400 ||
      record.response?.status === 400
    ) {
      return true;
    }
  }

  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  return /\[400\b|invalid[_ ]argument/i.test(message);
}

/** Per-model cooldowns survive across calls so dead models are skipped cheaply. */
const modelCooldownUntil = new Map<string, number>();
const modelLastError = new Map<string, unknown>();

function setModelCooldown(model: string, ms: number, error: unknown): void {
  const until = Date.now() + ms;
  const existing = modelCooldownUntil.get(model) ?? 0;
  modelCooldownUntil.set(model, Math.max(existing, until));
  modelLastError.set(model, error);
}

/** Per-attempt ceiling for vision calls inside the chain deadline. */
const VISION_MODEL_ATTEMPT_TIMEOUT_MS = 45_000;
const MISSING_MODEL_COOLDOWN_MS = 600_000;

function clampCooldownMs(ms: number, minMs: number, maxMs: number): number {
  return Math.min(maxMs, Math.max(minMs, ms));
}

function providerCooldownMs(
  retryAfterSeconds: number | undefined,
  fallbackMs: number,
  minMs: number,
  maxMs: number
): number {
  const ms =
    typeof retryAfterSeconds === 'number' &&
    Number.isFinite(retryAfterSeconds) &&
    retryAfterSeconds > 0
      ? retryAfterSeconds * 1000
      : fallbackMs;
  return clampCooldownMs(ms, minMs, maxMs);
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
  signal?: AbortSignal
): Promise<T> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;

    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      finish();
    };

    const onAbort = () => settle(() => reject(abortError()));

    if (signal?.aborted) {
      // The SDK request cannot be cancelled, but its late rejection must not
      // surface as an unhandled rejection once we stop waiting for it.
      promise.catch(() => {});
      settle(() => reject(abortError()));
      return;
    }

    timer = setTimeout(() => {
      settle(() => reject(new ModelTimeoutError(label, timeoutMs)));
    }, timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });

    promise.then(
      (value) => settle(() => resolve(value)),
      (error) => settle(() => reject(error))
    );
  });
}

/**
 * Recorre la cadena de modelos hasta que uno responda.
 *
 * La cuota del free tier y la saturación son **por modelo**
 * (`GenerateRequestsPerDayPerProjectPerModel-FreeTier`): agotar `gemini-2.5-flash`
 * no dice nada de `gemini-3.5-flash`. Por eso las dos se resuelven probando el
 * siguiente modelo y no fallando.
 *
 * Antes esto cortaba con `throw` en el primer `ModelOverloadedError` o
 * `QuotaExceededError`, así que tener tres modelos configurados no servía de
 * nada: un 503 en el primero tumbaba la generación entera.
 */
async function runGeminiModelChain(
  gemini: GeminiFailover,
  content: string | Part[],
  timeoutMs: number,
  maxOutputTokens: number | undefined,
  json: boolean,
  options: { signal?: AbortSignal; models?: string[]; attemptTimeoutMs?: number } = {}
): Promise<DeckLlmResult> {
  const { signal } = options;
  const models = options.models ?? geminiModelCandidates();
  const deadlineAt = Date.now() + timeoutMs;
  let lastError: unknown;
  let quotaError: QuotaExceededError | undefined;
  let overloadError: ModelOverloadedError | undefined;
  let timeoutError: ModelTimeoutError | undefined;

  for (const model of models) {
    // Past the deadline no further model is worth trying: each attempt costs
    // up to the remaining budget of a request nobody is waiting for.
    throwIfAborted(signal);

    const cooldownUntil = modelCooldownUntil.get(model) ?? 0;
    if (cooldownUntil > Date.now()) {
      const cachedError = modelLastError.get(model);
      if (cachedError !== undefined) {
        lastError = cachedError;
        if (cachedError instanceof QuotaExceededError) {
          quotaError = quotaError ?? cachedError;
        } else if (cachedError instanceof ModelOverloadedError) {
          overloadError = overloadError ?? cachedError;
        } else if (cachedError instanceof ModelTimeoutError) {
          timeoutError = timeoutError ?? cachedError;
        }
      }
      continue;
    }

    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) {
      timeoutError = timeoutError ?? new ModelTimeoutError('Gemini', timeoutMs);
      break;
    }
    const attemptTimeoutMs = Math.max(
      1,
      Math.min(remaining, options.attemptTimeoutMs ?? remaining)
    );

    const attemptModel = (includeThinkingBudget: boolean, timeoutMsForAttempt: number) =>
      withTimeout(
        gemini.withFailover((client: GoogleGenerativeAI) =>
          client
            .getGenerativeModel({
              model,
              generationConfig: llmGenerationConfig(
                maxOutputTokens,
                json,
                includeThinkingBudget
              ),
            })
            .generateContent(content)
        ),
        timeoutMsForAttempt,
        'Gemini',
        signal
      );

    try {
      let result: GeminiGenerateResult;
      try {
        result = (await attemptModel(true, attemptTimeoutMs)) as GeminiGenerateResult;
      } catch (error) {
        if (!isInvalidArgumentError(error)) throw error;
        console.warn(`[AI] Gemini "${model}" rejected thinkingConfig; retrying without it.`);
        throwIfAborted(signal);
        const remainingAfterReject = deadlineAt - Date.now();
        if (remainingAfterReject <= 0) {
          throw new ModelTimeoutError('Gemini', timeoutMs);
        }
        const retryTimeoutMs = Math.max(
          1,
          Math.min(remainingAfterReject, options.attemptTimeoutMs ?? remainingAfterReject)
        );
        try {
          result = (await attemptModel(false, retryTimeoutMs)) as GeminiGenerateResult;
        } catch (retryError) {
          if (!isInvalidArgumentError(retryError)) throw retryError;
          lastError = retryError;
          console.warn(
            `[AI] Gemini "${model}" rejected the request (invalid argument); trying next model.`
          );
          continue;
        }
      }
      if (model !== models[0]) {
        console.warn(`[AI] Gemini used fallback model "${model}".`);
      }
      // Texto vacío + MAX_TOKENS se deja fallar: el fallback JSON→texto reintenta sin thinking.
      return readGeminiLlmResponse(result);
    } catch (error) {
      lastError = error;
      if (isAbortError(error)) throw error;
      if (error instanceof QuotaExceededError) {
        setModelCooldown(
          model,
          providerCooldownMs(error.retryAfterSeconds, 120_000, 120_000, 600_000),
          error
        );
        quotaError = quotaError ?? error;
        console.warn(`[AI] Gemini "${model}" out of quota; trying next model.`);
        continue;
      }
      if (error instanceof ModelOverloadedError) {
        setModelCooldown(
          model,
          providerCooldownMs(error.retryAfterSeconds, 60_000, 60_000, 180_000),
          error
        );
        overloadError = overloadError ?? error;
        console.warn(`[AI] Gemini "${model}" overloaded; trying next model.`);
        continue;
      }
      if (error instanceof ModelTimeoutError) {
        setModelCooldown(
          model,
          clampCooldownMs(attemptTimeoutMs * 2, 60_000, 180_000),
          error
        );
        timeoutError = timeoutError ?? error;
        console.warn(`[AI] Gemini "${model}" timed out; trying next model.`);
        continue;
      }
      if (error instanceof AppError) {
        throw error;
      }
      if (isGeminiModelNotFoundError(error)) {
        setModelCooldown(model, MISSING_MODEL_COOLDOWN_MS, error);
        console.warn(`[AI] Gemini model "${model}" not found; trying next.`);
        continue;
      }
      const detail =
        error instanceof Error
          ? error.message.replace(/\s+/g, ' ').trim().slice(0, 160)
          : 'unknown error';
      console.warn(`[AI] Gemini "${model}" failed: ${detail}`);
      throw error;
    }
  }

  // Ningún modelo respondió: se informa el motivo más accionable.
  // Cuota gana a saturación porque dice cuándo vuelve a andar (resetAt real).
  if (quotaError) throw quotaError;
  if (overloadError) throw overloadError;
  if (timeoutError) throw timeoutError;
  throw lastError instanceof Error ? lastError : new Error('No Gemini model available.');
}

async function generateWithGeminiDeck(
  gemini: GeminiFailover,
  prompt: string,
  timeoutMs: number,
  maxOutputTokens?: number
): Promise<DeckLlmResult> {
  return runGeminiModelChain(gemini, prompt, timeoutMs, maxOutputTokens, true);
}

async function generateWithGemini(
  gemini: GeminiFailover,
  prompt: string,
  timeoutMs: number,
  maxOutputTokens?: number
): Promise<DeckLlmResult> {
  return runGeminiModelChain(gemini, prompt, timeoutMs, maxOutputTokens, false);
}

async function generateWithGeminiForDeck(
  gemini: GeminiFailover,
  prompt: string,
  timeoutMs: number,
  maxOutputTokens?: number
): Promise<DeckLlmResult> {
  try {
    return await generateWithGeminiDeck(gemini, prompt, timeoutMs, maxOutputTokens);
  } catch (jsonModeErr) {
    if (jsonModeErr instanceof QuotaExceededError || jsonModeErr instanceof ModelOverloadedError) {
      throw jsonModeErr;
    }
    if (jsonModeErr instanceof AppError) {
      throw jsonModeErr;
    }
    console.warn(
      '[AI] Gemini JSON mode failed for deck; retrying plain text.',
      jsonModeErr instanceof Error ? jsonModeErr.message : jsonModeErr
    );
    return generateWithGemini(gemini, prompt, timeoutMs, maxOutputTokens);
  }
}

export type DeckLlmOptions = {
  maxTokens?: number;
};

/**
 * Generación de mazos: solo Gemini (JSON + texto). No usamos Groq aquí: prompts con
 * decenas de miles de caracteres superan ITPM de Qwen en tier on_demand.
 */
export async function generateDeckLlmText(
  gemini: GeminiFailover,
  prompt: string,
  timeoutMs: number,
  options?: DeckLlmOptions
): Promise<DeckLlmResult> {
  return generateWithGeminiForDeck(gemini, prompt, timeoutMs, options?.maxTokens);
}

/**
 * Evaluaciones y otros flujos: Gemini primero, Groq si falla.
 */
export async function generateLlmText(
  gemini: GeminiFailover,
  prompt: string,
  timeoutMs: number
): Promise<string> {
  try {
    const result = await generateWithGemini(gemini, prompt, timeoutMs);
    return result.text;
  } catch (error) {
    if (!isGroqConfigured()) {
      throw error;
    }
    const reason =
      error instanceof QuotaExceededError || error instanceof ModelOverloadedError
        ? 'quota or overload'
        : 'primary provider error';
    console.warn(`[AI] Gemini failed (${reason}); trying Groq fallback.`);
    try {
      return await generateWithGroq(prompt, timeoutMs);
    } catch (groqErr) {
      if (error instanceof QuotaExceededError || error instanceof ModelOverloadedError) {
        throw error;
      }
      throw groqErr;
    }
  }
}

/** Image payload for vision calls; mirrors the exams `ExamImage` shape. */
export type VisionLlmImage = {
  data: Buffer;
  mimeType: string;
};

export type VisionLlmOptions = {
  maxTokens?: number;
  /** Ask Gemini for `application/json`. Defaults to `true`. */
  json?: boolean;
  /** Deadline signal: stops waiting and never starts another model attempt. */
  signal?: AbortSignal;
};

export type VisionJsonResult = {
  value: unknown;
  usage?: DeckLlmUsage;
};

/** Echoed invalid output is capped so the repair turn cannot blow the input budget. */
const MAX_REPAIR_ECHO_CHARS = 6000;

const REPAIR_INSTRUCTION = [
  'Your previous answer was not valid JSON.',
  'Return ONLY the corrected JSON: no prose, no markdown fences, no comments.',
  'Keep the same content and the same field names; fix only the syntax.',
].join(' ');

function visionParts(prompt: string, images: VisionLlmImage[]): Part[] {
  return [
    { text: prompt },
    ...images.map(
      (image): Part => ({
        inlineData: {
          mimeType: image.mimeType,
          data: image.data.toString('base64'),
        },
      })
    ),
  ];
}

/**
 * Vision generation for exam flows: same model chain and key failover as the
 * deck flow, with the images attached as `inlineData`. Groq is never used here
 * (text-only), and thinking stays at budget 0 so the output budget goes to JSON.
 */
export async function generateVisionLlmText(
  gemini: GeminiFailover,
  prompt: string,
  images: VisionLlmImage[],
  timeoutMs: number,
  options?: VisionLlmOptions
): Promise<DeckLlmResult> {
  if (images.length === 0) {
    throw new AppError(
      400,
      'Se necesita al menos una imagen para esta operación.',
      true,
      'AI_NO_IMAGES'
    );
  }

  return runGeminiModelChain(
    gemini,
    visionParts(prompt, images),
    timeoutMs,
    options?.maxTokens,
    options?.json !== false,
    {
      signal: options?.signal,
      models: geminiVisionModelCandidates(),
      attemptTimeoutMs: Math.min(timeoutMs, VISION_MODEL_ATTEMPT_TIMEOUT_MS),
    }
  );
}

/**
 * Parses model JSON, tolerating what Flash actually emits: a bare object/array,
 * one wrapped in a ```json fence, or one preceded/followed by prose.
 */
export function parseModelJson(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced?.[1] ?? trimmed).trim();

  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.search(/[{\[]/);
    const end = Math.max(candidate.lastIndexOf(']'), candidate.lastIndexOf('}'));
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error('Model output is not valid JSON.');
  }
}

/**
 * JSON-mode vision call with exactly one repair turn: when the first answer does
 * not parse, the invalid text is echoed back with a syntax-only instruction.
 * Item-level validation (zod, per-mode shape) stays in the generator adapter.
 */
export async function generateVisionLlmJson(
  gemini: GeminiFailover,
  prompt: string,
  images: VisionLlmImage[],
  timeoutMs: number,
  options?: VisionLlmOptions
): Promise<VisionJsonResult> {
  const first = await generateVisionLlmText(gemini, prompt, images, timeoutMs, options);

  try {
    return { value: parseModelJson(first.text), usage: first.usage };
  } catch (error) {
    console.warn(
      '[AI] Vision JSON invalid; sending one repair turn.',
      error instanceof Error ? error.message : error
    );
  }

  const repairPrompt = [
    prompt,
    '',
    '---',
    REPAIR_INSTRUCTION,
    '',
    'Invalid previous output:',
    first.text.slice(0, MAX_REPAIR_ECHO_CHARS),
  ].join('\n');

  // Past the deadline the repair turn must not start another provider call.
  throwIfAborted(options?.signal);
  const repaired = await generateVisionLlmText(gemini, repairPrompt, images, timeoutMs, options);

  try {
    return { value: parseModelJson(repaired.text), usage: repaired.usage };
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
