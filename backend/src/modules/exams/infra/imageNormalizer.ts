import { AppError } from '../../../core/errors/AppError';
import { ExamImage } from '../domain/ExamImage';

/** Longest edge of a normalized exam image, in pixels. */
const MAX_EDGE_PX = 1600;
/** JPEG quality used for normalized exam images. */
const JPEG_QUALITY = 82;

/*
 * `@napi-rs/canvas` is ESM-only while the backend compiles to CommonJS, so it is
 * loaded through `require` (same approach as `decks/infra/questionBankLines.ts`)
 * and typed through the minimal surface actually used here.
 */
interface CanvasImageLike {
  width: number;
  height: number;
}

interface Canvas2DContextLike {
  fillStyle: string;
  imageSmoothingEnabled: boolean;
  imageSmoothingQuality: 'low' | 'medium' | 'high';
  fillRect(x: number, y: number, width: number, height: number): void;
  drawImage(image: CanvasImageLike, dx: number, dy: number, dw: number, dh: number): void;
}

interface CanvasLike {
  getContext(contextType: '2d'): Canvas2DContextLike;
  toBuffer(mime: 'image/jpeg', quality?: number): Buffer;
}

interface CanvasModuleLike {
  createCanvas(width: number, height: number): CanvasLike;
  loadImage(source: Buffer): Promise<CanvasImageLike>;
}

let cachedCanvasModule: CanvasModuleLike | null = null;

function canvasModule(): CanvasModuleLike {
  if (!cachedCanvasModule) {
    cachedCanvasModule = require('@napi-rs/canvas') as CanvasModuleLike;
  }
  return cachedCanvasModule;
}

/** Fits the image inside `maxEdgePx` on its longest edge, never upscaling. */
function fitWithinMaxEdge(
  width: number,
  height: number,
  maxEdgePx: number
): { width: number; height: number } {
  const longestEdge = Math.max(width, height);
  if (longestEdge <= maxEdgePx) {
    return { width, height };
  }

  const ratio = maxEdgePx / longestEdge;
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
  };
}

function renderJpeg(image: CanvasImageLike, maxEdgePx: number, quality: number): ExamImage {
  const canvas = canvasModule();
  const { width, height } = fitWithinMaxEdge(image.width, image.height, maxEdgePx);
  const surface = canvas.createCanvas(width, height);
  const context = surface.getContext('2d');

  // JPEG has no alpha: paint white first so transparent PNG/WEBP areas do not
  // come out black.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, width, height);

  return {
    data: surface.toBuffer('image/jpeg', quality),
    mimeType: 'image/jpeg',
  };
}

/**
 * Normalizes an accepted exam image to JPEG (longest edge <= 1600px, quality 82).
 *
 * This bounds vision tokens and strips EXIF orientation quirks, and every
 * downstream port (`IExamImageStoragePort`, `IExamGeneratorPort`,
 * `IExamGraderPort`) receives JPEG bytes as documented on `ExamImage`.
 */
export async function normalizeExamImage(bytes: Buffer): Promise<ExamImage> {
  const canvas = canvasModule();

  let image: CanvasImageLike;
  try {
    image = await canvas.loadImage(bytes);
  } catch {
    throw new AppError(400, 'No se pudo leer la imagen. Verificá que el archivo no esté dañado.');
  }

  return renderJpeg(image, MAX_EDGE_PX, JPEG_QUALITY);
}

/**
 * Downscales an already-normalized exam image to a smaller JPEG (longest edge
 * <= `maxEdgePx`, never upscaling) for the vision-filter thumbnails.
 */
export async function downscaleExamImage(
  image: ExamImage,
  maxEdgePx: number,
  quality: number
): Promise<ExamImage> {
  const canvas = canvasModule();

  let decoded: CanvasImageLike;
  try {
    decoded = await canvas.loadImage(image.data);
  } catch {
    throw new Error('No se pudo decodificar la imagen para generar la miniatura.');
  }

  return renderJpeg(decoded, maxEdgePx, quality);
}
