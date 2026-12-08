import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import multer from 'multer';
import { env } from '../../../config/env';
import { examImageMaxBytes } from '../../../config/uploadLimits';

type UploadedFile = Express.Multer.File;

const UPLOAD_TMP_DIR = path.join(os.tmpdir(), 'questbook-exam-uploads');

function ensureUploadDir(): void {
  if (!fs.existsSync(UPLOAD_TMP_DIR)) {
    fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });
  }
}

ensureUploadDir();

const examDiskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    ensureUploadDir();
    cb(null, UPLOAD_TMP_DIR);
  },
  filename: (_req, file, cb) => {
    const suffix = crypto.randomBytes(8).toString('hex');
    const base = path.basename(file.originalname || 'upload').replace(/[^a-zA-Z0-9._-]+/g, '_');
    cb(null, `${Date.now()}-${suffix}-${base}`);
  },
});

/**
 * One upload slot carries both images and PDFs, so the per-file cap is the
 * larger of the two limits; the image cap is enforced again on the bytes.
 */
const examUploadLimits = {
  fileSize: Math.max(env.MAX_PDF_UPLOAD_BYTES, examImageMaxBytes()),
  files: env.EXAM_MAX_ITEMS + 5,
  fields: 8,
  parts: env.EXAM_MAX_ITEMS + 16,
};

export const examUpload = multer({
  storage: examDiskStorage,
  limits: examUploadLimits,
}).fields([
  { name: 'images', maxCount: env.EXAM_MAX_ITEMS },
  { name: 'pdfs', maxCount: 5 },
]);

/** Reads the uploaded bytes from disk (or memory when a test supplies a buffer). */
export async function readUploadedFileBuffer(file: UploadedFile): Promise<Buffer> {
  if (file.buffer && file.buffer.length > 0) return file.buffer;
  if (file.path) return fs.promises.readFile(file.path);
  throw new Error('Upload file missing');
}

/** Removes every temporary upload; called from the controller's finally block. */
export async function deleteUploadedFiles(files: UploadedFile[]): Promise<void> {
  await Promise.all(
    files.filter((file) => file.path).map((file) => fs.promises.unlink(file.path).catch(() => undefined))
  );
}
