import * as React from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { Button } from "../atoms/Button"
import { useLanguage } from "../../i18n/LanguageContext"
import type { ExamItem } from "../../types"

export interface FormasInclusionesExamProps {
  items: ExamItem[]
  onSubmit: (answers: { [key: string]: string }) => Promise<void>
  isSubmitting?: boolean
}

function emptyAnswers(items: ExamItem[]): { [key: string]: string } {
  return items.reduce((acc, _, i) => {
    acc[`item-${i}`] = ""
    return acc
  }, {} as { [key: string]: string })
}

function isAnswered(answer: string | undefined): boolean {
  return (answer ?? "").trim().length > 0
}

export function FormasInclusionesExam({
  items,
  onSubmit,
  isSubmitting,
}: FormasInclusionesExamProps) {
  const { t } = useLanguage()
  const [answers, setAnswers] = React.useState<{ [key: string]: string }>(
    () => emptyAnswers(items)
  )
  const [index, setIndex] = React.useState(0)

  React.useEffect(() => {
    setAnswers(emptyAnswers(items))
    setIndex(0)
  }, [items])

  // Use the last item's imageUrl to render; if items is empty, render nothing.
  const lastItem = items[items.length - 1]
  if (!lastItem) return null

  const answerKey = `item-${index}`
  const answer = answers[answerKey] ?? ""
  const unanswered = items.filter(
    (_, position) => !isAnswered(answers[`item-${position}`])
  ).length

  const updateAnswer = (next: string) => {
    setAnswers((prev) => ({
      ...prev,
      [answerKey]: next,
    }))
  }

  const handleSubmit = () => {
    void onSubmit(answers)
  }

  // Render next/prev buttons only when there's more than one item
  const showNav = items.length > 1

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-muted-foreground">
          {t("exam.itemOf", { current: index + 1, total: items.length })}
        </p>
        {unanswered > 0 && (
          <p className="text-xs text-muted-foreground">
            {t("exam.unanswered", { count: unanswered })}
          </p>
        )}
      </div>

      <figure className="overflow-hidden rounded-2xl border bg-card">
        <img
          src={lastItem.imageUrl}
          alt={t("exam.imageAlt", { current: index + 1 })}
          className="max-h-[46vh] w-full object-contain"
          loading="lazy"
        />
      </figure>

      {lastItem.mode === "written" ? (
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">
            {t("exam.writtenInstruction")}
          </span>
          <textarea
            value={answer}
            onChange={(event) => updateAnswer(event.target.value)}
            placeholder={t("exam.writtenPlaceholder")}
            maxLength={100}
            rows={3}
            className="resize-y rounded-xl border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          />
          <span className="self-end text-xs text-muted-foreground">
            {t("exam.answerChars", {
              count: answer.length,
              max: 100,
            })}
          </span>
        </label>
      ) : (
        <div className="flex flex-col gap-3">
          {lastItem.prompt && <p className="text-sm font-medium leading-relaxed">{lastItem.prompt}</p>}
          {lastItem.options && lastItem.options.length > 0 ? (
            <div className="flex flex-col gap-2" role="radiogroup">
              {(lastItem.options ?? []).map((option, optionIndex) => {
                const selected = answers[answerKey] === String.fromCharCode(65 + optionIndex)
                return (
                  <button
                    key={optionIndex}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => updateAnswer(String.fromCharCode(65 + optionIndex))}
                    className={`flex items-start gap-3 rounded-xl border px-3 py-2.5 text-left text-sm transition-colors ${selected ? "border-primary bg-accent/50" : "hover:bg-accent/20"}`}
                  >
                    <span
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${selected ? "border-primary bg-primary text-primary-foreground" : "border-input"}`}
                    >
                      {String.fromCharCode(65 + optionIndex)}
                    </span>
                    <span className="leading-relaxed">{option}</span>
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>
      )}

      {isSubmitting && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {t("exam.submitting")}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => setIndex((prev) => Math.max(0, prev - 1))}
          disabled={index === 0 || isSubmitting || !showNav}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          {t("exam.prev")}
        </Button>

        <div className="flex items-center gap-2">
          {showNav && index < items.length - 1 && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setIndex((prev) => Math.min(items.length - 1, prev + 1))}
              disabled={isSubmitting}
            >
              {t("exam.next")}
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitting}
          >
            {isSubmitting ? (
              <React.Fragment />
            ) : (
              <React.Fragment>
                {t("exam.submit")}
              </React.Fragment>
            )}
          </Button>
        </div>
      </div>
    </div>
  )
}