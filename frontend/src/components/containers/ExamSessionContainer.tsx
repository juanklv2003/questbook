import { ArrowLeft } from 'lucide-react';
import { Button } from '../atoms/Button';
import { ExamPlayer } from '../organisms/ExamPlayer';
import { ExamReview } from '../organisms/ExamReview';
import { useExamSession } from '../../hooks/useExams';
import { useLanguage } from '../../i18n/LanguageContext';
import { getExamAnswerMaxChars } from '../../lib/uploadConfig';

export interface ExamSessionContainerProps {
  examId: string;
  onBack: () => void;
}

/**
 * One exam attempt: starts on mount, plays the items, submits for grading and
 * shows the per-item review. Retake starts a fresh attempt without touching the
 * stored exam or the prior attempt.
 */
export function ExamSessionContainer({ examId, onBack }: ExamSessionContainerProps) {
  const { t } = useLanguage();
  const { phase, items, result, error, submit, retake } = useExamSession(examId);
  const maxAnswerChars = getExamAnswerMaxChars();

  return (
    <section className="flex flex-col gap-5 py-6">
      <div className="flex items-center justify-between gap-3">
        <Button type="button" variant="ghost" onClick={onBack} className="-ml-2">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {t('exam.backToLibrary')}
        </Button>
        <h1 className="text-lg font-semibold tracking-tight">{t('exam.sessionTitle')}</h1>
      </div>

      {phase === 'loading' && !error && (
        <p className="py-16 text-center text-sm text-muted-foreground animate-pulse">
          {t('exam.starting')}
        </p>
      )}

      {items.length === 0 && error && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      {(phase === 'answering' || phase === 'submitting') && items.length > 0 && (
        <ExamPlayer
          items={items}
          onSubmit={submit}
          isSubmitting={phase === 'submitting'}
          error={error}
          maxAnswerChars={maxAnswerChars}
        />
      )}

      {phase === 'review' && result && (
        <ExamReview
          items={items}
          answers={result.answers}
          perItem={result.perItem}
          score={result.score}
          maxScore={result.maxScore}
          onRetake={() => void retake()}
          onBack={onBack}
        />
      )}
    </section>
  );
}
