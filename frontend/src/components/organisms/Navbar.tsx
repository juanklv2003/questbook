import { Button } from "../atoms/Button"
import { GraduationCap, Info, LogOut, Plus, Settings, TrendingUp, User } from "lucide-react"
import magicBook from "../../assets/libro.png"
import { useLanguage } from "../../i18n/LanguageContext"

export type TopbarRoute = "progress" | "settings" | "about";

export interface NavbarProps {
  userEmail?: string;
  onGoHome: () => void;
  onLogout: () => void;
  /** Opens the create drawer (deck or exam, depending on the active mode). */
  onOpenCreator: () => void;
  /** Navigation handler for the topbar links. No screens exist yet → default no-op. */
  onNavigate?: (route: TopbarRoute) => void;
  /** True while the exam library is on screen: CTA becomes "New exam". */
  examMode?: boolean;
}

/**
 * QuestBook topbar — solid surface over the page background.
 * Logo (library home) on the left; progress/settings/about links,
 * the primary CTA (new book / new exam) and logout on the right.
 * Labels collapse to icons below `sm`; the CTA keeps a compact short label.
 */
export function Navbar({ onGoHome, onLogout, onOpenCreator, onNavigate, examMode = false }: NavbarProps) {
  const { t } = useLanguage();
  const navigate = onNavigate ?? (() => {})

  const LINKS: { route: TopbarRoute; label: string; icon: typeof User }[] = [
    { route: "progress", label: t("nav.progress") as string, icon: TrendingUp },
    { route: "settings", label: t("nav.settings") as string, icon: Settings },
    { route: "about", label: t("nav.about") as string, icon: Info },
  ]

  return (
    <header className="sticky top-3 z-40 w-full">
      <div className="container mx-auto w-full max-w-6xl px-3 sm:px-4">
        <nav
          aria-label={t("nav.main") as string}
          className="flex h-14 items-center justify-between gap-3 rounded-2xl border bg-card px-3 shadow-[0_10px_28px_rgba(46,28,14,0.22)] sm:px-5"
        >
        {/* Logo — back to the library */}
        <button
          type="button"
          onClick={onGoHome}
          aria-label={t("nav.home") as string}
          className="-ml-1.5 flex cursor-pointer items-center gap-2.5 rounded-lg px-1.5 py-1 transition-colors duration-200 hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-lg">
            <img
              src={magicBook}
              alt=""
              aria-hidden="true"
              className="h-7 w-7 object-cover"
            />
          </span>
          <span className="text-[15px] font-semibold tracking-tight">QuestBook</span>
        </button>

        {/* Right: links + CTA + logout */}
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          {LINKS.map(({ route, label, icon: Icon }) => (
            <Button
              key={route}
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => navigate(route)}
              aria-label={label}
              title={label}
              data-tour={`nav-${route}`}
              className="h-9 w-9 select-none text-muted-foreground hover:bg-accent hover:text-accent-foreground transition-colors"
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
            </Button>
          ))}

          {/* Main CTA — opens the deck or exam upload drawer for the active mode */}
          <Button
            type="button"
            onClick={onOpenCreator}
            data-tour="create"
            className="h-9 gap-2 px-3 sm:h-10 sm:px-4 bg-primary text-primary-foreground hover:bg-primary/90 shadow-md"
          >
            {examMode ? (
              <GraduationCap className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Plus className="h-4 w-4" aria-hidden="true" />
            )}
            <span className="sm:hidden">
              {examMode ? (t("nav.newExamShort") as string) : (t("nav.newShort") as string)}
            </span>
            <span className="hidden sm:inline">
              {examMode ? (t("nav.newExamFull") as string) : (t("nav.newFull") as string)}
            </span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onLogout}
            aria-label={t("nav.logout") as string}
            title={t("nav.logout") as string}
            className="h-9 w-9 select-none rounded-full text-muted-foreground transition-colors duration-200 hover:text-foreground"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </nav>
      </div>
    </header>
  )
}