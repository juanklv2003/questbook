import * as React from "react"
import { createPortal } from "react-dom"
import { AnimatePresence, motion } from "framer-motion"
import { Check, ChevronLeft, ChevronRight } from "lucide-react"
import { Button } from "../atoms/Button"
import { useLanguage } from "../../i18n/LanguageContext"
import type { TranslationKey } from "../../i18n/LanguageContext"

export interface GuidedTourProps {
  open: boolean
  onClose: () => void
}

type TourAction = "open-exams" | "open-creator" | "close-creator"

interface TourStep {
  selector?: string
  titleKey: TranslationKey
  bodyKey: TranslationKey
  /** Clicks the real anchor before advancing, so the app follows along. */
  action?: TourAction
  isLast?: boolean
}

const STEPS: TourStep[] = [
  {
    selector: '[data-tour="shelf"]',
    titleKey: "tour.shelfTitle",
    bodyKey: "tour.shelfBody",
  },
  {
    selector: '[data-tour="nav-progress"]',
    titleKey: "tour.progressTitle",
    bodyKey: "tour.progressBody",
  },
  {
    selector: '[data-tour="nav-about"]',
    titleKey: "tour.aboutTitle",
    bodyKey: "tour.aboutBody",
  },
  {
    selector: '[data-tour="create"]',
    titleKey: "tour.createTitle",
    bodyKey: "tour.createBody",
    action: "open-creator",
  },
  {
    // No anchor: the book creator is already open behind the tour card.
    titleKey: "tour.deckFormTitle",
    bodyKey: "tour.deckFormBody",
  },
  {
    selector: '[data-tour="deck-drawer-close"]',
    titleKey: "tour.closeDrawerTitle",
    bodyKey: "tour.closeDrawerBody",
    action: "close-creator",
  },
  {
    selector: '[data-tour="mode-exams"]',
    titleKey: "tour.examsTitle",
    bodyKey: "tour.examsBody",
    action: "open-exams",
  },
  {
    selector: '[data-tour="create"]',
    titleKey: "tour.examCreateCtaTitle",
    bodyKey: "tour.examCreateCtaBody",
    action: "open-creator",
  },
  {
    // No anchor: the exam creator is already open behind the tour card.
    titleKey: "tour.createExamTitle",
    bodyKey: "tour.createExamBody",
  },
]

const LAST_INDEX = STEPS.length - 1
/** Assumed card height; replaced by the measured height after the first paint. */
const CARD_HEIGHT = 190
const CARD_MAX_WIDTH = 340
const CARD_GAP = 16
const VIEWPORT_MARGIN = 8
const CARET_SIZE = 12
const SPOTLIGHT_PAD = 8
/** Tailwind `sm`: below it the card is pinned to the bottom of the screen. */
const SM_BREAKPOINT = 640

interface Rect {
  top: number
  left: number
  width: number
  height: number
}

type Placement =
  | { kind: "missing"; top: number; left: number; width: number }
  | {
      kind: "spotlit"
      top: number
      left: number
      width: number
      caretLeft: number
      caretTop: number
    }

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), Math.max(min, max))

const sameRect = (a: Rect | null, b: Rect | null): boolean => {
  if (a === null || b === null) return a === b
  return (
    Math.abs(a.top - b.top) <= 1 &&
    Math.abs(a.left - b.left) <= 1 &&
    Math.abs(a.width - b.width) <= 1 &&
    Math.abs(a.height - b.height) <= 1
  )
}

/**
 * Guided arrow tour: dims the page, cuts a spotlight over the current anchor
 * and floats a card (with a caret) next to it. Anchors are `data-tour` hooks
 * owned by the components themselves; a missing anchor never breaks the tour —
 * the card simply falls back to the bottom of the screen.
 */
export function GuidedTour({ open, onClose }: GuidedTourProps) {
  const { t } = useLanguage()
  const [index, setIndex] = React.useState(0)
  const [rect, setRect] = React.useState<Rect | null>(null)
  const [cardHeight, setCardHeight] = React.useState(CARD_HEIGHT)
  const [viewport, setViewport] = React.useState(() => ({
    width: typeof window === "undefined" ? 0 : window.innerWidth,
    height: typeof window === "undefined" ? 0 : window.innerHeight,
  }))
  const cardRef = React.useRef<HTMLDivElement>(null)
  const primaryRef = React.useRef<HTMLButtonElement>(null)
  const lastRectRef = React.useRef<Rect | null>(null)

  // Every open starts on the first step.
  React.useEffect(() => {
    if (open) setIndex(0)
  }, [open])

  // Track the live target rect while open. The loop is rAF-based so smooth
  // scrolls and layout shifts are followed; state only updates past ~1px.
  // The card height is measured in the same loop (content varies per step).
  React.useEffect(() => {
    if (!open) return
    let frame = 0
    const tick = () => {
      const selector = STEPS[index].selector
      const el = selector ? document.querySelector<HTMLElement>(selector) : null
      const box = el ? el.getBoundingClientRect() : null
      const next: Rect | null = box
        ? { top: box.top, left: box.left, width: box.width, height: box.height }
        : null
      if (!sameRect(lastRectRef.current, next)) {
        lastRectRef.current = next
        setRect(next)
      }
      const height = cardRef.current?.getBoundingClientRect().height
      if (height !== undefined) {
        setCardHeight((prev) => (Math.abs(prev - height) > 1 ? height : prev))
      }
      frame = window.requestAnimationFrame(tick)
    }
    frame = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(frame)
  }, [open, index])

  // Bring the next anchor into view before the spotlight follows it.
  React.useEffect(() => {
    if (!open) return
    const selector = STEPS[index].selector
    if (selector) {
      document.querySelector<HTMLElement>(selector)?.scrollIntoView({ block: "center", behavior: "smooth" })
    }
  }, [open, index])

  React.useEffect(() => {
    if (!open) return
    const onResize = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight })
    onResize()
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [open])

  React.useEffect(() => {
    if (!open) return
    primaryRef.current?.focus()
  }, [open, index])

  const goNext = React.useCallback(() => {
    if (index >= LAST_INDEX) onClose()
    else setIndex(index + 1)
  }, [index, onClose])

  const goPrev = React.useCallback(() => {
    if (index > 0) setIndex(index - 1)
  }, [index])

  React.useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose()
        return
      }
      if (e.key === "ArrowRight" || e.key === "Enter") {
        // preventDefault also stops the focused button from re-firing the step.
        e.preventDefault()
        goNext()
        return
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault()
        goPrev()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open, onClose, goNext, goPrev])

  // Driving steps use the app's own anchor handlers: switch to exams, then
  // open the exam creator. Advancing in the same tick avoids a frame pointing
  // at an anchor that the mode switch just unmounted.
  React.useEffect(() => {
    if (!open) return
    const step = STEPS[index]
    const selector = step.selector
    if (!step.action || !selector) return

    const timer = window.setTimeout(() => {
      document.querySelector<HTMLElement>(selector)?.click()
      setIndex((current) => Math.min(current + 1, LAST_INDEX))
    }, 300)

    return () => window.clearTimeout(timer)
  }, [open, index])

  const placement = React.useMemo<Placement>(() => {
    const vw = viewport.width
    const vh = viewport.height
    const width = Math.min(CARD_MAX_WIDTH, vw - 32)

    if (!rect) {
      // Missing anchor: no spotlight, card bottom-centered on the screen.
      return {
        kind: "missing",
        top: vh - cardHeight - CARD_GAP,
        left: (vw - width) / 2,
        width,
      }
    }

    const centerX = rect.left + rect.width / 2

    const roomBelow =
      rect.top + rect.height + CARD_GAP + cardHeight <= vh - VIEWPORT_MARGIN
    const roomAbove =
      rect.top - CARD_GAP - cardHeight >= VIEWPORT_MARGIN

    // Mobile, or a target so tall that neither side fits: pin the card to the
    // bottom. Full-bleed only on mobile — on desktop keep the normal card width
    // centered, otherwise a tall anchor produces a full-width bar.
    if (vw < SM_BREAKPOINT || (!roomBelow && !roomAbove)) {
      const pinnedWidth = vw < SM_BREAKPOINT ? vw - 32 : width
      const pinnedLeft = vw < SM_BREAKPOINT ? 16 : (vw - width) / 2
      const pinnedTop = vh - cardHeight - CARD_GAP
      const pinnedCaretLeft =
        clamp(centerX, pinnedLeft + CARET_SIZE * 2, pinnedLeft + pinnedWidth - CARET_SIZE * 2) -
        CARET_SIZE / 2
      return {
        kind: "spotlit",
        top: pinnedTop,
        left: pinnedLeft,
        width: pinnedWidth,
        caretLeft: pinnedCaretLeft,
        caretTop: pinnedTop - CARET_SIZE / 2,
      }
    }

    const left = clamp(
      centerX - width / 2,
      VIEWPORT_MARGIN,
      vw - width - VIEWPORT_MARGIN
    )
    const below = roomBelow
    const rawTop = below
      ? rect.top + rect.height + CARD_GAP
      : rect.top - CARD_GAP - cardHeight
    const top = clamp(rawTop, VIEWPORT_MARGIN, vh - cardHeight - VIEWPORT_MARGIN)
    const caretLeft =
      clamp(centerX, left + CARET_SIZE * 2, left + width - CARET_SIZE * 2) -
      CARET_SIZE / 2
    const caretTop = below ? top - CARET_SIZE / 2 : top + cardHeight - CARET_SIZE / 2

    return { kind: "spotlit", top, left, width, caretLeft, caretTop }
  }, [rect, cardHeight, viewport])

  const isLast = index === LAST_INDEX
  const step = STEPS[index]
  const showSpotlight = rect !== null

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[70]">
          {/* Full-screen catcher: outside clicks close the tour and never reach
              the app underneath (no accidental navigation while touring). */}
          <button
            type="button"
            tabIndex={-1}
            aria-label={t("tour.skip")}
            onClick={onClose}
            className="absolute inset-0 h-full w-full cursor-default"
          />

          {showSpotlight && (
            <>
              {/* Dim everything except the target hole. */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute rounded-xl"
                style={{
                  top: rect.top - SPOTLIGHT_PAD,
                  left: rect.left - SPOTLIGHT_PAD,
                  width: rect.width + SPOTLIGHT_PAD * 2,
                  height: rect.height + SPOTLIGHT_PAD * 2,
                  boxShadow: "0 0 0 9999px rgba(0,0,0,0.55)",
                }}
              />
              {/* Soft pulse on the hole border only. */}
              <motion.div
                aria-hidden="true"
                className="pointer-events-none absolute rounded-xl ring-2 ring-background/70"
                style={{
                  top: rect.top - SPOTLIGHT_PAD,
                  left: rect.left - SPOTLIGHT_PAD,
                  width: rect.width + SPOTLIGHT_PAD * 2,
                  height: rect.height + SPOTLIGHT_PAD * 2,
                }}
                animate={{ opacity: [0.45, 1, 0.45] }}
                transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
              />
            </>
          )}

          {placement.kind !== "missing" && (
            <div
              aria-hidden="true"
              className="absolute h-3 w-3 rotate-45 rounded-[1px] border border-border bg-popover"
              style={{ top: placement.caretTop, left: placement.caretLeft }}
            />
          )}

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={index}
              ref={cardRef}
              role="dialog"
              aria-modal="true"
              aria-label={t("tour.aria")}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="absolute z-10 rounded-2xl border bg-popover p-4 text-popover-foreground shadow-2xl"
              style={{
                top: placement.top,
                left: placement.left,
                width: placement.width,
              }}
            >
              <div aria-live="polite">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                  {t("tour.step", { current: index + 1, total: STEPS.length })}
                </p>
                {index !== 2 && (
                  <h2 className="mt-1 text-sm font-semibold tracking-tight">
                    {t(step.titleKey)}
                  </h2>
                )}
                {index !== 2 && (
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                    {t(step.bodyKey)}
                  </p>
                )}
              </div>

              <div className="mt-4 flex items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onClose}
                  className="text-muted-foreground"
                >
                  {t("tour.skip")}
                </Button>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={goPrev}
                    disabled={index === 0}
                    aria-label={t("tour.prev")}
                    className="h-8 w-8"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  <Button
                    ref={primaryRef}
                    type="button"
                    onClick={goNext}
                    className="h-8 gap-1.5 px-3 text-xs"
                  >
                    {isLast ? t("tour.done") : t("tour.next")}
                    {isLast ? (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    )}
                  </Button>
                </div>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      )}
    </AnimatePresence>,
    document.body
  )
}
