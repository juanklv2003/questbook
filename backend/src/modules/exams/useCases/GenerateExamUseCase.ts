import { createHash } from 'crypto';
import { env } from '../../../config/env';
import { AppError } from '../../../core/errors/AppError';
import { Exam, ExamMode } from '../domain/Exam';
import { ExamImage } from '../domain/ExamImage';
import { GeneratedExamItem } from '../domain/ExamItem';
import { CreateExamItemInput, IExamRepository } from '../domain/IExamRepository';
import { IExamGeneratorPort } from '../domain/IExamGeneratorPort';
import { IExamImageStoragePort, UploadedExamImage } from '../domain/IExamImageStoragePort';

const NAME_MAX_CHARS = 120;

export interface GenerateExamInput {
  userId: string;
  name: string;
  mode: ExamMode;
  /** Normalized images in extraction order. */
  images: ExamImage[];
  /** Inputs (e.g. PDF pages) that yielded no eligible image. */
  skippedCount: number;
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
 * Creates an image exam from already-normalized images.
 *
 * Order of operations matters: the AI runs before any private upload, so a
 * generation failure costs no storage and leaves no orphan assets. Every image
 * then becomes exactly one item; if anything fails after the first upload, the
 * images already stored are deleted best-effort and nothing is persisted.
 */
export class GenerateExamUseCase {
  constructor(
    private readonly repo: IExamRepository,
    private readonly storage: IExamImageStoragePort,
    private readonly generator: IExamGeneratorPort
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
        'No se encontró ninguna imagen válida para generar el examen. Probá con otros archivos.',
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
    const generated = await this.generateWithinBudget(deduped, input.mode);

    // Defensive: the generator contract is exactly one item per image.
    if (generated.length !== deduped.length) {
      throw generationFailed(
        `generated ${generated.length} item(s) for ${deduped.length} image(s)`
      );
    }

    const uploadedPublicIds: string[] = [];

    try {
      const items: CreateExamItemInput[] = [];
      for (let index = 0; index < deduped.length; index += 1) {
        const stored = await this.storage.uploadImage(deduped[index]);
        uploadedPublicIds.push(stored.publicId);
        items.push(toCreateExamItem(generated[index], stored));
      }

      // Duplicates are reported as skipped, not silently discarded, so the UI
      // can account for every submitted input.
      const skippedCount = input.skippedCount + duplicates;

      const exam = await this.repo.create({
        userId: input.userId,
        name,
        mode: input.mode,
        skippedCount,
        items,
      });

      console.log(
        `[exam-generate] user=${input.userId} mode=${input.mode} items=${items.length} skipped=${skippedCount} deduped=${duplicates}`
      );

      return exam;
    } catch (error) {
      await this.cleanupUploads(uploadedPublicIds);
      throw error;
    }
  }

  /**
   * Bounds the whole generation with a wall-clock budget.
   *
   * The losing generator promise cannot be cancelled — the vision SDK path has
   * no AbortController — so the timer only bounds how long this request waits,
   * not the provider work already in flight.
   */
  private async generateWithinBudget(
    images: ExamImage[],
    mode: ExamMode
  ): Promise<GeneratedExamItem[]> {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(
          new AppError(
            503,
            'La generación del examen tardó demasiado. Probá de nuevo en unos minutos.',
            true,
            'AI_EXAM_TIMEOUT'
          )
        );
      }, env.AI_EXAM_TOTAL_TIMEOUT_MS);
    });

    try {
      return await Promise.race([this.generator.generateItems(images, mode), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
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
