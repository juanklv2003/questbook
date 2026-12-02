import fs from 'fs/promises';
import { parentPort, workerData } from 'worker_threads';
import { PDFParse } from 'pdf-parse';
import { examMaxPdfPages } from '../config/uploadLimits';
import type { QuestionBankLine } from '../modules/decks/domain/questionBank';

type WorkerResult = {
  text?: string;
  totalCharacters?: number;
  lines?: QuestionBankLine[];
  images?: Array<{ data: Uint8Array; mimeType: string }>;
  skipped?: number;
  error?: string;
};

type WorkerMode = 'text' | 'questionBank' | 'images';

function workerMode(): WorkerMode {
  if (workerData.mode === 'images') return 'images';
  return workerData.mode === 'questionBank' ? 'questionBank' : 'text';
}

/** Page cap for image extraction (the client always sends its configured value). */
function maxPages(): number {
  const raw = workerData.maxPages as number | undefined;
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0
    ? Math.floor(raw)
    : examMaxPdfPages();
}

/** Tope de caracteres que se devuelven por IPC (0/ausente = sin tope). */
function maxChars(): number {
  const raw = workerData.maxChars as number | undefined;
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0
    ? Math.floor(raw)
    : Number.MAX_SAFE_INTEGER;
}

/**
 * Bytes del PDF sin copias: el `workerData` ya es un clon propio del worker, así
 * que pasar el Buffer/Uint8Array directo a pdf-parse (que se queda con la
 * propiedad del array) evita duplicar hasta 100 MB en RAM.
 */
async function loadPdfBytes(): Promise<Uint8Array> {
  const filePath = workerData.filePath as string | undefined;
  if (filePath) {
    return fs.readFile(filePath);
  }

  const raw = workerData.buffer as Uint8Array | ArrayBuffer | { type?: string } | undefined;
  if (raw instanceof Uint8Array) {
    return raw;
  }
  if (raw instanceof ArrayBuffer) {
    return new Uint8Array(raw);
  }
  if (raw && typeof raw === 'object' && 'type' in raw && raw.type === 'Buffer') {
    return Buffer.from(raw as never);
  }
  throw new Error('Invalid PDF buffer');
}

/**
 * Modo banco de preguntas: devuelve líneas visuales con la marca de subrayado.
 *
 * Se importa en caliente porque arrastra `pdfjs-dist` y `@napi-rs/canvas`
 * (binario nativo): la extracción de texto normal no debe pagar esa carga.
 */
async function extractQuestionBank(bytes: Uint8Array): Promise<WorkerResult> {
  const { readQuestionBankLines } = await import('../modules/decks/infra/questionBankLines');
  const lines = await readQuestionBankLines(bytes);
  return {
    lines,
    totalCharacters: lines.reduce((total, line) => total + line.text.length, 0),
  };
}

/**
 * Modo imágenes: figuras embebidas y páginas escaneadas (sin texto) renderizadas.
 *
 * Igual que el modo banco de preguntas, se importa en caliente porque arrastra
 * pdfjs y el canvas nativo, que la extracción de texto normal no debe pagar.
 */
async function extractImages(bytes: Uint8Array): Promise<WorkerResult> {
  const { extractPdfImages } = await import('../modules/exams/infra/pdfImages');
  const result = await extractPdfImages(bytes, maxPages());
  return {
    // `data` is a Buffer inside the worker; the Uint8Array clone keeps the IPC
    // payload as a plain typed array instead of a Buffer subclass.
    images: result.images.map((image) => ({
      data: new Uint8Array(image.data),
      mimeType: image.mimeType,
    })),
    skipped: result.skipped,
  };
}

async function extractText(bytes: Uint8Array): Promise<WorkerResult> {
  const parser = new PDFParse({ data: bytes });
  const result = await parser.getText();
  // Se recorta acá, dentro del worker: el texto completo de un PDF largo
  // (2-3M de caracteres) no se clona por el canal de mensajes para que el
  // proceso principal lo tire con un `slice`.
  const full = (result?.text || '').trim();
  const cap = maxChars();
  const text = full.length > cap ? full.slice(0, cap) : full;
  return { text, totalCharacters: full.length };
}

(async () => {
  try {
    const bytes = await loadPdfBytes();
    const mode = workerMode();
    let out: WorkerResult;
    if (mode === 'questionBank') {
      out = await extractQuestionBank(bytes);
    } else if (mode === 'images') {
      out = await extractImages(bytes);
    } else {
      out = await extractText(bytes);
    }
    parentPort?.postMessage(out);
  } catch (error) {
    const out: WorkerResult = { error: error instanceof Error ? error.message : String(error) };
    parentPort?.postMessage(out);
  }
})();
