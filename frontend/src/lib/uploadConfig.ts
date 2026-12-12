import apiClient from './axios';
import {
  setDeckGenerationBackendBudgetMs,
  setDeckGenerationClientTimeoutMs,
} from './deckGenerationTimeouts';

const DEFAULT_MAX_PDF_BYTES = 100 * 1024 * 1024;
const DEFAULT_CLOUDINARY_MAX_BYTES = 10 * 1024 * 1024;
/** Mínimo de la barra al crear un libro. Un /health viejo con 500k no puede bajarlo. */
const DEFAULT_DECK_SOURCE_TEXT_CAP = 1_000_000;

/** Defaults mirror the backend clamps in `config/env.ts`. */
const DEFAULT_EXAM_MAX_ITEMS = 150;
const DEFAULT_EXAM_IMAGE_MAX_MB = 8;
const DEFAULT_EXAM_MAX_PDF_PAGES = 200;
const DEFAULT_EXAM_ANSWER_MAX_CHARS = 2000;

let maxPdfBytes = DEFAULT_MAX_PDF_BYTES;
let cloudinaryMaxPdfBytes = DEFAULT_CLOUDINARY_MAX_BYTES;
let deckSourceTextCap = DEFAULT_DECK_SOURCE_TEXT_CAP;
let directUploadUrl: string | undefined;
let examMaxItems = DEFAULT_EXAM_MAX_ITEMS;
let examImageMaxMb = DEFAULT_EXAM_IMAGE_MAX_MB;
let examMaxPdfPages = DEFAULT_EXAM_MAX_PDF_PAGES;
let examAnswerMaxChars = DEFAULT_EXAM_ANSWER_MAX_CHARS;
let loaded = false;

type HealthUpload = {
  maxPdfBytes?: number;
  maxPdfMb?: number;
  deckSourceTextCap?: number;
  cloudinaryMaxPdfBytes?: number;
  cloudinaryMaxPdfMb?: number;
  directUploadBaseUrl?: string;
};

type HealthAi = {
  deckGenerationClientTimeoutMs?: number;
  deckGenerationTotalTimeoutMs?: number;
};

type HealthExams = {
  maxItems?: number;
  imageMaxMb?: number;
  maxPdfPages?: number;
  answerMaxChars?: number;
};

export async function loadUploadLimits(): Promise<number> {
  if (loaded) return maxPdfBytes;
  try {
    const { data } = await apiClient.get<{ upload?: HealthUpload; ai?: HealthAi; exams?: HealthExams }>('/health');
    if (typeof data.upload?.maxPdfBytes === 'number' && data.upload.maxPdfBytes > 0) {
      maxPdfBytes = data.upload.maxPdfBytes;
    }
    if (typeof data.upload?.deckSourceTextCap === 'number' && data.upload.deckSourceTextCap > 0) {
      deckSourceTextCap = Math.max(DEFAULT_DECK_SOURCE_TEXT_CAP, data.upload.deckSourceTextCap);
    }
    if (typeof data.upload?.cloudinaryMaxPdfBytes === 'number' && data.upload.cloudinaryMaxPdfBytes > 0) {
      cloudinaryMaxPdfBytes = data.upload.cloudinaryMaxPdfBytes;
    }
    if (typeof data.upload?.directUploadBaseUrl === 'string' && data.upload.directUploadBaseUrl.length > 0) {
      directUploadUrl = data.upload.directUploadBaseUrl;
    }
    if (typeof data.ai?.deckGenerationClientTimeoutMs === 'number') {
      setDeckGenerationClientTimeoutMs(data.ai.deckGenerationClientTimeoutMs);
    }
    if (typeof data.ai?.deckGenerationTotalTimeoutMs === 'number') {
      setDeckGenerationBackendBudgetMs(data.ai.deckGenerationTotalTimeoutMs);
    }
    if (typeof data.exams?.maxItems === 'number' && data.exams.maxItems > 0) {
      examMaxItems = data.exams.maxItems;
    }
    if (typeof data.exams?.imageMaxMb === 'number' && data.exams.imageMaxMb > 0) {
      examImageMaxMb = data.exams.imageMaxMb;
    }
    if (typeof data.exams?.maxPdfPages === 'number' && data.exams.maxPdfPages > 0) {
      examMaxPdfPages = data.exams.maxPdfPages;
    }
    if (typeof data.exams?.answerMaxChars === 'number' && data.exams.answerMaxChars > 0) {
      examAnswerMaxChars = data.exams.answerMaxChars;
    }
  } catch {
    // Keep defaults aligned with backend
  }
  loaded = true;
  return maxPdfBytes;
}

export function getMaxPdfBytes(): number {
  return maxPdfBytes;
}

export function getCloudinaryMaxPdfBytes(): number {
  return cloudinaryMaxPdfBytes;
}

export function getDirectUploadUrl(): string | undefined {
  return directUploadUrl;
}

export function formatMaxPdfMb(): number {
  return Math.round(maxPdfBytes / (1024 * 1024));
}

export function formatCloudinaryMaxPdfMb(): number {
  return Math.round(cloudinaryMaxPdfBytes / (1024 * 1024));
}

export function getDeckSourceTextCap(): number {
  return deckSourceTextCap;
}

export function getExamMaxItems(): number {
  return examMaxItems;
}

export function getExamImageMaxMb(): number {
  return examImageMaxMb;
}

export function getExamMaxPdfPages(): number {
  return examMaxPdfPages;
}

export function getExamAnswerMaxChars(): number {
  return examAnswerMaxChars;
}

export function formatCharCount(n: number): string {
  if (n >= 1_000_000) {
    const millions = n / 1_000_000;
    return `${Number.isInteger(millions) ? String(millions) : millions.toFixed(1)}M`;
  }
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  return n.toLocaleString();
}
