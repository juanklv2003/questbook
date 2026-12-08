import * as React from 'react';
import { ArrowRight, GraduationCap, Plus, Trash2 } from 'lucide-react';
import { Button } from '../atoms/Button';
import { CreateDeckDrawer } from '../organisms/CreateDeckDrawer';
import { ExamUploader, type ExamUploadInput } from '../organisms/ExamUploader';
import { useExams } from '../../hooks/useExams';
import { useLanguage } from '../../i18n/LanguageContext';

export interface ExamLibraryContainerProps {
  onOpenExam: (examId: string) => void;
}

/**
 * Exam library: the learner's persisted image exams plus the creation drawer.
 * All fetching/state lives in `useExams`; this container only wires props.
 */
export function ExamLibraryContainer({ onOpenExam }: ExamLibraryContainerProps) {
  const { t, locale } = useLanguage();
  const { exams, isLoading, error, isCreating, createProgress, createExam, deleteExam } = useExams();
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const handleCreate = async (input: ExamUploadInput) => {
    setActionError(null);
    const exam = await createExam(input);
    setDrawerOpen(false);
    onOpenExam(exam.id);
  };

  const handleDelete = async (examId: string) => {
    if (!window.confirm(t('exam.deleteConfirm'))) return;
    setActionError(null);
    try {
      await deleteExam(examId);
    } catch {
      setActionError(t('exam.deleteError'));
    }
  };

  const formatDate = (value: string) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString(locale === 'es' ? 'es' : 'en', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  };

  return (
    <section className="flex flex-col gap-6 py-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <GraduationCap className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{t('exam.title')}</h1>
            <p className="mt-1 max-w-xl text-sm leading-relaxed text-muted-foreground">
              {t('exam.subtitle')}
            </p>
          </div>
        </div>
        <Button type="button" onClick={() => setDrawerOpen(true)}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t('exam.create')}
        </Button>
      </header>

      {(error || actionError) && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {actionError ?? error}
        </p>
      )}

      {isLoading ? (
        <p className="py-10 text-center text-sm text-muted-foreground animate-pulse">
          {t('app.loading')}
        </p>
      ) : exams.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed py-14 text-center">
          <GraduationCap className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
          <p className="max-w-sm text-sm text-muted-foreground">{t('exam.empty')}</p>
          <Button type="button" variant="outline" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('exam.create')}
          </Button>
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {exams.map((exam) => (
            <li
              key={exam.id}
              className="flex flex-col gap-3 rounded-2xl border bg-card p-4 text-card-foreground shadow-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <h2 className="line-clamp-2 text-base font-semibold leading-snug">{exam.name}</h2>
                <button
                  type="button"
                  onClick={() => void handleDelete(exam.id)}
                  aria-label={t('exam.delete')}
                  title={t('exam.delete')}
                  className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="rounded-full bg-accent px-2 py-0.5 font-medium text-accent-foreground">
                  {exam.mode === 'written' ? t('exam.modeWritten') : t('exam.modeTest')}
                </span>
                <span>{t('exam.items', { count: exam.itemCount })}</span>
                {exam.skippedCount > 0 && <span>{t('exam.skipped', { count: exam.skippedCount })}</span>}
                <span>{formatDate(exam.createdAt)}</span>
              </div>

              <Button
                type="button"
                variant="outline"
                className="mt-auto justify-between"
                onClick={() => onOpenExam(exam.id)}
              >
                {t('exam.open')}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <CreateDeckDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        disableClose={isCreating}
        title={t('exam.create')}
        description={t('exam.createDesc')}
      >
        <ExamUploader
          onSubmit={handleCreate}
          isCreating={isCreating}
          progress={createProgress}
          error={error}
        />
      </CreateDeckDrawer>
    </section>
  );
}
