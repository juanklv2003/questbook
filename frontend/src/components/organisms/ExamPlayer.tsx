import * as React from 'react';
import { ChevronLeft, ChevronRight, Loader2, Send } from 'lucide-react';
import { Button } from '../atoms/Button';
import { useLanguage } from '../../i18n/LanguageContext';
import type { ExamAnswerInput, ExamItem } from '../../types';

export interface ExamPlayerProps {
  items: ExamItem[];
  onSubmit: (answers: ExamAnswerInput[]) => Promise<void>;
  isSubmitting: boolean;
  error: string | null;
  maxAnswerChars: number;
}

function emptyAnswers(items: ExamItem[]): ExamAnswerInput[] {
  return items.map((item) =>
    item.mode === 'test'
      ? { selectedIndex: null, text: null }
      : { selectedIndex: null, text: '' }
  );
}

function isAnswered(item: ExamItem, answer: ExamAnswerInput | undefined): boolean {
  if (!answer) return false;
  if (item.mode !== 'test') return (answer.text ?? '').trim().length > 0;
  return answer.selectedIndex !== null;
}

/**
 * Answering UI for one attempt. `written` items show only the image plus a
 * bounded free-text field; `test` items show the image, question and options.
 * No answer key or reference is present in pre-submit items.
 */
export function ExamPlayer({ items, onSubmit, isSubmitting, error, maxAnswerChars }: ExamPlayerProps) {
  const { t } = useLanguage();
  const [answers, setAnswers] = React.useState<ExamAnswerInput[]>(() => emptyAnswers(items));
  const [index, setIndex] = React.useState(0);

  React.useEffect(() => {
    setAnswers(emptyAnswers(items));
    setIndex(0);
  }, [items]);

  const item = items[index];
  if (!item) return null;

  const answer = answers[index] ?? { selectedIndex: null, text: '' };
  const unanswered = items.filter((entry, position) => !isAnswered(entry, answers[position])).length;

  const updateAnswer = (next: ExamAnswerInput) => {
    setAnswers((prev) => prev.map((entry, position) => (position === index ? next : entry)));
  };

  const handleSubmit = () => {
    void onSubmit(answers);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-muted-foreground">
          {t('exam.itemOf', { current: index + 1, total: items.length })}
        </p>
        {unanswered > 0 && (
          <p className="text-xs text-muted-foreground">{t('exam.unanswered', { count: unanswered })}</p>
        )}
      </div>

      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-primary transition-all"
          style={{ width: `${Math.round(((index + 1) / items.length) * 100)}%` }}
        />
      </div>

      <figure className="overflow-hidden rounded-2xl border bg-card">
        <img
          src={item.imageUrl}
          alt={t('exam.imageAlt', { current: index + 1 })}
          className="max-h-[46vh] w-full object-contain"
          loading="lazy"
        />
      </figure>

      {item.mode !== 'test' ? (
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">
            {item.mode === 'name'
              ? t('exam.nameInstruction')
              : t('exam.writtenInstruction')}
          </span>
          {item.mode === 'name' ? (
            <input
              type="text"
              value={answer.text ?? ''}
              onChange={(event) =>
                updateAnswer({ selectedIndex: null, text: event.target.value })
              }
              placeholder={t('exam.answerNamePlaceholder')}
              maxLength={maxAnswerChars}
              className="h-10 rounded-xl border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            />
          ) : (
            <textarea
              value={answer.text ?? ''}
              onChange={(event) => updateAnswer({ selectedIndex: null, text: event.target.value })}
              placeholder={t('exam.writtenPlaceholder')}
              maxLength={maxAnswerChars}
              rows={5}
              className="resize-y rounded-xl border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            />
          )}
          <span className="self-end text-xs text-muted-foreground">
            {t('exam.answerChars', {
              count: (answer.text ?? '').length,
              max: maxAnswerChars,
            })}
          </span>
        </label>
      ) : (
        <div className="flex flex-col gap-3">
          {item.prompt && <p className="text-sm font-medium leading-relaxed">{item.prompt}</p>}
          <div className="flex flex-col gap-2" role="radiogroup" aria-label={t('exam.optionsLabel')}>
            {(item.options ?? []).map((option, optionIndex) => {
              const selected = answer.selectedIndex === optionIndex;
              return (
                <button
                  key={optionIndex}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => updateAnswer({ selectedIndex: optionIndex, text: null })}
                  className={`flex items-start gap-3 rounded-xl border px-3 py-2.5 text-left text-sm transition-colors ${
                    selected ? 'border-primary bg-accent/50' : 'hover:bg-accent/20'
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${
                      selected ? 'border-primary bg-primary text-primary-foreground' : 'border-input'
                    }`}
                  >
                    {String.fromCharCode(65 + optionIndex)}
                  </span>
                  <span className="leading-relaxed">{option}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => setIndex((prev) => Math.max(0, prev - 1))}
          disabled={index === 0 || isSubmitting}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          {t('exam.prev')}
        </Button>

        <div className="flex items-center gap-2">
          {index < items.length - 1 && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setIndex((prev) => Math.min(items.length - 1, prev + 1))}
              disabled={isSubmitting}
            >
              {t('exam.next')}
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
          <Button type="button" onClick={handleSubmit} disabled={isSubmitting}>
            {isSubmitting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-4 w-4" aria-hidden="true" />
            )}
            {isSubmitting ? t('exam.submitting') : t('exam.submit')}
          </Button>
        </div>
      </div>
    </div>
  );
}
