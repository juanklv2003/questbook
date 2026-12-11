import * as React from 'react';
import { GraduationCap, Plus } from 'lucide-react';
import { Button } from '../atoms/Button';
import { CreateDeckDrawer } from '../organisms/CreateDeckDrawer';
import { ExamUploader, type ExamUploadInput } from '../organisms/ExamUploader';
import { Bookshelf } from '../molecules/Bookshelf';
import { ExamBookCard } from '../molecules/ExamBookCard';
import { useExams } from '../../hooks/useExams';
import { useLanguage } from '../../i18n/LanguageContext';
import type { Exam } from '../../types';
import { SHELF_COUNT } from '../../lib/shelfUtils';

export interface ExamLibraryContainerProps {
  onOpenExam: (examId: string) => void;
  /** Increment to open the create-exam drawer from outside (e.g. topbar CTA). */
  createSignal?: number;
}

/**
 * Distributes exams across the same three-shelf layout as the deck library,
 * preserving server order (newest first). Empty shelves are part of the look.
 */
function shelfLayout(count: number): { shelves: number; shelfOf: (index: number) => number } {
  const shelves = SHELF_COUNT;
  if (count === 0) return { shelves, shelfOf: () => 0 };
  const perShelf = Math.ceil(count / shelves);
  return {
    shelves,
    shelfOf: (index) => Math.min(shelves - 1, Math.floor(index / perShelf)),
  };
}

/**
 * Exam library: the learner's persisted image exams rendered on the same wooden
 * bookshelf as their decks, plus the creation drawer.
 * All fetching/state lives in `useExams`; this container only wires props.
 */
export function ExamLibraryContainer({ onOpenExam, createSignal = 0 }: ExamLibraryContainerProps) {
  const { t } = useLanguage();
  const { exams, isLoading, error, isCreating, createProgress, createExam, deleteExam } = useExams();
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const prevSignal = React.useRef(createSignal);

  // External trigger (topbar CTA) opens the existing drawer.
  React.useEffect(() => {
    if (createSignal > prevSignal.current) {
      setDrawerOpen(true);
    }
    prevSignal.current = createSignal;
  }, [createSignal]);

  const layout = React.useMemo(() => shelfLayout(exams.length), [exams.length]);

  const handleCreate = async (input: ExamUploadInput) => {
    setActionError(null);
    const exam = await createExam(input);
    setDrawerOpen(false);
    onOpenExam(exam.id);
  };

  const handleDelete = async (exam: Exam) => {
    if (!window.confirm(t('exam.deleteConfirm'))) return;
    setActionError(null);
    try {
      await deleteExam(exam.id);
    } catch {
      setActionError(t('exam.deleteError'));
    }
  };

  return (
    <div className="w-full flex-1 flex flex-col justify-center py-6">
      {(error || actionError) && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {actionError ?? error}
        </div>
      )}

      {isLoading ? (
        <Bookshelf>
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-28 sm:h-44 w-full min-w-0 rounded-lg bg-muted/50 animate-pulse" />
          ))}
        </Bookshelf>
      ) : exams.length > 0 ? (
        <Bookshelf shelves={layout.shelves} shelfOf={layout.shelfOf}>
          {exams.map((exam, index) => (
            <ExamBookCard
              key={exam.id}
              exam={exam}
              shelfIndex={layout.shelfOf(index)}
              shelfCount={layout.shelves}
              onOpen={() => onOpenExam(exam.id)}
              onDelete={() => void handleDelete(exam)}
            />
          ))}
        </Bookshelf>
      ) : (
        <div className="relative">
          <Bookshelf>
            {[
              { h: 'h-32', w: 'w-8', color: 'bg-primary/15', rotate: 'rotate-[-2deg]' },
              { h: 'h-36', w: 'w-6', color: 'bg-primary/10', rotate: 'rotate-[1deg]' },
              { h: 'h-28', w: 'w-7', color: 'bg-primary/12', rotate: 'rotate-[-1deg]' },
            ].map((book, i) => (
              <div key={i} className="flex justify-center">
                <div className={`${book.h} ${book.w} ${book.color} ${book.rotate} rounded-sm`} />
              </div>
            ))}
          </Bookshelf>

          <div className="absolute inset-0 flex flex-col items-center justify-center rounded-xl bg-background/80 backdrop-blur-sm">
            <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-2xl border border-primary/10 bg-primary/5">
              <GraduationCap className="h-10 w-10 text-primary/40" aria-hidden="true" />
            </div>
            <h3 className="mb-2 text-xl font-medium">{t('exam.emptyTitle')}</h3>
            <p className="mb-6 max-w-sm px-4 text-center text-muted-foreground">{t('exam.empty')}</p>
            <Button type="button" onClick={() => setDrawerOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('exam.create')}
            </Button>
          </div>
        </div>
      )}

      <CreateDeckDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        disableClose={isCreating}
        dataTour="exam-drawer-close"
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
    </div>
  );
}
