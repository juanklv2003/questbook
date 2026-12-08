import { AppError } from '../../../core/errors/AppError';
import { Exam, ExamMode } from '../domain/Exam';
import { ExamItem } from '../domain/ExamItem';
import { IExamRepository } from '../domain/IExamRepository';
import { IExamGraderPort } from '../domain/IExamGraderPort';
import { ExamImage } from '../domain/ExamImage';
import { IExamAttemptRepository } from '../domain/IExamAttemptRepository';

/** Input from the controller when a learner submits answers for an exam attempt. */
export interface SubmitAttemptInput {
  examId: string;
  userId: string;
  answers: Array<{ selectedIndex: number | null; text: string | null }>;
}

/** Result of starting a new attempt. */
export interface StartAttemptResult {
  attemptId: string;
  exam: Exam;
  status: 'in_progress';
  startedAt: string;
}

/** Result of reviewing an attempt. */
export interface AttemptReviewResult {
  attempt: { id: string; examId: string; userId: string; status: string; startedAt: string; perItemGraded: any[] };
  perItem: Array<{ score: number; feedback: string; nuance: string | null; improvements: string[] }>;
}

/** Input for listing history. */
export interface ListAttemptsInput {
  userId: string;
  examId?: string;
}

/** Result listing attempts. */
export interface AttemptListResult {
  attempts: Array<{ id: string; examId: string; userId: string; status: string; startedAt: string }>;
}

/** Input for retaking an attempt. */
export interface RetakeAttemptInput {
  attemptId: string;
  userId: string;
}

/** Outcome of the grading + persistence pipeline. */
export interface AttemptResult {
  attempt: { id: string; examId: string; userId: string; status: string; startedAt: string; perItemGraded: any[] };
  perItem: Array<{ score: number; feedback: string; nuance: string | null; improvements: string[] }>;
}

/** Exam use cases: starting attempts, submitting answers, reviewing, listing, retaking. */
export class ExamUseCases {
  constructor(
    private readonly repo: IExamRepository,
    private readonly grader: IExamGraderPort,
    private readonly attemptRepo: IExamAttemptRepository
  ) {}

  /** Start a new exam attempt with status in_progress. */
  async startAttempt(examId: string, userId: string): Promise<{ attemptId: string; exam: Exam; status: 'in_progress'; startedAt: string }> {
    const exam = await this.repo.findByIdForUser(examId, userId);
    if (!exam) {
      throw new AppError(404, 'No se encontró el examen o no tienes permiso para acceder a él.', true, 'EXAM_NOT_FOUND');
    }
    const now = new Date().toISOString();
    const attemptResult = await this.attemptRepo.createAttempt({
      userId, examId, status: 'in_progress', answers: [], startedAt: now,
    });
    return { attemptId: attemptResult.id, exam, status: 'in_progress', startedAt: now };
  }

  /** Submit answers into an in-progress attempt, grade them, and persist. */
  async submitAttempt(input: SubmitAttemptInput): Promise<{ attemptId: string; perItem: Array<{ score: number; feedback: string; nuance: string | null; improvements: string[] }> }> {
    const { examId, userId, answers } = input;

    // Validate exam exists and is owned
    const exam = await this.repo.findByIdForUser(examId, userId);
    if (!exam) {
      throw new AppError(404, 'No se encontró el examen o no tienes permiso para acceder a él.', true, 'EXAM_NOT_FOUND');
    }

    // Load items to know how many answers we expect and their modes
    const items = await this.repo.findItems(examId);
    if (answers.length !== items.length) {
      throw new AppError(400, 'La cantidad de respuestas no coincide con la cantidad de ítems del examen.', true, 'ANSWER_COUNT_MISMATCH');
    }

    // Grade each item using the grader port (pure heuristic, no model calls)
    const perItem: Array<{ ordinal: number; score: number; feedback: string; nuance: string | null; improvements: string[] }> = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const ans = answers[i];
      if (item.mode === 'written') {
        const writtenInput = { image: {} as ExamImage, reference: item.reference, answer: ans.text };
        const result = await this.grader.gradeWritten(writtenInput);
        perItem.push({ ordinal: item.ordinal, score: result.score, feedback: result.feedback, nuance: result.nuance, improvements: result.improvements });
      } else {
        // test mode
        const result = await this.grader.gradeTest(item.correctIndex, ans.selectedIndex);
        perItem.push({ ordinal: item.ordinal, score: result.score, feedback: result.feedback, nuance: result.nuance, improvements: result.improvements });
      }
    }

    // Persist the attempt with all answers and per-item grades
    const now = new Date().toISOString();
    const attemptResult = await this.attemptRepo.saveAttempt({
      examId, userId, status: 'submitted', answers, startedAt: now, perItemGraded: perItem,
    });

    return { attemptId: attemptResult.id, perItem };
  }

  /** Retrieve a review of a completed attempt. */
  async getAttemptReview(input: { attemptId: string; userId: string }): Promise<{ attempt: { id: string; examId: string; userId: string; status: string; startedAt: string; perItemGraded: any[] }; perItem: Array<{ score: number; feedback: string; nuance: string | null; improvements: string[] }> }> {
    const { attemptId, userId } = input;
    const attempt = await this.attemptRepo.findAttemptById(attemptId, userId);
    if (!attempt) {
      throw new AppError(404, 'No se encontró el intento o no tienes permiso para verlo.', true, 'ATTempt_NOT_FOUND');
    }
    const perItem = attempt.perItemGraded || [];
    return { attempt, perItem };
  }

  /** List all attempts for a user (optionally filtered by exam). */
  async listAttempts(input: { userId: string; examId?: string }): Promise<{ attempts: Array<{ id: string; examId: string; userId: string; status: string; startedAt: string }> }> {
    const { userId, examId } = input;
    const attempts = await this.attemptRepo.findAttemptsByUser(userId, examId);
    return { attempts };
  }

  /** Retake a previous submitted attempt. */
  async retakeAttempt(input: { attemptId: string; userId: string }): Promise<{ attemptId: string; exam: Exam; status: 'in_progress'; startedAt: string }> {
    const { attemptId, userId } = input;
    const prior = await this.attemptRepo.findAttemptById(attemptId, userId);
    if (!prior) {
      throw new AppError(404, 'No se encontró el intento anterior.', true, 'ATTempt_NOT_FOUND');
    }
    if (prior.status !== 'submitted') {
      throw new AppError(400, 'No se puede reanudar un intento que no ha sido enviado.', true, 'ATTEMPT_NOT_SUBMITTED');
    }
    return this.startAttempt(attemptId, userId);
  }
}