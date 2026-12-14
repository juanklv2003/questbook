import { env } from '../../../config/env';
import { AppError } from '../../../core/errors/AppError';
import { Exam } from '../domain/Exam';
import { ExamItem } from '../domain/ExamItem';
import { IExamRepository } from '../domain/IExamRepository';
import { IExamGraderPort } from '../domain/IExamGraderPort';
import { IExamAttemptRepository, ExamAttemptRecord } from '../domain/IExamAttemptRepository';
import { IExamImageStoragePort } from '../domain/IExamImageStoragePort';

/** One answer as sent by the client, one per item in ordinal order. */
export interface AttemptAnswerInput {
  selectedIndex: number | null;
  text: string | null;
}

/** Input from the controller when a learner submits answers for an attempt. */
export interface SubmitAttemptInput {
  examId: string;
  attemptId: string;
  userId: string;
  answers: AttemptAnswerInput[];
}

/** Per-item grading result persisted inside the attempt. */
export interface GradedItem {
  ordinal: number;
  score: number;
  feedback: string;
  nuance: string | null;
  improvements: string[];
}

/** Result of starting a new attempt. */
export interface StartAttemptResult {
  attempt: ExamAttemptRecord;
  items: ExamItem[];
}

/** Result of reviewing an attempt. */
export interface AttemptReviewResult {
  attempt: ExamAttemptRecord;
  items: ExamItem[];
  perItem: GradedItem[];
}

/** Outcome of the grading + persistence pipeline. */
export interface SubmitAttemptResult {
  attempt: ExamAttemptRecord;
  perItem: GradedItem[];
  score: number;
  maxScore: number;
}

const MAX_SCORE = 100;

function examNotFound(): AppError {
  return new AppError(
    404,
    'No se encontró el examen o no tienes permiso para acceder a él.',
    true,
    'EXAM_NOT_FOUND'
  );
}

function attemptNotFound(): AppError {
  return new AppError(
    404,
    'No se encontró el intento o no tienes permiso para acceder a él.',
    true,
    'EXAM_ATTEMPT_NOT_FOUND'
  );
}

/** Exam use cases: listing, starting attempts, submitting answers, reviewing and retaking. */
export class ExamUseCases {
  constructor(
    private readonly repo: IExamRepository,
    private readonly grader: IExamGraderPort,
    private readonly attemptRepo: IExamAttemptRepository,
    private readonly storage: IExamImageStoragePort
  ) {}

  /** Lists the learner's exams, newest first. */
  async listExams(userId: string): Promise<Exam[]> {
    return this.repo.findAllByUser(userId);
  }

  /** Owner-scoped exam plus its items, ordered by ordinal. */
  async getExamForUser(examId: string, userId: string): Promise<{ exam: Exam; items: ExamItem[] }> {
    const exam = await this.repo.findByIdForUser(examId, userId);
    if (!exam) throw examNotFound();
    const items = await this.repo.findItems(examId);
    return { exam, items };
  }

  /** Owner-scoped item read, used by the image streaming route. */
  async getOwnedItem(examId: string, itemId: string, userId: string): Promise<ExamItem> {
    const exam = await this.repo.findByIdForUser(examId, userId);
    if (!exam) throw examNotFound();
    const item = await this.repo.findItemById(itemId);
    if (!item || item.examId !== examId) {
      throw new AppError(404, 'No se encontró el ítem del examen.', true, 'EXAM_ITEM_NOT_FOUND');
    }
    return item;
  }

  /** Starts a new in-progress attempt and returns it with the items to render. */
  async startAttempt(examId: string, userId: string): Promise<StartAttemptResult> {
    const exam = await this.repo.findByIdForUser(examId, userId);
    if (!exam) throw examNotFound();

    const items = await this.repo.findItems(examId);
    const attempt = await this.attemptRepo.createAttempt({
      userId,
      examId,
      status: 'in_progress',
      answers: [],
      startedAt: new Date().toISOString(),
    });

    return { attempt, items };
  }

  /**
   * Grades every answer of an in-progress attempt and submits it in place.
   *
   * The attempt is never duplicated: `submitAttempt` only updates a row that is
   * still `in_progress` and owned by the caller. Answers are validated before
   * any grading runs, so a bad payload leaves the attempt untouched.
   */
  async submitAttempt(input: SubmitAttemptInput): Promise<SubmitAttemptResult> {
    const { examId, attemptId, userId, answers } = input;

    const exam = await this.repo.findByIdForUser(examId, userId);
    if (!exam) throw examNotFound();

    const attempt = await this.attemptRepo.findAttemptById(attemptId, userId);
    if (!attempt || attempt.examId !== examId) throw attemptNotFound();
    if (attempt.status !== 'in_progress') {
      throw new AppError(400, 'Este intento ya fue enviado.', true, 'EXAM_ATTEMPT_ALREADY_SUBMITTED');
    }

    const items = await this.repo.findItems(examId);
    if (answers.length !== items.length) {
      throw new AppError(
        400,
        `La cantidad de respuestas (${answers.length}) no coincide con la cantidad de ítems del examen (${items.length}).`,
        true,
        'EXAM_ANSWER_COUNT_MISMATCH'
      );
    }

    this.validateAnswers(items, answers);

    const perItem: GradedItem[] = [];
    for (const item of items) {
      const answer = answers[item.ordinal];

      if (item.mode === 'written') {
        const result = await this.grader.gradeWritten({
          // The heuristic grader only reads the reference and the answer text.
          image: { data: Buffer.alloc(0), mimeType: 'image/jpeg' },
          reference: item.reference,
          answer: answer.text,
        });
        perItem.push({ ordinal: item.ordinal, ...result });
      } else if (item.mode === 'name') {
        const result = await this.grader.gradeName(item.reference, answer.text);
        perItem.push({ ordinal: item.ordinal, ...result });
      } else {
        const result = await this.grader.gradeTest(item.correctIndex, answer.selectedIndex);
        perItem.push({ ordinal: item.ordinal, ...result });
      }
    }

    const score = this.averageScore(perItem);
    const submitted = await this.attemptRepo.submitAttempt({
      attemptId,
      userId,
      answers,
      perItemGraded: perItem,
      score,
      maxScore: MAX_SCORE,
      finishedAt: new Date().toISOString(),
    });
    if (!submitted) throw attemptNotFound();

    return { attempt: submitted, perItem, score, maxScore: MAX_SCORE };
  }

  /** Owner-scoped review of a submitted attempt: items, keys and per-item grades. */
  async getAttemptReview(attemptId: string, userId: string): Promise<AttemptReviewResult> {
    const attempt = await this.attemptRepo.findAttemptById(attemptId, userId);
    if (!attempt) throw attemptNotFound();

    const items = await this.repo.findItems(attempt.examId);
    const perItem: GradedItem[] = Array.isArray(attempt.perItemGraded)
      ? (attempt.perItemGraded as GradedItem[])
      : [];

    return { attempt, items, perItem };
  }

  /** Attempt history for one exam (owner-scoped). */
  async listAttempts(examId: string, userId: string) {
    const exam = await this.repo.findByIdForUser(examId, userId);
    if (!exam) throw examNotFound();
    return this.attemptRepo.findAttemptsByUser(userId, examId);
  }

  /** Starts a fresh attempt on the same exam, keeping the previous one in history. */
  async retakeAttempt(attemptId: string, userId: string): Promise<StartAttemptResult> {
    const prior = await this.attemptRepo.findAttemptById(attemptId, userId);
    if (!prior) throw attemptNotFound();
    return this.startAttempt(prior.examId, userId);
  }

  /** Deletes an owned exam and releases its private images best-effort. */
  async deleteExam(examId: string, userId: string): Promise<void> {
    const publicIds = await this.repo.deleteForUser(examId, userId);
    if (publicIds === null) throw examNotFound();

    for (const publicId of publicIds) {
      try {
        await this.storage.deleteImage(publicId);
      } catch (error) {
        console.error(`[exam-delete] failed to delete image publicId=${publicId}:`, error);
      }
    }
  }

  /** Rejects out-of-bounds answers before any grading or persistence runs. */
  private validateAnswers(items: ExamItem[], answers: AttemptAnswerInput[]): void {
    const maxChars = env.EXAM_ANSWER_MAX_CHARS;

    for (const item of items) {
      const answer = answers[item.ordinal];
      if (!answer) {
        throw new AppError(
          400,
          `Falta la respuesta del ítem ${item.ordinal + 1}.`,
          true,
          'EXAM_ANSWER_MISSING'
        );
      }

      if (item.mode === 'written' || item.mode === 'name') {
        const text = answer.text ?? '';
        if (text.length > maxChars) {
          throw new AppError(
            400,
            `La respuesta del ítem ${item.ordinal + 1} supera el máximo de ${maxChars} caracteres.`,
            true,
            'EXAM_ANSWER_TOO_LONG'
          );
        }
        continue;
      }

      const optionCount = item.options?.length ?? 0;
      if (answer.selectedIndex === null) continue;
      if (
        !Number.isInteger(answer.selectedIndex) ||
        answer.selectedIndex < 0 ||
        answer.selectedIndex >= optionCount
      ) {
        throw new AppError(
          400,
          `La opción elegida en el ítem ${item.ordinal + 1} no existe.`,
          true,
          'EXAM_ANSWER_INVALID_OPTION'
        );
      }
    }
  }

  /** Overall result is the mean of the per-item scores, rounded. */
  private averageScore(perItem: GradedItem[]): number {
    if (perItem.length === 0) return 0;
    const total = perItem.reduce((sum, item) => sum + item.score, 0);
    return Math.round(total / perItem.length);
  }
}
