import * as React from "react"
import type { KeyboardEvent } from "react"
import { createPortal } from "react-dom"
import { cn } from "../../lib/utils"
import { FileImage, GraduationCap, Play, Trash2 } from "lucide-react"
import { useLanguage } from "../../i18n/LanguageContext"
import {
  deckColorPrefersDarkText,
  normalizeDeckColor,
  resolveDeckColor,
  type LegacyDeckColor,
} from "../../lib/deckColor"
import type { Exam } from "../../types"

const ACCENT_FALLBACKS: LegacyDeckColor[] = ["primary", "violet", "emerald", "amber", "rose"]

/** Deterministic spine color for exams, same palette and hash as deck books. */
function getAccentForExam(name: string): LegacyDeckColor {
  let hash = 0
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash)
  }
  return ACCENT_FALLBACKS[Math.abs(hash) % ACCENT_FALLBACKS.length] ?? "primary"
}

/** Exams with 0 items (all skipped) still get a sensible spine size. */
function effectiveItemCount(count: number): number {
  const n = typeof count === "number" ? count : Number(count)
  if (Number.isFinite(n) && n > 0) return n
  return 5
}

// Spine height ∝ number of items — same visual rhythm as book cards.
function getHeightForItems(count: number): string {
  const n = effectiveItemCount(count)
  if (n <= 5) return "h-[100px] sm:h-28"
  if (n <= 10) return "h-[104px] sm:h-[7.75rem]"
  if (n <= 15) return "h-[109px] sm:h-32"
  if (n <= 20) return "h-[114px] sm:h-[8.5rem]"
  return "h-[118px] sm:h-36"
}

// Width ∝ number of items; one step narrower on mobile so a full shelf fits.
function getWidthForItems(count: number): string {
  const n = effectiveItemCount(count)
  if (n <= 5) return "w-7 sm:w-8"
  if (n <= 10) return "w-7 sm:w-9"
  if (n <= 15) return "w-8 sm:w-10"
  if (n <= 20) return "w-9 sm:w-12"
  return "w-10 sm:w-14"
}

export interface ExamBookCardProps {
  exam: Exam
  /** 0-based shelf where this book sits (adaptive popover anchoring). */
  shelfIndex: number
  /** Total shelf count (adaptive popover anchoring). */
  shelfCount: number
  onOpen: () => void
  onDelete: () => void
}

/**
 * An image exam rendered as a physical book, matching the deck bookshelf:
 * spine, bookmark, deterministic accent and the same hover/mobile action card.
 */
export function ExamBookCard({ exam, shelfIndex, shelfCount, onOpen, onDelete }: ExamBookCardProps) {
  const { t, locale } = useLanguage()
  // Persisted color wins; exams created before the column existed keep the hash.
  const accent = normalizeDeckColor(exam.color) ?? getAccentForExam(exam.name)
  const accentCss = resolveDeckColor(accent)
  const darkText = deckColorPrefersDarkText(accent)

  const accentVars = {
    "--exam-accent": accentCss,
    "--exam-glow": `color-mix(in srgb, ${accentCss} 45%, transparent)`,
  } as React.CSSProperties
  const spineStyle: React.CSSProperties = { backgroundColor: accentCss }
  const bookmarkStyle: React.CSSProperties = {
    backgroundColor: `color-mix(in srgb, ${accentCss} 82%, white)`,
  }
  const badgeStyle: React.CSSProperties = {
    backgroundColor: `color-mix(in srgb, ${accentCss} 14%, transparent)`,
    color: `color-mix(in srgb, ${accentCss} 75%, black)`,
  }
  const hoverClass = "hover:shadow-[0_4px_20px_-2px_var(--exam-glow)]"
  const height = getHeightForItems(exam.itemCount)
  const width = getWidthForItems(exam.itemCount)

  const modeLabel =
    exam.mode === "written"
      ? t("exam.modeWritten")
      : exam.mode === "name"
        ? t("exam.modeName")
        : t("exam.modeTest")
  const itemsLabel = t("exam.items", { count: exam.itemCount })
  const createdAt = new Date(exam.createdAt)
  const dateLabel = Number.isNaN(createdAt.getTime())
    ? ""
    : t("exam.createdOn", {
        date: createdAt.toLocaleDateString(locale === "es" ? "es" : "en", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        }),
      })

  const isLastShelf = shelfCount > 0 && shelfIndex === shelfCount - 1
  const isFirstShelf = shelfIndex === 0 && !isLastShelf

  const rootRef = React.useRef<HTMLDivElement>(null)
  const [sheetOpen, setSheetOpen] = React.useState(false)
  const prefersHover = React.useMemo(
    () => typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches,
    []
  )

  React.useEffect(() => {
    if (!sheetOpen) return
    const onDocPointerDown = (e: PointerEvent) => {
      if (rootRef.current?.contains(e.target as Node)) return
      setSheetOpen(false)
    }
    document.addEventListener("pointerdown", onDocPointerDown)
    return () => document.removeEventListener("pointerdown", onDocPointerDown)
  }, [sheetOpen])

  const handleSpineClick = () => {
    if (prefersHover) {
      onOpen()
      return
    }
    setSheetOpen((open) => !open)
  }

  const openExam = () => {
    setSheetOpen(false)
    onOpen()
  }

  const deleteExam = () => {
    setSheetOpen(false)
    onDelete()
  }

  const handleKeyDown = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("button")) return
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault()
      openExam()
    }
  }

  const hoverPanelClass = cn(
    "opacity-0 invisible pointer-events-none",
    "[transition:opacity_150ms_ease,visibility_0s_linear_200ms]",
    sheetOpen && prefersHover && "opacity-100 visible pointer-events-auto [transition:opacity_150ms_ease,visibility_0s]",
    "group-hover:opacity-100 group-hover:visible group-hover:pointer-events-auto group-hover:[transition:opacity_150ms_ease,visibility_0s]",
    "group-focus-within:opacity-100 group-focus-within:visible group-focus-within:pointer-events-auto group-focus-within:[transition:opacity_150ms_ease,visibility_0s]"
  )

  const infoCard = (
    <div className="bg-card rounded-xl border shadow-xl p-4 animate-in fade-in zoom-in-95 duration-200">
      <div className="mb-3">
        <h4 className="font-semibold text-sm leading-tight text-foreground line-clamp-2">{exam.name}</h4>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium"
            style={badgeStyle}
          >
            <GraduationCap className="h-3 w-3" aria-hidden="true" />
            {modeLabel}
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <FileImage className="h-3 w-3" aria-hidden="true" />
            {itemsLabel}
          </span>
          {exam.skippedCount > 0 && (
            <span className="text-[11px] text-muted-foreground">
              {t("exam.skipped", { count: exam.skippedCount })}
            </span>
          )}
        </div>
      </div>

      {dateLabel && <p className="mb-3 text-[11px] text-muted-foreground">{dateLabel}</p>}

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            openExam()
          }}
          className={cn(
            "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5",
            "bg-primary text-primary-foreground text-xs font-medium",
            "hover:bg-primary/90 transition-colors cursor-pointer"
          )}
        >
          <Play className="h-3 w-3" aria-hidden="true" />
          {t("exam.open")}
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            deleteExam()
          }}
          aria-label={t("exam.delete")}
          title={t("exam.delete")}
          className={cn(
            "flex h-7 w-7 items-center justify-center rounded-lg",
            "bg-destructive/10 text-destructive",
            "hover:bg-destructive/20 transition-colors cursor-pointer"
          )}
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  )

  const mobileSheet =
    !prefersHover &&
    sheetOpen &&
    createPortal(
      <div className="fixed inset-0 z-[55] flex items-center justify-center p-4">
        <button
          type="button"
          aria-label={t("book.closeMenuAria")}
          className="absolute inset-0 bg-black/45"
          onClick={() => setSheetOpen(false)}
        />
        <div
          role="dialog"
          aria-modal="true"
          className="relative z-10 w-full max-w-sm max-h-[min(85dvh,520px)] overflow-y-auto overscroll-contain"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {infoCard}
        </div>
      </div>,
      document.body
    )

  return (
    <div ref={rootRef} style={accentVars} className="group relative hover:z-30 focus-within:z-30">
      <div
        onClick={handleSpineClick}
        onKeyDown={handleKeyDown}
        tabIndex={0}
        role="button"
        aria-label={t("exam.openAria", { name: exam.name })}
        className={cn(
          "relative cursor-pointer select-none",
          "transition-all duration-200 ease-[cubic-bezier(0.4,0,0.2,1)]",
          "hover:-translate-y-1 focus-visible:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 rounded-sm",
          hoverClass
        )}
      >
        {/* Bookmark */}
        <div className="absolute -top-1 left-1/2 z-10 -translate-x-1/2">
          <div
            className={cn(
              "w-3 h-6 rounded-b-sm shadow-sm opacity-80 group-hover:opacity-100 transition-opacity"
            )}
            style={bookmarkStyle}
          >
            <div className="absolute bottom-0 left-0 h-0 w-0 border-l-[6px] border-r-[6px] border-b-[5px] border-l-transparent border-r-transparent border-b-card" />
          </div>
        </div>

        {/* Book spine */}
        <div
          className={cn(
            "relative rounded-sm overflow-hidden",
            height,
            width,
            "shadow-lg",
            "flex flex-col items-center justify-between py-2",
            "border border-white/10"
          )}
          style={spineStyle}
        >
          <GraduationCap
            className={cn("h-3 w-3", darkText ? "text-black/70" : "text-white/80")}
            aria-hidden="true"
          />
          <div className="flex flex-1 items-center justify-center overflow-hidden">
            <span
              className={cn(
                "font-semibold drop-shadow-sm",
                "text-[10px] leading-none tracking-wide",
                "max-h-full",
                darkText ? "text-black" : "text-white"
              )}
              style={{ writingMode: "vertical-rl", textOrientation: "mixed" }}
            >
              {exam.name.length > 12 ? `${exam.name.slice(0, 12)}…` : exam.name}
            </span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <span className={cn("text-[9px] font-semibold", darkText ? "text-black/70" : "text-white/80")}>
              {exam.itemCount}
            </span>
            <div className="w-4 h-0.5 bg-white/30 rounded-full" />
          </div>
          {/* Page block on the right edge: sells the spine as a solid book. */}
          <div
            aria-hidden="true"
            className="absolute inset-y-0 right-0 w-[3px] bg-gradient-to-l from-[#f7eeda] via-[#e7dcc2] to-[#d6c6a4]"
          />
          <div aria-hidden="true" className="absolute inset-y-0 right-[3px] w-px bg-black/25" />
        </div>
      </div>

      {/* Desktop hover card; touch uses the centered portal sheet. */}
      {prefersHover && (
        <>
          <div
            aria-hidden="true"
            className={cn(
              "absolute z-40 hidden group-hover:block left-full w-3",
              isLastShelf ? "bottom-0 h-44" : isFirstShelf ? "top-0 h-44" : "top-1/2 -translate-y-1/2 h-44"
            )}
          />
          <div
            className={cn(
              "absolute left-1/2 -translate-x-1/2 w-52 max-w-[70vw] z-50",
              hoverPanelClass,
              isLastShelf ? "bottom-full mb-2" : "top-full mt-2",
              "sm:left-full sm:translate-x-0 sm:ml-3 sm:w-56 sm:max-w-none",
              isLastShelf
                ? "sm:bottom-0 sm:mb-0"
                : isFirstShelf
                  ? "sm:top-0 sm:mt-0"
                  : "sm:top-1/2 sm:-translate-y-1/2 sm:mt-0"
            )}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {infoCard}
          </div>
        </>
      )}
      {mobileSheet}
    </div>
  )
}
