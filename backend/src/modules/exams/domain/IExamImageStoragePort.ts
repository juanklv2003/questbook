import { ExamImage } from './ExamImage';

export interface UploadedExamImage {
  /** Cloudinary public id, used to fetch or delete the private asset. */
  publicId: string;
  /** Stored image format, e.g. `jpg`. */
  format: string;
}

export interface FetchedExamImage {
  data: Buffer;
  contentType: string;
}

/**
 * Authenticated (private) image storage. Uploads are only reachable through the
 * owner-checked image route; no public URL is ever returned.
 */
export interface IExamImageStoragePort {
  uploadImage(image: ExamImage): Promise<UploadedExamImage>;
  deleteImage(publicId: string): Promise<void>;
  fetchImage(publicId: string): Promise<FetchedExamImage>;
}
