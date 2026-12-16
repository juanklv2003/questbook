import * as React from 'react';
import apiClient from '../lib/axios';
import { getApiErrorMessage } from '../lib/apiErrorMessage';
import { parseOverloaded, parseQuotaExceeded } from '../lib/quota';
import {
  createExamDirectly,
  type ExamDirectUploadTokenResponse,
} from '../lib/directExamUpload';
import { getExamImageMaxMb, loadUploadLimits } from '../lib/uploadConfig';
import { useLanguage } from '../i18n/LanguageContext';
import type {
  Exam,
  ExamAnswerInput,
  ExamAttempt,
  ExamItem,
  ExamMode,
  GradedItem,
  QuotaExceededInfo,
} from '../types';

export interface CreateExamInput {
  name: string;
  mode: ExamMode;
  images: File[];
  pdfs: File[];
  color: string;
}

/**
 * Mints the short-lived token for the direct upload. A 503 means the server has
 * no public API base URL (local dev), so the caller falls back to the proxied
 * route instead of failing.
 */
async function requestDirectUploadToken(): Promise<ExamDirectUploadTokenResponse | null> {
  try {
    const { data } = await apiClient.post<ExamDirectUploadTokenResponse>(
      '/exams/direct-upload-token'
    );
    return data?.token && data?.uploadUrl ? data : null;
  } catch {
    return null;
  }
}

/** Direct to Render when possible; the proxy path only serves local/dev setups. */
async function submitExam(
  form: FormData,
  totalBytes: number,
  onProgress: (percent: number) => void
): Promise<Exam> {
  const direct = await requestDirectUploadToken();
  if (direct) {
    return createExamDirectly(direct.uploadUrl, direct.token, form, totalBytes, onProgress);
  }

  const { data } = await apiClient.post<{ exam: Exam }>('/exams', form, {
    onUploadProgress: (event) => {
      if (!event.total) return;
      onProgress(Math.round((event.loaded / event.total) * 100));
    },
  });
  return data.exam;
}

/** Library state for the learner's image exams. */
export function useExams() {
  const { t } = useLanguage();
  const [exams, setExams] = React.useState<Exam[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [isCreating, setIsCreating] = React.useState(false);
  const [createProgress, setCreateProgress] = React.useState(0);
  const [quotaExceeded, setQuotaExceeded] = React.useState<QuotaExceededInfo | null>(null);
  const [overloaded, setOverloaded] = React.useState<QuotaExceededInfo | null>(null);

  const refresh = React.useCallback(async () => {
    setIsLoading(true);
    try {
      const { data } = await apiClient.get<{ exams: Exam[] }>('/exams');
      setExams(data.exams);
      setError(null);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, t, 'examLoad'));
    } finally {
      setIsLoading(false);
    }
  }, [t]);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const createExam = React.useCallback(async (input: CreateExamInput): Promise<Exam> => {
    setIsCreating(true);
    setCreateProgress(0);
    setError(null);
    setQuotaExceeded(null);
    setOverloaded(null);
    try {
      await loadUploadLimits();
      const maxImageBytes = getExamImageMaxMb() * 1024 * 1024;
      const oversized = input.images.find((file) => file.size > maxImageBytes);
      if (oversized) {
        throw new Error(
          `La imagen "${oversized.name}" supera el máximo de ${getExamImageMaxMb()} MB.`
        );
      }

      const form = new FormData();
      form.append('name', input.name.trim());
      form.append('mode', input.mode);
      form.append('color', input.color);
      input.images.forEach((file) => form.append('images', file));
      input.pdfs.forEach((file) => form.append('pdfs', file));

      const totalBytes = [...input.images, ...input.pdfs].reduce(
        (sum, file) => sum + file.size,
        0
      );
      const exam = await submitExam(form, totalBytes, setCreateProgress);

      setExams((prev) => [exam, ...prev]);
      return exam;
    } catch (requestError) {
      const quota = parseQuotaExceeded(requestError);
      if (quota) {
        setQuotaExceeded(quota);
      } else {
        const overload = parseOverloaded(requestError);
        if (overload) setOverloaded(overload);
      }
      const message = getApiErrorMessage(requestError, t, 'examCreate');
      setError(message);
      throw new Error(message, { cause: requestError });
    } finally {
      setIsCreating(false);
      setCreateProgress(0);
    }
  }, [t]);

  const deleteExam = React.useCallback(async (examId: string) => {
    await apiClient.delete(`/exams/${examId}`);
    setExams((prev) => prev.filter((exam) => exam.id !== examId));
  }, []);

  const clearQuota = React.useCallback(() => {
    setQuotaExceeded(null);
    setOverloaded(null);
    setError(null);
  }, []);

  return {
    exams,
    isLoading,
    error,
    isCreating,
    createProgress,
    quotaExceeded,
    overloaded,
    clearQuota,
    refresh,
    createExam,
    deleteExam,
  };
}

export interface ExamSubmissionResult {
  attempt: ExamAttempt;
  perItem: GradedItem[];
  score: number;
  maxScore: number;
  answers: ExamAnswerInput[];
  items: ExamItem[];
}

type SessionPhase = 'loading' | 'answering' | 'submitting' | 'review';

/** One attempt of one exam: start, submit, review and retake. */
export function useExamSession(examId: string) {
  const { t } = useLanguage();
  const [phase, setPhase] = React.useState<SessionPhase>('loading');
  const [items, setItems] = React.useState<ExamItem[]>([]);
  const [attempt, setAttempt] = React.useState<ExamAttempt | null>(null);
  const [result, setResult] = React.useState<ExamSubmissionResult | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const start = React.useCallback(async () => {
    setPhase('loading');
    setError(null);
    try {
      const { data } = await apiClient.post<{ attempt: ExamAttempt; items: ExamItem[] }>(
        `/exams/${examId}/attempts`
      );
      setAttempt(data.attempt);
      setItems(data.items);
      setResult(null);
      setPhase('answering');
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, t, 'examSession'));
    }
  }, [examId, t]);

  React.useEffect(() => {
    void start();
  }, [start]);

  const submit = React.useCallback(
    async (answers: ExamAnswerInput[]) => {
      if (!attempt) return;
      setPhase('submitting');
      setError(null);
      try {
        const { data } = await apiClient.post<ExamSubmissionResult>(
          `/exams/${examId}/attempts/${attempt.id}/submit`,
          { answers }
        );
        setResult(data);
        setAttempt(data.attempt);
        setItems(data.items);
        setPhase('review');
      } catch (requestError) {
        setError(getApiErrorMessage(requestError, t, 'examSubmit'));
        setPhase('answering');
      }
    },
    [attempt, examId, t]
  );

  const retake = React.useCallback(async () => {
    if (!attempt) return;
    setPhase('loading');
    setError(null);
    try {
      const { data } = await apiClient.post<{ attempt: ExamAttempt; items: ExamItem[] }>(
        `/exams/${examId}/attempts/${attempt.id}/retake`
      );
      setAttempt(data.attempt);
      setItems(data.items);
      setResult(null);
      setPhase('answering');
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, t, 'examSession'));
    }
  }, [attempt, examId, t]);

  return { phase, items, attempt, result, error, submit, retake };
}
