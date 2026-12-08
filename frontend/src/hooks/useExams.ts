import * as React from 'react';
import { isAxiosError } from 'axios';
import apiClient from '../lib/axios';
import { getExamImageMaxMb, loadUploadLimits } from '../lib/uploadConfig';
import type {
  Exam,
  ExamAnswerInput,
  ExamAttempt,
  ExamItem,
  ExamMode,
  GradedItem,
} from '../types';

/** Backend error contract: `{ error, code?, hint? }`. */
function apiErrorMessage(error: unknown, fallback: string): string {
  if (isAxiosError(error)) {
    const data = error.response?.data as { error?: string } | undefined;
    if (data?.error) return data.error;
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export interface CreateExamInput {
  name: string;
  mode: ExamMode;
  images: File[];
  pdfs: File[];
}

/** Library state for the learner's image exams. */
export function useExams() {
  const [exams, setExams] = React.useState<Exam[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [isCreating, setIsCreating] = React.useState(false);
  const [createProgress, setCreateProgress] = React.useState(0);

  const refresh = React.useCallback(async () => {
    setIsLoading(true);
    try {
      const { data } = await apiClient.get<{ exams: Exam[] }>('/exams');
      setExams(data.exams);
      setError(null);
    } catch (requestError) {
      setError(apiErrorMessage(requestError, 'No se pudieron cargar los exámenes.'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const createExam = React.useCallback(async (input: CreateExamInput): Promise<Exam> => {
    setIsCreating(true);
    setCreateProgress(0);
    setError(null);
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
      input.images.forEach((file) => form.append('images', file));
      input.pdfs.forEach((file) => form.append('pdfs', file));

      const { data } = await apiClient.post<{ exam: Exam }>('/exams', form, {
        onUploadProgress: (event) => {
          if (!event.total) return;
          setCreateProgress(Math.round((event.loaded / event.total) * 100));
        },
      });

      setExams((prev) => [data.exam, ...prev]);
      return data.exam;
    } catch (requestError) {
      const message = apiErrorMessage(requestError, 'No se pudo crear el examen.');
      setError(message);
      throw new Error(message, { cause: requestError });
    } finally {
      setIsCreating(false);
      setCreateProgress(0);
    }
  }, []);

  const deleteExam = React.useCallback(async (examId: string) => {
    await apiClient.delete(`/exams/${examId}`);
    setExams((prev) => prev.filter((exam) => exam.id !== examId));
  }, []);

  return { exams, isLoading, error, isCreating, createProgress, refresh, createExam, deleteExam };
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
      setError(apiErrorMessage(requestError, 'No se pudo iniciar el intento.'));
    }
  }, [examId]);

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
        setError(apiErrorMessage(requestError, 'No se pudieron enviar las respuestas.'));
        setPhase('answering');
      }
    },
    [attempt, examId]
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
      setError(apiErrorMessage(requestError, 'No se pudo reintentar el examen.'));
    }
  }, [attempt, examId]);

  return { phase, items, attempt, result, error, submit, retake };
}
