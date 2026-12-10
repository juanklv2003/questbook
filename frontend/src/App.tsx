import * as React from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { DeckDashboardContainer } from './components/containers/DeckDashboardContainer'
import { Navbar, type TopbarRoute } from './components/organisms/Navbar'
import { CreateDeckDrawer } from './components/organisms/CreateDeckDrawer'
import { GuidedTour } from './components/organisms/GuidedTour'
import { ModeEdgeSwitch } from './components/molecules/ModeEdgeSwitch'
import { useDecks } from './hooks/useDecks'
import type { Deck } from './types'
import magicBook from './assets/libro.png'
import { useAuth } from './contexts/AuthContext'
import { BrandBackground } from './components/atoms/BrandBackground'
import { AmbientGlow } from './components/atoms/AmbientGlow'
import { PatternLayer } from './components/atoms/PatternLayer'
import { LanguageSwitch } from './components/atoms/LanguageSwitch'
import { useThemeSettings } from './hooks/useThemeSettings'
import { useStudyMode } from './hooks/useStudyMode'
import type { StudyMode } from './lib/studyMode'
import { useLanguage } from './i18n/LanguageContext'
import { consumeTourPending } from './lib/tour'
import type { ProgressBook } from './components/organisms/ProgressPanel'

const StudySessionContainer = React.lazy(() =>
  import('./components/containers/StudySessionContainer').then((m) => ({
    default: m.StudySessionContainer,
  }))
)
const AuthContainer = React.lazy(() =>
  import('./components/containers/AuthContainer').then((m) => ({
    default: m.AuthContainer,
  }))
)
const ProgressPanel = React.lazy(() =>
  import('./components/organisms/ProgressPanel').then((m) => ({
    default: m.ProgressPanel,
  }))
)
const SettingsPanel = React.lazy(() =>
  import('./components/organisms/SettingsPanel').then((m) => ({
    default: m.SettingsPanel,
  }))
)
const AboutPanel = React.lazy(() =>
  import('./components/organisms/AboutPanel').then((m) => ({
    default: m.AboutPanel,
  }))
)
const ExamLibraryContainer = React.lazy(() =>
  import('./components/containers/ExamLibraryContainer').then((m) => ({
    default: m.ExamLibraryContainer,
  }))
)
const ExamSessionContainer = React.lazy(() =>
  import('./components/containers/ExamSessionContainer').then((m) => ({
    default: m.ExamSessionContainer,
  }))
)

function PanelFallback() {
  const { t } = useLanguage()
  return (
    <p className="text-sm text-muted-foreground animate-pulse py-8 text-center">{t('app.loading')}</p>
  )
}

// Library screens sit on a horizontal track: decks on the left, exams on the
// right. Entering/leaving always slides along that track, so the mode switch
// reads as one continuous movement instead of a cross-fade.
const LIBRARY_TRANSITION = { duration: 0.26, ease: [0.22, 1, 0.36, 1] as const }
const libraryVariants = {
  decks: {
    initial: { opacity: 0, x: -56 },
    animate: { opacity: 1, x: 0 },
    exit: { opacity: 0, x: -56 },
  },
  exams: {
    initial: { opacity: 0, x: 56 },
    animate: { opacity: 1, x: 0 },
    exit: { opacity: 0, x: 56 },
  },
}

function App() {
  const { t } = useLanguage();
  const [activeDeckId, setActiveDeckId] = React.useState<string | null>(null);
  // Image exams live in their own full view (library + session), separate from
  // the deck library so neither unmounts the other.
  const [examView, setExamView] = React.useState(false);
  const [activeExamId, setActiveExamId] = React.useState<string | null>(null);
  // Bumped by the topbar CTA to open the upload drawer
  // (see DeckDashboardContainer: createSignal).
  const [createSignal, setCreateSignal] = React.useState(0);
  const [examCreateSignal, setExamCreateSignal] = React.useState(0);
  // Global panel (Progress/Settings): renders as a drawer over the current
  // view — library or study session — without unmounting what is underneath.
  // Opening Settings from inside a book no longer kills the session.
  const [panelRoute, setPanelRoute] = React.useState<TopbarRoute | null>(null);
  // Guided tour: repeatable from the About panel, auto-opened once for a brand
  // new account (see lib/tour + AuthContext.register).
  const [tourOpen, setTourOpen] = React.useState(false);
  const { isAuthenticated, isInitializing, logout, user } = useAuth();
  // Global library state (one GET /decks per session, see DeckContext).
  // Single access path: this guard consumes the store via useDecks only.
  const { refetch: refetchDecks } = useDecks();
  // Flat background only: color applied to DOM in lib/theme.ts
  // (only --brand/--brand-dark; buttons use the original primary).
  const { pattern } = useThemeSettings();
  const { studyMode, setStudyMode } = useStudyMode();
  const goHome = React.useCallback(() => {
    setActiveDeckId(null);
    setActiveExamId(null);
    setExamView(false);
  }, []);
  // Leaving a study session changed deck progress on the server: back in
  // the library, refresh the book data in case the progress panel opens
  // (no page reload needed). Stable `refetch` + null-transition guard fire
  // exactly once per study exit.
  const prevDeckId = React.useRef(activeDeckId);
  React.useEffect(() => {
    const wasInStudy = prevDeckId.current !== null && activeDeckId === null;
    prevDeckId.current = activeDeckId;
    if (wasInStudy) void refetchDecks();
  }, [activeDeckId, refetchDecks]);
  // "New Book / Upload PDF" from any view: back to the library, then
  // open the drawer. From a study session the dashboard remounts and would
  // absorb the current signal, so the increment is deferred one frame — just
  // enough for the fresh mount baseline ref to fall behind.
  const openCreator = React.useCallback(() => {
    // Exam mode: the topbar CTA creates an exam and opens the exam drawer.
    if (examView) {
      if (activeExamId === null) {
        setExamCreateSignal((s) => s + 1);
        return;
      }
      setActiveExamId(null);
      window.setTimeout(() => setExamCreateSignal((s) => s + 1), 0);
      return;
    }
    setActiveExamId(null);
    setExamView(false);
    if (activeDeckId === null) {
      setCreateSignal((s) => s + 1);
      return;
    }
    setActiveDeckId(null);
    window.setTimeout(() => setCreateSignal((s) => s + 1), 0);
  }, [activeDeckId, activeExamId, examView]);
  const openExams = React.useCallback(() => {
    setActiveDeckId(null);
    setActiveExamId(null);
    setExamView(true);
  }, []);
  const backToDecks = React.useCallback(() => {
    setActiveExamId(null);
    setExamView(false);
  }, []);
  const openPanel = React.useCallback((route: TopbarRoute) => {
    setPanelRoute((prev) => (prev === route ? null : route));
  }, []);
  // Tour runs over the deck library: close the panel, leave any session and
  // exam view (goHome already resets examView), then open the overlay.
  const handleStartTour = React.useCallback(() => {
    setPanelRoute(null);
    goHome();
    setTourOpen(true);
  }, [goHome]);
  // First-run trigger: the flag is set only by `register`, so this fires once
  // right after a new account lands in the app.
  React.useEffect(() => {
    if (isAuthenticated && consumeTourPending()) setTourOpen(true);
  }, [isAuthenticated]);

  // Solo el chequeo inicial de sesión usa pantalla completa: los loadings de
  // los forms (login/registro/recupero) usan `isLoading` y NO deben desmontar
  // la vista (antes, enviar el form de recupero volvía al login porque el
  // AuthContainer se remontaba y perdía su estado local).
  if (isInitializing) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <p className="text-muted-foreground animate-pulse">{t("app.loading")}</p>
      </div>
    );
  }

  if (!isAuthenticated) {
    // Pantalla de acceso: SIEMPRE el beige de marca (#D4C19F) y sin decoración
    // de fondo (ni resplandor ni patrón).
    // `bg-auth-backdrop` es un token FIJO: no usa --brand a propósito, así la
    // entrada se ve igual para todos sin importar el tema elegido en Ajustes.
    return (
      <div className="flex min-h-dvh flex-col bg-auth-backdrop font-sans selection:bg-primary/20">
        {/* Mismo color que el fondo (sin border-b ni blur): la barra queda
            integrada al beige en vez de leerse como una franja aparte. */}
        <header className="sticky top-0 z-50 w-full bg-auth-backdrop">
          <div className="container mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
            <div className="flex items-center gap-2.5">
              <img
                src={magicBook}
                alt=""
                aria-hidden="true"
                className="h-7 w-7 object-cover"
              />
              <span className="text-[15px] font-semibold tracking-tight">QuestBook</span>
            </div>
            <LanguageSwitch />
          </div>
        </header>
        <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-y-contain [-webkit-overflow-scrolling:touch]">
          <React.Suspense
            fallback={
              <p className="text-muted-foreground animate-pulse text-center py-12">{t('app.loading')}</p>
            }
          >
            <div className="flex min-h-[calc(100dvh-4rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] flex-1 flex-col">
              <AuthContainer />
            </div>
          </React.Suspense>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-transparent text-foreground font-sans selection:bg-primary/20">
      {/* Fixed decor layers (viewport-anchored, z-0): brand base with bottom
          wash + AmbientGlow's bottom-anchored accent + pattern on top.
          MysticForestBackground intentionally not used: its opaque forest base
          would bury the flat brand color instead of composing with it. */}
      <BrandBackground />
      <AmbientGlow />
      <PatternLayer pattern={pattern} />
      <Navbar
        userEmail={user?.email}
        onGoHome={goHome}
        onLogout={logout}
        onOpenCreator={openCreator}
        onNavigate={openPanel}
        examMode={examView}
      />

      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
        {/* Fixed bg layers are viewport-anchored, so scrolling here never
            moves or cuts them; y-auto (was overflow-clip) keeps tall library /
            study content reachable instead of clipped over a flat bottom. */}
        <main className="flex min-h-0 w-full flex-1 flex-col overflow-x-clip overflow-y-auto px-4 overscroll-y-contain">
          <div className="container mx-auto flex w-full max-w-6xl min-h-0 flex-1 flex-col">
            {activeExamId ? (
              <React.Suspense
                fallback={
                  <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
                    <p className="text-muted-foreground animate-pulse">{t('exam.starting')}</p>
                  </div>
                }
              >
                <ExamSessionContainer
                  examId={activeExamId}
                  onBack={() => setActiveExamId(null)}
                />
              </React.Suspense>
            ) : activeDeckId ? (
              <React.Suspense
                fallback={
                  <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
                    <p className="text-muted-foreground animate-pulse">{t('study.loading')}</p>
                  </div>
                }
              >
                <StudySessionContainer
                  deckId={activeDeckId}
                  onBack={() => setActiveDeckId(null)}
                  studyMode={studyMode}
                  onStudyModeChange={setStudyMode}
                />
              </React.Suspense>
            ) : (
              <AnimatePresence mode="wait" initial={false}>
                {examView ? (
                  <motion.div
                    key="exams"
                    variants={libraryVariants.exams}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    transition={LIBRARY_TRANSITION}
                    className="flex min-h-0 w-full flex-1 flex-col"
                  >
                    <React.Suspense fallback={<PanelFallback />}>
                      <ExamLibraryContainer
                        onOpenExam={setActiveExamId}
                        createSignal={examCreateSignal}
                      />
                    </React.Suspense>
                  </motion.div>
                ) : (
                  <motion.div
                    key="decks"
                    variants={libraryVariants.decks}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    transition={LIBRARY_TRANSITION}
                    className="flex min-h-0 w-full flex-1 flex-col"
                  >
                    <DeckDashboardContainer
                      onSelectDeck={setActiveDeckId}
                      createSignal={createSignal}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            )}
          </div>
        </main>

        {/* Edge tabs: right → exams, left → books. Hidden inside a session. */}
        {activeExamId === null && activeDeckId === null && (
          <AnimatePresence mode="wait" initial={false}>
            {examView ? (
              <ModeEdgeSwitch
                key="to-decks"
                side="left"
                label={t('mode.decks')}
                ariaLabel={t('mode.toDecks')}
                onClick={backToDecks}
                dataTour="mode-decks"
              />
            ) : (
              <ModeEdgeSwitch
                key="to-exams"
                side="right"
                label={t('mode.exams')}
                ariaLabel={t('mode.toExams')}
                onClick={openExams}
                dataTour="mode-exams"
              />
            )}
          </AnimatePresence>
        )}
      </div>

      {/* App-level Progress/Settings panels: opening them from a study
          session no longer unmounts it (the dashboard used to remount and the
          card in progress was lost). */}
      <GlobalPanels
        route={panelRoute}
        onClose={() => setPanelRoute(null)}
        onStartTour={handleStartTour}
        studyMode={studyMode}
        onStudyModeChange={setStudyMode}
      />

      <GuidedTour open={tourOpen} onClose={() => setTourOpen(false)} />
    </div>
  )
}

const PANEL_META: Record<TopbarRoute, { titleKey: "dash.panelProgressTitle" | "dash.panelSettingsTitle" | "dash.panelAboutTitle"; descKey: "dash.panelProgressDesc" | "dash.panelSettingsDesc" | "dash.panelAboutDesc" }> = {
  progress: { titleKey: "dash.panelProgressTitle", descKey: "dash.panelProgressDesc" },
  settings: { titleKey: "dash.panelSettingsTitle", descKey: "dash.panelSettingsDesc" },
  about: { titleKey: "dash.panelAboutTitle", descKey: "dash.panelAboutDesc" },
};

/** Legacy payload aliases (title/cardCount) tolerated by the dashboard. */
type DeckLike = Deck & { title?: string; cardCount?: number };

/** Book display name with legacy `title` fallback. */
const deckTitle = (d: Deck): string => d.name || (d as DeckLike).title || "";

const cardCountOf = (d: Deck): number =>
  d.flashcardsCount || (d as DeckLike).cardCount || 0;

/**
 * Global drawer with Progress, Settings and About. Lives in App (not the
 * dashboard) so it opens from any screen — library or study session — without
 * unmounting what is underneath: opening Settings inside a book no longer
 * drops the session or loses the card in progress.
 */
function GlobalPanels({
  route,
  onClose,
  onStartTour,
  studyMode,
  onStudyModeChange,
}: {
  route: TopbarRoute | null;
  onClose: () => void;
  onStartTour: () => void;
  studyMode: StudyMode;
  onStudyModeChange: (mode: StudyMode) => void;
}) {
  const { decks } = useDecks();
  const settings = useThemeSettings();
  const { t } = useLanguage();
  const meta = route ? PANEL_META[route] : null;

  const progressBooks = React.useMemo<ProgressBook[]>(
    () =>
      decks.map((d) => ({
        id: d.id,
        name: deckTitle(d),
        cards: cardCountOf(d),
        progress: d.progressPercent ?? null,
      })),
    [decks]
  );
  const totalCards = React.useMemo(
    () => progressBooks.reduce((sum, b) => sum + b.cards, 0),
    [progressBooks]
  );
  const averageProgress = React.useMemo(() => {
    const tracked = progressBooks.filter(
      (b): b is ProgressBook & { progress: number } => typeof b.progress === "number"
    );
    if (tracked.length === 0) return null;
    return Math.round(tracked.reduce((sum, b) => sum + b.progress, 0) / tracked.length);
  }, [progressBooks]);

  return (
    <CreateDeckDrawer
      open={route !== null}
      onClose={onClose}
      title={meta ? t(meta.titleKey) : ""}
      description={meta ? t(meta.descKey) : ""}
    >
      {route === "progress" && (
        <React.Suspense fallback={<PanelFallback />}>
          <ProgressPanel
            totalBooks={decks.length}
            totalCards={totalCards}
            averageProgress={averageProgress}
            books={progressBooks}
          />
        </React.Suspense>
      )}
      {route === "settings" && (
        <React.Suspense fallback={<PanelFallback />}>
          <SettingsPanel
            themeId={settings.themeId}
            customColor={settings.customColor}
            savedColors={settings.savedColors}
            pattern={settings.pattern}
            onPickTheme={settings.pickTheme}
            onCustomColorChange={settings.changeCustomColor}
            onRemoveSavedColor={settings.removeColor}
            hiddenThemes={settings.hiddenThemes}
            onHidePreset={settings.hidePreset}
            onRestorePresets={settings.restorePresets}
            onPatternChange={settings.changePattern}
            studyMode={studyMode}
            onStudyModeChange={onStudyModeChange}
          />
        </React.Suspense>
      )}
      {route === "about" && (
        <React.Suspense fallback={<PanelFallback />}>
          <AboutPanel onStartTour={onStartTour} />
        </React.Suspense>
      )}
    </CreateDeckDrawer>
  );
}

export default App
