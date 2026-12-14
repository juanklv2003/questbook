import { CheckCircle2, RotateCcw, XCircle } from 'lucide-react';
import { Button } from '../atoms/Button';
import { useLanguage } from '../../i18n/LanguageContext';
import type { ExamAnswerInput, ExamItem, GradedItem } from '../../types';

export interface ExamReviewProps {
  items: ExamItem[];
  answers: ExamAnswerInput[];
  perItem: GradedItem[];
  score: number;
  maxScore: number;
  onRetake: () => void;
  onBack: () => void;
  isRetaking?: boolean;
}

/**
 * Post-submit review: overall result plus every item with the learner's answer,
 * the correct answer or score, and the grader feedback. Answer keys arrive only
 * here, never before submission.
 */
export function ExamReview({
  items,
  answers,
  perItem,
  score,
  maxScore,
  onRetake,
  onBack,
  isRetaking = false,
}: ExamReviewProps) {
  const { t } = useLanguage();

  const gradeFor = (ordinal: number): GradedItem | undefined =>
    perItem.find((entry) => entry.ordinal === ordinal);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-5">
        <div>
          <p className="text-sm text-muted-foreground">{t('exam.resultTitle')}</p>
          <p className="text-3xl font-bold tracking-tight">
            {t('exam.score', { score: String(score), max: String(maxScore) })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={onBack} disabled={isRetaking}>
            {t('exam.backToLibrary')}
          </Button>
          <Button type="button" onClick={onRetake} disabled={isRetaking}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            {t('exam.retake')}
          </Button>
        </div>
      </div>

      <ul className="flex flex-col gap-4">
        {items.map((item) => {
          const answer = answers[item.ordinal];
          const grade = gradeFor(item.ordinal);
          const isTest = item.mode === 'test';
          const selectedIndex = answer?.selectedIndex ?? null;
          const correctIndex = item.correctIndex ?? null;
          const correct = isTest && correctIndex !== null && selectedIndex === correctIndex;
          const selectedOption =
            selectedIndex !== null ? item.options?.[selectedIndex] : undefined;
          const correctOption =
            correctIndex !== null ? item.options?.[correctIndex] : undefined;

          return (
            <li key={item.id} className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">
                  {t('exam.itemOf', { current: item.ordinal + 1, total: items.length })}
                </p>
                <div className="flex items-center gap-2">
                  {isTest && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
                        correct
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          : 'bg-destructive/10 text-destructive'
                      }`}
                    >
                      {correct ? (
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {correct ? t('exam.correct') : t('exam.incorrect')}
                    </span>
                  )}
                  {typeof grade?.score === 'number' && (
                    <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-accent-foreground">
                      {grade.score}/100
                    </span>
                  )}
                </div>
              </div>

              <figure className="overflow-hidden rounded-xl border">
                <img
                  src={item.imageUrl}
                  alt={t('exam.imageAlt', { current: item.ordinal + 1 })}
                  className="max-h-64 w-full object-contain"
                  loading="lazy"
                />
              </figure>

              <div className="grid gap-2 text-sm">
                <div>
                  <span className="font-medium">{t('exam.yourAnswer')}: </span>
                  <span className="text-muted-foreground">
                    {isTest
                      ? (selectedOption ?? t('exam.noAnswer'))
                      : (answer?.text?.trim() || t('exam.noAnswer'))}
                  </span>
                </div>

                {isTest && correctOption && (
                  <div>
                    <span className="font-medium">{t('exam.correctAnswer')}: </span>
                    <span className="text-muted-foreground">{correctOption}</span>
                  </div>
                )}

                {item.reference && (
                  <div>
                    <span className="font-medium">
                      {item.mode === 'name'
                        ? t('exam.correctName', { name: item.reference })
                        : `${t('exam.reference')}:`}
                    </span>
                    {item.mode !== 'name' && (
                      <span className="text-muted-foreground">{item.reference}</span>
                    )}
                  </div>
                )}

                {grade?.feedback && (
                  <div>
                    <span className="font-medium">{t('exam.feedback')}: </span>
                    <span className="text-muted-foreground">{grade.feedback}</span>
                  </div>
                )}

                {grade?.nuance && (
                  <div>
                    <span className="font-medium">{t('exam.nuance')}: </span>
                    <span className="text-muted-foreground">{grade.nuance}</span>
                  </div>
                )}

                {grade && grade.improvements.length > 0 && (
                  <div>
                    <span className="font-medium">{t('exam.improvements')}:</span>
                    <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                      {grade.improvements.map((improvement, position) => (
                        <li key={position}>{improvement}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
