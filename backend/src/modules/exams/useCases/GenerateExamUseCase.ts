import { createHash } from 'crypto';
import { env } from '../../../config/env';
import { mapPool } from '../../../core/ai/mapPool';
import { AppError } from '../../../core/errors/AppError';
import { Exam, ExamMode } from '../domain/Exam';
import { ExamImage } from '../domain/ExamImage';
import { GeneratedExamItem } from '../domain/ExamItem';
import { CreateExamItemInput, IExamRepository } from '../domain/IExamRepository';
import { IExamGeneratorPort } from '../domain/IExamGeneratorPort';
import { IExamImageFilterPort } from '../domain/IExamImageFilterPort';
import { IExamImageStoragePort, UploadedExamImage } from '../domain/IExamImageStoragePort';

const NAME_MAX_CHARS = 120;

export interface GenerateExamInput {
  userId: string;
  name: string;
  mode: ExamMode;
  color?: string;
  /** Normalized images in extraction order. */
  images: ExamImage[];
  /** Inputs (e.g. PDF pages) that yielded no eligible image. */
  skippedCount: number;
}

interface PreparedExam {
  /** Images classified as photos, in their original relative order. */
  photos: ExamImage[];
  generated: GeneratedExamItem[];
  /** Images rejected because their content was text, not a photo. */
  rejected: number;
  filterMs: number;
  generateMs: number;
}

function generationFailed(detail?: string): AppError {
  return new AppError(
    502,
    'La IA no pudo generar el examen a partir de las imágenes. Probá de nuevo en unos minutos.',
    true,
    'AI_EXAM_GENERATION_FAILED',
    detail
  );
}

function noPhotos(): AppError {
  return new AppError(
    422,
    'No se encontraron fotos válidas en los archivos. El examen solo usa fotos, no texto. Probá con otros archivos.',
    true,
    'EXAM_NO_ELIGIBLE_IMAGES'
  );
}

/**
 * Deduplicates normalized images by the SHA-256 of their bytes, keeping the
 * first occurrence so the extraction order survives.
 */
function dedupeImages(images: ExamImage[]): { deduped: ExamImage[]; duplicates: number } {
  const seen = new Set<string>();
  const deduped: ExamImage[] = [];

  for (const image of images) {
    const digest = createHash('sha256').update(image.data).digest('hex');
    if (seen.has(digest)) continue;
    seen.add(digest);
    deduped.push(image);
  }

  return { deduped, duplicates: images.length - deduped.length };
}

/** Maps one generated item plus its stored image to the repository row shape. */
function toCreateExamItem(
  generated: GeneratedExamItem,
  stored: UploadedExamImage
): CreateExamItemInput {
  return {
    imagePublicId: stored.publicId,
    imageFormat: stored.format,
    prompt: generated.mode === 'test' ? generated.prompt : null,
    options: generated.mode === 'test' ? generated.options : null,
    correctIndex: generated.mode === 'test' ? generated.correctIndex : null,
    reference: generated.reference,
  };
}

/**
 * Creates a photo-only exam from already-normalized images.
 *
 * Order of operations matters: the photo filter and the AI question generation
 * both run before any private upload, so an AI failure costs no storage and
 * leaves no orphan assets. Every surviving photo then becomes exactly one item;
 * if anything fails after the first upload, the images already stored are
 * deleted best-effort and nothing is persisted.
 */
export class GenerateExamUseCase {
  constructor(
    private readonly repo: IExamRepository,
    private readonly storage: IExamImageStoragePort,
    private readonly generator: IExamGeneratorPort,
    private readonly imageFilter: IExamImageFilterPort
  ) {}

  async execute(input: GenerateExamInput): Promise<Exam> {
    const name = input.name.trim();
    if (name.length < 1 || name.length > NAME_MAX_CHARS) {
      throw new AppError(
        400,
        `El nombre del examen debe tener entre 1 y ${NAME_MAX_CHARS} caracteres.`,
        true,
        'EXAM_INVALID_NAME'
      );
    }

    if (input.images.length === 0) {
      throw new AppError(
        422,
        'No se encontró ninguna imagen válida para generar el examen. El examen solo usa fotos, no texto. Probá con otros archivos.',
        true,
        'EXAM_NO_ELIGIBLE_IMAGES'
      );
    }

    const { deduped, duplicates } = dedupeImages(input.images);

    // The spec requires rejecting an over-limit exam, never silently slicing it.
    if (deduped.length > env.EXAM_MAX_ITEMS) {
      throw new AppError(
        400,
        `El examen supera el máximo de ${env.EXAM_MAX_ITEMS} imágenes. Quitá algunas e intentá de nuevo.`,
        true,
        'EXAM_TOO_MANY_ITEMS'
      );
    }

    // AI first: no wasted private uploads and no orphan assets when it fails.
    const { photos, generated, rejected, filterMs, generateMs } =
      await this.prepareWithinBudget(deduped, input.mode);

    // Defensive: the generator contract is exactly one item per photo.
    if (generated.length !== photos.length) {
      throw generationFailed(
        `generated ${generated.length} item(s) for ${photos.length} photo(s)`
      );
    }

    const uploadedPublicIds: string[] = [];

    try {
      // Uploads run concurrently, so every successful publicId is recorded as
      // soon as it lands: if a later upload fails, the ids already stored are
      // still in the list when the catch block runs cleanup.
      let uploadError: unknown;
      const uploadStartedAt = Date.now();
      const uploads = await mapPool(
        photos,
        env.EXAM_UPLOAD_CONCURRENCY,
        async (photo): Promise<UploadedExamImage | null> => {
          // Stop starting new uploads after the first failure, but let the
          // in-flight ones settle so their ids reach `uploadedPublicIds`.
          if (uploadError !== undefined) return null;
          try {
            const stored = await this.storage.uploadImage(photo);
            uploadedPublicIds.push(stored.publicId);
            return stored;
          } catch (error) {
            uploadError ??= error;
            return null;
          }
        }
      );
      const uploadMs = Date.now() - uploadStartedAt;
      if (uploadError !== undefined) throw uploadError;

      // `mapPool` preserves input order, so `uploads[index]` pairs with
      // `generated[index]` and the item ordinals match `photos` order.
      const items: CreateExamItemInput[] = [];
      for (let index = 0; index < photos.length; index += 1) {
        const stored = uploads[index];
        if (!stored) {
          // Unreachable: a missing upload sets `uploadError` and throws above.
          throw generationFailed(`missing uploaded image for photo ${index}`);
        }
        items.push(toCreateExamItem(generated[index], stored));
      }

      // Duplicates and text-rejected images are reported as skipped, not
      // silently discarded, so the UI can account for every submitted input.
      const skippedCount = input.skippedCount + duplicates + rejected;

      const dbStartedAt = Date.now();
      const exam = await this.repo.create({
        userId: input.userId,
        name,
        mode: input.mode,
        color: input.color ?? 'primary',
        skippedCount,
        items,
      });
      const dbMs = Date.now() - dbStartedAt;

      console.log(
        `[exam-generate] user=${input.userId} mode=${input.mode} items=${items.length} skipped=${skippedCount} deduped=${duplicates} textRejected=${rejected} filterMs=${filterMs} generateMs=${generateMs} uploadMs=${uploadMs} dbMs=${dbMs}`
      );

      return exam;
    } catch (error) {
      await this.cleanupUploads(uploadedPublicIds);
      throw error;
    }
  }

  /**
   * Bounds the whole photo-filter + generation pipeline with a wall-clock budget.
   *
   * On expiry the request answers `503 AI_EXAM_TIMEOUT` and the AbortController
   * stops remaining work: in-flight SDK requests may still finish (the SDK
   * path has no abort), but no new batches, chunks, model attempts or retries
   * are scheduled after the deadline.
   */
  private async prepareWithinBudget(
    images: ExamImage[],
    mode: ExamMode
  ): Promise<PreparedExam> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutError = new AppError(
      503,
      'La generación del examen tardó demasiado. Probá de nuevo en unos minutos.',
      true,
      'AI_EXAM_TIMEOUT'
    );

    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        // Reject first so the client sees the 503, then abort so the losing
        // pipeline stops scheduling new provider work.
        reject(timeoutError);
        controller.abort();
      }, env.AI_EXAM_TOTAL_TIMEOUT_MS);
    });

    try {
      return await Promise.race([this.prepare(images, mode, controller.signal), timeout]);
    } catch (error) {
      // Anything the abort unwinds is the deadline: never surface a raw
      // abort error or a wrapped 502 when the timer already won.
      if (controller.signal.aborted && !(error instanceof AppError)) throw timeoutError;
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Filters out text images before any question is generated or image uploaded. */
  private async prepare(
    images: ExamImage[],
    mode: ExamMode,
    signal: AbortSignal
  ): Promise<PreparedExam> {
    const filterStartedAt = Date.now();
    const { photos, rejected } = await this.imageFilter.filterPhotos(images, signal);
    const filterMs = Date.now() - filterStartedAt;
    if (photos.length === 0) throw noPhotos();

    const generateStartedAt = Date.now();
    const generated = await this.generator.generateItems(photos, mode, signal);
    return {
      photos,
      generated,
      rejected,
      filterMs,
      generateMs: Date.now() - generateStartedAt,
    };
  }

  /** Best-effort compensation: log failures so the original error is never masked. */
  private async cleanupUploads(publicIds: string[]): Promise<void> {
    for (const publicId of publicIds) {
      try {
        await this.storage.deleteImage(publicId);
      } catch (cleanupError) {
        console.error(
          `[exam-generate] failed to delete orphan exam image publicId=${publicId}:`,
          cleanupError
        );
      }
    }
  }
}
