import * as React from 'react';
import { FileText, ImagePlus, Loader2 } from 'lucide-react';
import { Button } from '../atoms/Button';
import { DeckColorPicker } from '../molecules/DeckColorPicker';
import { QuotaCountdownAlert } from '../molecules/QuotaCountdownAlert';
import { useDeckSavedColors } from '../../hooks/useDeckSavedColors';
import { useLanguage } from '../../i18n/LanguageContext';
import type { QuotaExceededInfo } from '../../types';
import { getExamMaxItems } from '../../lib/uploadConfig';
import type { ExamMode } from '../../types';

export interface ExamUploadInput {
  name: string;
  mode: ExamMode;
  images: File[];
  pdfs: File[];
  color: string;
}

/** Same ceiling the server enforces on `name` (zod `.max(120)`). */
const NAME_MAX_CHARS = 120;

/**
 * Title derived from the first PDF's file name, used when the input is empty:
 * `Histologia_2-tejidos.pdf` → `Histologia 2 tejidos`.
 */
function nameFromPdf(file: File): string {
  return file.name
    .replace(/\.[^/.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NAME_MAX_CHARS)
    .trim();
}

export interface ExamUploaderProps {
  onSubmit: (input: ExamUploadInput) => Promise<void>;
  isCreating: boolean;
  progress: number;
  error: string | null;
  quotaExceeded?: QuotaExceededInfo | null;
  overloaded?: QuotaExceededInfo | null;
  onAcknowledgeQuota?: () => void;
}

/**
 * Creation form for an image exam: name, color, immutable mode and the source
 * files (photos and/or PDFs). Files are validated again on the server, which
 * owns the final magic-byte, size and item-count checks.
 */
export function ExamUploader({
  onSubmit,
  isCreating,
  progress,
  error,
  quotaExceeded = null,
  overloaded = null,
  onAcknowledgeQuota,
}: ExamUploaderProps) {
  const { t } = useLanguage();
  const [name, setName] = React.useState('');
  const [color, setColor] = React.useState<string>('primary');
  const [mode, setMode] = React.useState<ExamMode>('name');
  const [images, setImages] = React.useState<File[]>([]);
  const [pdfs, setPdfs] = React.useState<File[]>([]);
  const [localError, setLocalError] = React.useState<string | null>(null);
  const { savedColors, saveColor, removeColor } = useDeckSavedColors();

  const imagesRef = React.useRef<HTMLInputElement>(null);
  const pdfsRef = React.useRef<HTMLInputElement>(null);

  const maxItems = getExamMaxItems();
  const totalFiles = images.length + pdfs.length;
  const firstPdf = pdfs[0];
  // The title is optional only when a PDF can supply one; images alone need a name.
  const derivedName = firstPdf ? nameFromPdf(firstPdf) : '';
  const canSubmit =
    !isCreating && totalFiles > 0 && (name.trim().length > 0 || derivedName.length > 0);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLocalError(null);

    if (totalFiles === 0) {
      setLocalError(t('exam.noFiles'));
      return;
    }

    const resolvedName = name.trim() || derivedName;
    if (!resolvedName) {
      setLocalError(t('exam.nameRequired'));
      return;
    }

    try {
      await onSubmit({ name: resolvedName, mode, images, pdfs, color });
      setName('');
      setColor('primary');
      setImages([]);
      setPdfs([]);
      if (imagesRef.current) imagesRef.current.value = '';
      if (pdfsRef.current) pdfsRef.current.value = '';
    } catch {
      // The hook surfaces the message through `error`; keep the form filled.
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">{t('exam.name')}</span>
        <input
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={t('exam.namePlaceholder')}
          maxLength={120}
          data-autofocus
          aria-describedby={name.trim().length === 0 && derivedName ? 'exam-name-hint' : undefined}
          className="h-10 rounded-lg border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        />
        {name.trim().length === 0 && derivedName ? (
          <span id="exam-name-hint" className="text-xs text-muted-foreground">
            {t('exam.nameFromPdfHint', { name: derivedName })}
          </span>
        ) : null}
      </label>

      <div className="flex flex-col gap-2">
        <span id="exam-color-label" className="text-sm font-medium">
          {t('up.color')}
        </span>
        <DeckColorPicker
          value={color}
          onChange={setColor}
          labelId="exam-color-label"
          disabled={isCreating}
          savedColors={savedColors}
          onSaveColor={saveColor}
          onRemoveColor={removeColor}
        />
      </div>

      <fieldset className="flex flex-col gap-2 no-scrollbar">
        <legend className="text-sm font-medium">{t('exam.mode')}</legend>
        {(['written', 'test', 'name'] as const).map((option) => (
          <label
            key={option}
            className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${
              mode === option ? 'border-primary bg-accent/40' : 'hover:bg-accent/20'
            }`}
          >
            <input
              type="radio"
              name="exam-mode"
              value={option}
              checked={mode === option}
              onChange={() => setMode(option)}
              className="mt-1"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-sm font-medium">
                {option === 'written'
                  ? t('exam.modeWritten')
                  : option === 'name'
                    ? t('exam.modeName')
                    : t('exam.modeTest')}
              </span>
              <span className="text-xs leading-relaxed text-muted-foreground">
                {option === 'written'
                  ? t('exam.modeWrittenDesc')
                  : option === 'name'
                    ? t('exam.modeNameDesc')
                    : t('exam.modeTestDesc')}
              </span>
            </span>
          </label>
        ))}
      </fieldset>

      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span>{t('exam.selectedImages', { count: images.length })}</span>
        <span>{t('exam.selectedPdfs', { count: pdfs.length })}</span>
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t('exam.images')}</span>
          <input
            ref={imagesRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            onChange={(event) => setImages(Array.from(event.target.files ?? []))}
            className="hidden"
            id="exam-images-input"
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => imagesRef.current?.click()}
            disabled={isCreating}
            className="justify-start gap-2"
          >
            <ImagePlus className="h-4 w-4" aria-hidden="true" />
            {t('exam.pickImages')}
          </Button>
          <p className="text-muted-foreground">
            {t('exam.selectedImages', { count: images.length })}
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t('exam.pdfs')}</span>
          <input
            ref={pdfsRef}
            type="file"
            accept="application/pdf"
            multiple
            onChange={(event) => setPdfs(Array.from(event.target.files ?? []))}
            className="hidden"
            id="exam-pdfs-input"
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => pdfsRef.current?.click()}
            disabled={isCreating}
            className="justify-start gap-2"
          >
            <FileText className="h-4 w-4" aria-hidden="true" />
            {t('exam.pickPdfs')}
          </Button>
          <p className="text-muted-foreground">
            {t('exam.selectedPdfs', { count: pdfs.length })}
          </p>
        </div>

        <p className="text-xs text-muted-foreground">
          {t('exam.maxItems', { count: maxItems })}
        </p>
      </div>

      {(quotaExceeded ?? overloaded) && onAcknowledgeQuota ? (
        <QuotaCountdownAlert
          quota={(quotaExceeded ?? overloaded)!}
          onAcknowledge={onAcknowledgeQuota}
          actionKey="generate"
          variant={quotaExceeded ? 'quota' : 'overloaded'}
        />
      ) : null}

      {(localError || error) && !(quotaExceeded ?? overloaded) && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {localError ?? error}
        </p>
      )}

      {isCreating && (
        <div className="flex flex-col gap-1">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${Math.max(5, progress)}%` }}
            />
          </div>
          {/* Espaciado entre rueda y texto - estilo biblioteca */}
          <p className="text-xs text-muted-foreground mt-1">{t('exam.creating')}</p>
        </div>
      )}

      <Button type="submit" disabled={!canSubmit}>
        {isCreating ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : null}
        {isCreating ? t('exam.creating') : t('exam.createCta')}
      </Button>
    </form>
  );
}