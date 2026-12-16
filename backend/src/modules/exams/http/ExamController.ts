import { Request, Response } from 'express';
import { z } from 'zod';
import { env } from '../../../config/env';
import { mapPool } from '../../../core/ai/mapPool';
import { AppError } from '../../../core/errors/AppError';
import { examModeSchema } from '../domain/Exam';
import { parseExamColor } from '../domain/examColor';
import { Exam } from '../domain/Exam';
import { ExamItem } from '../domain/ExamItem';
import { GenerateExamUseCase } from '../useCases/GenerateExamUseCase';
import { ExamUseCases, SubmitAttemptInput } from '../useCases/ExamUseCases';
import { IExamImageStoragePort } from '../domain/IExamImageStoragePort';
import { IPdfImageExtractorPort } from '../domain/IPdfImageExtractorPort';
import { ITokenServicePort } from '../../auth/domain/ITokenServicePort';
import { normalizeExamImage } from '../infra/imageNormalizer';
import { validateExamImage } from '../infra/magicBytes';
import type { ExamImage } from '../domain/ExamImage';
import { deleteUploadedFiles, readUploadedFileBuffer } from './examUpload';

type UploadedFile = Express.Multer.File;

const createExamBodySchema = z.object({
  name: z.string().trim().min(1, 'El nombre del examen es requerido.').max(120),
  mode: examModeSchema,
  color: z.string().trim().max(32).optional(),
});

const submitBodySchema = z.object({
  answers: z
    .array(
      z.object({
        selectedIndex: z.number().int().nullable(),
        text: z.string().nullable(),
      })
    )
    .min(1),
});

function examDto(exam: Exam) {
  return {
    id: exam.id,
    name: exam.name,
    mode: exam.mode,
    color: exam.color ?? null,
    itemCount: exam.itemCount,
    skippedCount: exam.skippedCount,
    createdAt:
      exam.createdAt instanceof Date ? exam.createdAt.toISOString() : String(exam.createdAt),
  };
}

/**
 * Pre-submit items never expose `reference` or `correctIndex`: those are the
 * answer keys and only the review route reveals them.
 */
function itemDto(examId: string, item: ExamItem, reveal: boolean) {
  return {
    id: item.id,
    ordinal: item.ordinal,
    mode: item.mode,
    prompt: item.prompt,
    options: item.options,
    imageUrl: `/api/v1/exams/${examId}/items/${item.id}/image`,
    ...(reveal ? { reference: item.reference, correctIndex: item.correctIndex } : {}),
  };
}

function attemptDto(attempt: {
  id: string;
  examId: string;
  status: string;
  score: number | null;
  maxScore: number | null;
  startedAt: string;
  finishedAt: string | null;
}) {
  return {
    id: attempt.id,
    examId: attempt.examId,
    status: attempt.status,
    score: attempt.score,
    maxScore: attempt.maxScore,
    startedAt: attempt.startedAt,
    finishedAt: attempt.finishedAt,
  };
}

function uploadedFiles(req: Request): UploadedFile[] {
  const files = req.files as Record<string, UploadedFile[]> | undefined;
  if (!files) return [];
  return [...(files.images ?? []), ...(files.pdfs ?? [])];
}

/** Express 5 types params as `string | string[]`; this route set never uses arrays. */
function param(req: Request, name: string): string {
  const value = (req.params as Record<string, string | string[] | undefined>)[name];
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

export class ExamController {
  constructor(
    private readonly generateExamUseCase: GenerateExamUseCase,
    private readonly examUseCases: ExamUseCases,
    private readonly storage: IExamImageStoragePort,
    private readonly pdfExtractor: IPdfImageExtractorPort,
    private readonly tokenService: ITokenServicePort
  ) {}

  /**
   * Short-lived JWT so the browser can POST the multipart exam straight to
   * Render. Vercel caps proxied requests (`rewrites` to an external host) at
   * 120s, and creating an exam from a PDF takes longer than that on the free
   * plan: without this the proxy aborts with its own 502 and nothing is saved.
   */
  createDirectUploadToken = async (req: Request, res: Response): Promise<void> => {
    const user = req.user;
    if (!user?.userId || !user.email) throw new AppError(401, 'No autenticado.');

    if (!env.API_PUBLIC_BASE_URL) {
      throw new AppError(
        503,
        'La creación directa de exámenes no está configurada en el servidor (API_PUBLIC_BASE_URL).'
      );
    }

    const expiresInSeconds = 900;
    const token = this.tokenService.generateToken(
      { userId: user.userId, email: user.email },
      `${expiresInSeconds}s`
    );

    res.status(200).json({
      token,
      uploadUrl: `${env.API_PUBLIC_BASE_URL}/exams`,
      expiresInSeconds,
    });
  };

  /** POST /exams — multipart: images[], pdfs[], name, mode. */
  create = async (req: Request, res: Response): Promise<void> => {
    const userId = req.user?.userId;
    if (!userId) throw new AppError(401, 'No autenticado.');

    const files = req.files as Record<string, UploadedFile[]> | undefined;
    const imageFiles = files?.images ?? [];
    const pdfFiles = files?.pdfs ?? [];
    const allFiles = uploadedFiles(req);

    try {
      const parsed = createExamBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message ?? 'Datos del examen inválidos.');
      }

      if (imageFiles.length === 0 && pdfFiles.length === 0) {
        throw new AppError(422, 'Subí al menos una imagen o un PDF para crear el examen.');
      }

      // Normalization is CPU-bound (canvas decode/encode), so it runs in a
      // bounded pool. `mapPool` preserves input order, which keeps uploaded
      // images before PDF images and keeps each document's pages in order.
      const normalizeStartedAt = Date.now();
      const normalizedFiles = await mapPool(
        imageFiles,
        env.EXAM_NORMALIZE_CONCURRENCY,
        async (file) => {
          const bytes = await readUploadedFileBuffer(file);
          validateExamImage(bytes);
          return normalizeExamImage(bytes);
        }
      );
      const normalizeMs = Date.now() - normalizeStartedAt;

      const pdfStartedAt = Date.now();
      const extractedPdfs = await mapPool(
        pdfFiles,
        env.EXAM_PDF_CONCURRENCY,
        async (file) => this.pdfExtractor.extractImages(await readUploadedFileBuffer(file))
      );

      // Flattening keeps document order and page order; normalizing the flat
      // list keeps one shared concurrency bound across every PDF.
      const pdfImageBytes = extractedPdfs.flatMap((extracted) =>
        extracted.images.map((image) => image.data)
      );
      // PDF-extracted images were already filtered by magic bytes; the
      // normalizer still bounds size and strips EXIF orientation.
      const normalizedPdfImages = await mapPool(
        pdfImageBytes,
        env.EXAM_NORMALIZE_CONCURRENCY,
        (data) => normalizeExamImage(data)
      );
      const pdfMs = Date.now() - pdfStartedAt;

      const images: ExamImage[] = [...normalizedFiles, ...normalizedPdfImages];
      const skippedCount = extractedPdfs.reduce((total, extracted) => total + extracted.skipped, 0);

      console.log(
        `[exam-normalize] files=${imageFiles.length} pdfImages=${normalizedPdfImages.length} normalizeMs=${normalizeMs} pdfMs=${pdfMs}`
      );

      const exam = await this.generateExamUseCase.execute({
        userId,
        name: parsed.data.name,
        mode: parsed.data.mode,
        color: parseExamColor(parsed.data.color),
        images,
        skippedCount,
      });

      res.status(201).json({ exam: examDto(exam) });
    } finally {
      await deleteUploadedFiles(allFiles);
    }
  };

  /** GET /exams */
  list = async (req: Request, res: Response): Promise<void> => {
    const userId = req.user?.userId;
    if (!userId) throw new AppError(401, 'No autenticado.');

    const exams = await this.examUseCases.listExams(userId);
    res.status(200).json({ exams: exams.map(examDto) });
  };

  /** GET /exams/:examId */
  getOne = async (req: Request, res: Response): Promise<void> => {
    const userId = req.user?.userId;
    if (!userId) throw new AppError(401, 'No autenticado.');

    const { exam, items } = await this.examUseCases.getExamForUser(param(req, 'examId'), userId);
    res.status(200).json({
      exam: examDto(exam),
      items: items.map((item) => itemDto(exam.id, item, false)),
    });
  };

  /** GET /exams/:examId/items/:itemId/image — owner-checked private stream. */
  streamImage = async (req: Request, res: Response): Promise<void> => {
    const userId = req.user?.userId;
    if (!userId) throw new AppError(401, 'No autenticado.');

    const item = await this.examUseCases.getOwnedItem(param(req, 'examId'), param(req, 'itemId'), userId);
    const image = await this.storage.fetchImage(item.imagePublicId);

    res.setHeader('Content-Type', image.contentType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Length', String(image.data.length));
    res.status(200).send(image.data);
  };

  /** POST /exams/:examId/attempts */
  startAttempt = async (req: Request, res: Response): Promise<void> => {
    const userId = req.user?.userId;
    if (!userId) throw new AppError(401, 'No autenticado.');

    const { attempt, items } = await this.examUseCases.startAttempt(param(req, 'examId'), userId);
    res.status(201).json({
      attempt: attemptDto(attempt),
      items: items.map((item) => itemDto(param(req, 'examId'), item, false)),
    });
  };

  /** POST /exams/:examId/attempts/:attemptId/submit */
  submitAttempt = async (req: Request, res: Response): Promise<void> => {
    const userId = req.user?.userId;
    if (!userId) throw new AppError(401, 'No autenticado.');

    const parsed = submitBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, parsed.error.issues[0]?.message ?? 'Respuestas inválidas.');
    }

    const input: SubmitAttemptInput = {
      examId: param(req, 'examId'),
      attemptId: param(req, 'attemptId'),
      userId,
      answers: parsed.data.answers,
    };

    const result = await this.examUseCases.submitAttempt(input);
    const items = await this.examUseCases.getExamForUser(param(req, 'examId'), userId);

    res.status(200).json({
      attempt: attemptDto(result.attempt),
      perItem: result.perItem,
      score: result.score,
      maxScore: result.maxScore,
      answers: result.attempt.answers,
      items: items.items.map((item) => itemDto(param(req, 'examId'), item, true)),
    });
  };

  /** GET /exams/:examId/attempts/:attemptId */
  getAttempt = async (req: Request, res: Response): Promise<void> => {
    const userId = req.user?.userId;
    if (!userId) throw new AppError(401, 'No autenticado.');

    const { attempt, items, perItem } = await this.examUseCases.getAttemptReview(
      param(req, 'attemptId'),
      userId
    );

    res.status(200).json({
      attempt: attemptDto(attempt),
      perItem,
      answers: attempt.answers,
      items: items.map((item) => itemDto(attempt.examId, item, true)),
    });
  };

  /** GET /exams/:examId/attempts */
  listAttempts = async (req: Request, res: Response): Promise<void> => {
    const userId = req.user?.userId;
    if (!userId) throw new AppError(401, 'No autenticado.');

    const attempts = await this.examUseCases.listAttempts(param(req, 'examId'), userId);
    res.status(200).json({ attempts: attempts.map(attemptDto) });
  };

  /** POST /exams/:examId/attempts/:attemptId/retake */
  retakeAttempt = async (req: Request, res: Response): Promise<void> => {
    const userId = req.user?.userId;
    if (!userId) throw new AppError(401, 'No autenticado.');

    const { attempt, items } = await this.examUseCases.retakeAttempt(
      param(req, 'attemptId'),
      userId
    );
    res.status(201).json({
      attempt: attemptDto(attempt),
      items: items.map((item) => itemDto(attempt.examId, item, false)),
    });
  };

  /** DELETE /exams/:examId */
  deleteExam = async (req: Request, res: Response): Promise<void> => {
    const userId = req.user?.userId;
    if (!userId) throw new AppError(401, 'No autenticado.');

    await this.examUseCases.deleteExam(param(req, 'examId'), userId);
    res.status(204).send();
  };
}
