import { motion } from "framer-motion"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { cn } from "../../lib/utils"

export interface ModeEdgeSwitchProps {
  /** Which screen edge the tab lives on. */
  side: "left" | "right"
  /** Vertical label shown on `sm` and up. */
  label: string
  /** Full accessible name for the button. */
  ariaLabel: string
  onClick: () => void
  /** Optional tour anchor (`data-tour`) used by the guided tour. */
  dataTour?: string
}

/**
 * Edge tab used to switch between the book library and the exam library.
 * Right edge → exams, left edge → books. Animated in/out by the parent
 * AnimatePresence so the mode change reads as a horizontal slide.
 */
export function ModeEdgeSwitch({ side, label, ariaLabel, onClick, dataTour }: ModeEdgeSwitchProps) {
  const isRight = side === "right"
  const Icon = isRight ? ChevronRight : ChevronLeft

  return (
    <motion.div
      initial={{ opacity: 0, x: isRight ? 56 : -56 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: isRight ? 56 : -56 }}
      transition={{ type: "spring", stiffness: 380, damping: 30 }}
      className={cn(
        "pointer-events-none fixed inset-y-0 z-30 flex items-center",
        isRight ? "right-0" : "left-0"
      )}
    >
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel}
        title={ariaLabel}
        data-tour={dataTour}
        className={cn(
          "pointer-events-auto group flex cursor-pointer flex-col items-center gap-2 border border-border bg-card/95 py-3 pl-1.5 pr-2 shadow-[0_10px_30px_rgba(46,28,14,0.18)] backdrop-blur transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          isRight ? "rounded-l-2xl border-r-0" : "rounded-r-2xl border-l-0"
        )}
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/10 text-primary transition-transform duration-200 group-hover:scale-110">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <span
          className={cn(
            "hidden text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground sm:inline",
            !isRight && "rotate-180"
          )}
          style={{ writingMode: "vertical-rl" }}
        >
          {label}
        </span>
      </button>
    </motion.div>
  )
}
