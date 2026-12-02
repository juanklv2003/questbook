import { randomUUID } from 'crypto';
import { v2 as cloudinary } from 'cloudinary';
import { env } from '../../../config/env';
import { AppError } from '../../../core/errors/AppError';
import { ExamImage } from '../domain/ExamImage';
import {
  FetchedExamImage,
  IExamImageStoragePort,
  UploadedExamImage,
} from '../domain/IExamImageStoragePort';

/** Dedicated folder so exam images never mix with deck PDFs. */
const EXAM_IMAGE_FOLDER = 'questbook/exams';

/** Exam images are normalized to JPEG before upload, so the stored format is fixed. */
const STORED_FORMAT = 'jpg';

/** Signed delivery URLs are short-lived: they are only used for an immediate server-side fetch. */
const SIGNED_URL_TTL_SECONDS = 300;

/** Guard the private download against a stalled CDN response. */
const FETCH_TIMEOUT_MS = 30_000;

cloudinary.config({
  cloud_name: env.CLOUDINARY_CLOUD_NAME,
  api_key: env.CLOUDINARY_API_KEY,
  api_secret: env.CLOUDINARY_API_SECRET,
});

function uploadFailed(): AppError {
  return new AppError(
    502,
    'No se pudo guardar la imagen del examen en el almacenamiento. Probá de nuevo en unos minutos.',
    true,
    'EXAM_IMAGE_UPLOAD_FAILED'
  );
}

function deleteFailed(): AppError {
  return new AppError(
    502,
    'No se pudo liberar la imagen del examen en el almacenamiento. Probá de nuevo en unos minutos.',
    true,
    'EXAM_IMAGE_DELETE_FAILED'
  );
}

/**
 * Cloudinary adapter for private exam images.
 *
 * Assets are uploaded as `resource_type: image` with delivery `type:
 * authenticated`, so no public URL ever exists. Reads go through a signed
 * private download URL built by the SDK (never a hand-rolled signature) and are
 * only requested by the owner-checked image route.
 */
export class CloudinaryExamImageStorage implements IExamImageStoragePort {
  async uploadImage(image: ExamImage): Promise<UploadedExamImage> {
    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          resource_type: 'image',
          type: 'authenticated',
          public_id: `${EXAM_IMAGE_FOLDER}/${randomUUID()}`,
          format: STORED_FORMAT,
        },
        (error, result) => {
          if (error) {
            console.error('[exam-image-storage] Cloudinary upload failed:', error);
            return reject(uploadFailed());
          }
          if (!result) {
            console.error('[exam-image-storage] Cloudinary upload returned no result.');
            return reject(uploadFailed());
          }
          resolve({ publicId: result.public_id, format: STORED_FORMAT });
        }
      );

      uploadStream.end(image.data);
    });
  }

  async fetchImage(publicId: string): Promise<FetchedExamImage> {
    const url = cloudinary.utils.private_download_url(publicId, STORED_FORMAT, {
      resource_type: 'image',
      type: 'authenticated',
      expires_at: Math.round(Date.now() / 1000) + SIGNED_URL_TTL_SECONDS,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const response = await fetch(url, { signal: controller.signal });
      if (response.status === 404) {
        throw new AppError(
          404,
          'La imagen del examen no está disponible.',
          true,
          'EXAM_IMAGE_NOT_FOUND'
        );
      }
      if (!response.ok) {
        console.error(
          `[exam-image-storage] private download failed with status ${response.status} for publicId=${publicId}`
        );
        throw new AppError(
          502,
          'No se pudo leer la imagen del examen desde el almacenamiento. Probá de nuevo en unos minutos.',
          true,
          'EXAM_IMAGE_FETCH_FAILED'
        );
      }

      const arrayBuffer = await response.arrayBuffer();
      return {
        data: Buffer.from(arrayBuffer),
        contentType: response.headers.get('content-type') ?? 'image/jpeg',
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      console.error(`[exam-image-storage] private download failed for publicId=${publicId}:`, error);
      throw new AppError(
        502,
        'No se pudo leer la imagen del examen desde el almacenamiento. Probá de nuevo en unos minutos.',
        true,
        'EXAM_IMAGE_FETCH_FAILED'
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async deleteImage(publicId: string): Promise<void> {
    try {
      const result = await new Promise<string>((resolve, reject) => {
        cloudinary.uploader.destroy(
          publicId,
          { resource_type: 'image', type: 'authenticated', invalidate: true },
          (error, destroyResult) => {
            if (error) return reject(error);
            resolve((destroyResult?.result as string) ?? 'ok');
          }
        );
      });

      // Deleting an already-deleted (or never-created) asset is a no-op success.
      if (result === 'not found') {
        return;
      }
    } catch (error) {
      console.error(`[exam-image-storage] Cloudinary destroy failed for publicId=${publicId}:`, error);
      throw deleteFailed();
    }
  }
}
