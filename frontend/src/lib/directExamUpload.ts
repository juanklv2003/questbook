import axios from 'axios';
import type { Exam } from '../types';

export type ExamDirectUploadTokenResponse = {
  token: string;
  uploadUrl: string;
  expiresInSeconds: number;
};

/**
 * Vercel aborts a proxied request (`rewrites` to an external host) after 120s
 * with its own error, and an exam is built from a PDF in one long request:
 * PDF extraction (240s cap), AI generation (600s default budget, up to 1200s) and the private
 * uploads. Posting straight to Render has no such cap, so the client waits for
 * the backend to answer instead of the proxy cutting it off.
 */
const EXTRACT_TIMEOUT_MS = 240_000;
const AI_BUDGET_MS = 1_200_000;
const UPLOAD_SLACK_MS = 120_000;

/** Client timeout for the direct upload: every backend stage plus transfer slack. */
export function examDirectUploadTimeoutMs(totalBytes: number): number {
  const transferMs = Math.ceil(totalBytes / (512 * 1024)) * 5_000;
  return EXTRACT_TIMEOUT_MS + AI_BUDGET_MS + UPLOAD_SLACK_MS + transferMs;
}

/** POSTs the multipart exam to the API host directly, authenticated by a Bearer token. */
export async function createExamDirectly(
  uploadUrl: string,
  token: string,
  form: FormData,
  totalBytes: number,
  onProgress?: (percent: number) => void
): Promise<Exam> {
  const response = await axios.post<{ exam: Exam }>(uploadUrl, form, {
    headers: { Authorization: `Bearer ${token}` },
    withCredentials: false,
    timeout: examDirectUploadTimeoutMs(totalBytes),
    onUploadProgress: (event) => {
      if (!onProgress || !event.total) return;
      onProgress(Math.round((event.loaded * 100) / event.total));
    },
  });

  return response.data.exam;
}
