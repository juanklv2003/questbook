import * as React from "react"
import { createPortal } from "react-dom"
import { useFlashcardStudy } from "../../hooks/useFlashcardStudy"
import { useDeckFlashcards } from "../../hooks/useDeckFlashcards"
import { StudyPlayer } from "../organisms/StudyPlayer"
import { RestartStudyDialog } from "../molecules/RestartStudyDialog"
import { ExitStudyDialog } from "../molecules/ExitStudyDialog"
import type { Flashcard } from "../../types"
import type { ReviewListItem } from "../molecules/StudyReviewList"
import { Loader2, AlertCircle, ArrowLeft, RotateCcw, Shuffle, WifiOff } from "lucide-react"
import { Button } from "../atoms/Button"
import { useLanguage } from "../../i18n/LanguageContext"
import type { StudyMode } from "../../lib/studyMode"
import apiClient from "../../lib/axios"

export function StudySessionContainer({
  deckId,
  onBack,
  studyMode,
  onStudyModeChange,
}: {
  deckId: string;
  onBack: () => void;
  studyMode: StudyMode;
  onStudyModeChange: (mode: StudyMode) => void;
}) {
  const { flashcards, isLoading, error, setFlashcards } = useDeckFlashcards(deckId);
  const { t } = useLanguage();

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
        <p className="text-muted-foreground">{t("study.loading") as string}</p>
      </div>
    );
  }

  if (error || !flashcards.length) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
        <AlertCircle className="w-12 h-12 text-rose-500" />
        <p className="text-muted-foreground">{error || t("study.empty") as string}</p>
        <Button variant="outline" onClick={onBack}>{t("study.back") as string}</Button>
      </div>
    );
  }

  return (
    <StudySessionInner
      key={deckId}
      deckId={deckId}
      flashcards={flashcards}
      setFlashcards={setFlashcards}
      onBack={onBack}
      studyMode={studyMode}
      onStudyModeChange={onStudyModeChange}
    />
  );
}

function StudySessionInner({
  deckId,
  flashcards,
  setFlashcards,
  onBack,
  studyMode,
  onStudyModeChange,
}: {
  deckId: string;
  flashcards: Flashcard[];
  setFlashcards: React.Dispatch<React.SetStateAction<Flashcard[]>>;
  onBack: () => void;
  studyMode: StudyMode;
  onStudyModeChange: (mode: StudyMode) => void;
}) {
  const { t } = useLanguage();
  const [restartOpen, setRestartOpen] = React.useState(false);
  const [exitOpen, setExitOpen] = React.useState(false);
  const {
    tarjetaActual,
    orderedTarjetas,
    currentIndex,
    progreso,
    total,
    haTerminado,
    respuestaUsuario,
    setRespuestaUsuario,
    evaluarRespuesta,
    isEvaluating,
    feedbackIA,
    answerRevealed,
    evaluationError,
    quotaExceeded,
    overloaded,
    clearEvaluationError,
    siguienteTarjeta,
    reintentar,
    resultsById,
    goToCard,
    pendingResume,
    resumeProgress,
    restart,
    reshuffleDeck,
    deferCurrentCard,
    removeCard,
    colaDeEstudio,
    queueReady,
    answeredCount,
    remainingCount,
    isOffline,
    sessionError
  } = useFlashcardStudy(deckId, flashcards, studyMode);

  const handleBack = () => {
    if (isEvaluating) return;
    if (!haTerminado && answeredCount > 0) {
      setExitOpen(true);
      return;
    }
    onBack();
  };

  const handleConfirmExit = () => {
    setExitOpen(false);
    onBack();
  };

  const handleRestart = () => {
    if (isEvaluating) return;
    setRestartOpen(true);
  };

  const handleReshuffle = () => {
    if (isEvaluating) return;
    reshuffleDeck();
  };

  const handleConfirmRestart = ({ reshuffle }: { reshuffle: boolean }) => {
    setRestartOpen(false);
    void restart({ reshuffle });
  };

  // Borra la tarjeta pedida desde la lista de repaso y la saca de la sesión en
  // vivo. El error NO se atrapa acá: StudyPlayer lo muestra y deja el diálogo
  // abierto.
  const handleDeleteCard = async (cardId: string) => {
    await apiClient.delete(`/decks/${deckId}/flashcards/${cardId}`);
    removeCard(cardId);
    setFlashcards((prev) => prev.filter((c) => c.id !== cardId));
  };

  const inQueue = React.useMemo(() => new Set(colaDeEstudio), [colaDeEstudio]);

  const reviewItems: ReviewListItem[] = React.useMemo(
    () =>
      orderedTarjetas.map((f) => ({
        id: f.id,
        question: f.question,
        status: !inQueue.has(f.id)
          ? (resultsById[f.id] === false ? 'incorrect' : 'correct')
          : 'pending',
      })),
    [orderedTarjetas, resultsById, inQueue]
  );

  if (haTerminado) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-6 text-center animate-in zoom-in-95">
        <div className="w-24 h-24 rounded-full bg-emerald-100 dark:bg-emerald-900/30 flex items-center justify-center mb-4">
          <span className="text-4xl">🎉</span>
        </div>
        <h2 className="text-3xl font-bold tracking-tight">{t("study.finishedTitle") as string}</h2>
        <p className="text-muted-foreground max-w-md">
          {t("study.finishedDesc", { total }) as string}
        </p>
        <p className="text-xs text-muted-foreground max-w-md">
          {t("study.finishedKept") as string}
        </p>
        <div className="mt-4 flex flex-col sm:flex-row gap-3">
          <Button variant="outline" size="lg" onClick={handleReshuffle}>
            <Shuffle className="w-4 h-4 mr-2" aria-hidden="true" />
            {t("study.reroll") as string}
          </Button>
          <Button variant="outline" size="lg" onClick={handleRestart}>
            <RotateCcw className="w-4 h-4 mr-2" aria-hidden="true" />
            {t("study.restart") as string}
          </Button>
          <Button onClick={onBack} size="lg">
            {t("study.backToPanel") as string}
          </Button>
        </div>
        <RestartStudyDialog
          open={restartOpen}
          onClose={() => setRestartOpen(false)}
          onConfirm={handleConfirmRestart}
        />
      </div>
    );
  }

  // Sin visor de PDF: la columna izquierda es la lista de preguntas
  // (StudyPlayer la pinta como aside) y la derecha la tarjeta activa.

  if (!haTerminado && (!queueReady || !tarjetaActual)) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
        <p className="text-muted-foreground">{t("study.loading")}</p>
      </div>
    );
  }

  return (
    <div className="relative w-full min-w-0 flex flex-col gap-2 pt-2 sm:pt-3">
      {(isOffline || sessionError) && !pendingResume && createPortal(
        <div
          role="status"
          className="pointer-events-none fixed left-1/2 top-20 z-[45] w-[calc(100%-2rem)] max-w-md -translate-x-1/2"
        >
          <p className="flex items-center justify-center gap-2 rounded-full border bg-card/95 px-4 py-2 text-center text-xs text-muted-foreground shadow-lg backdrop-blur">
            {isOffline ? (
              <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            {isOffline ? t("study.sessionOffline") as string : t("study.sessionError") as string}
          </p>
        </div>,
        document.body
      )}
      <div className="w-full flex justify-start">
        <Button variant="ghost" size="sm" onClick={handleBack} disabled={isEvaluating} className="text-foreground">
          <ArrowLeft className="w-4 h-4 mr-2" /> {t("study.back") as string}
        </Button>
      </div>

      {/* Floating resume toast: portalled to document.body so it escapes the
          content wrapper's stacking context (relative z-10) and paints above
          the navbar (z-40); top-20 clears the floating navbar (top-3 + h-14).
          z-[45] stays below drawers (z-50) and modals (z-[60]). Fixed overlay,
          reserves no layout height (same pattern as offline pill). */}
      {pendingResume && createPortal(
        <div
          role="alert"
          className="pointer-events-none fixed left-1/2 top-20 z-[45] w-[calc(100%-2rem)] max-w-md -translate-x-1/2"
        >
          <div className="pointer-events-auto flex flex-col gap-3 rounded-xl border bg-card/95 p-4 shadow-lg backdrop-blur sm:flex-row sm:items-center">
            <p className="flex-1 text-sm text-muted-foreground">
              {t("study.resumePrompt", { current: pendingResume.current, total: pendingResume.total }) as string}
            </p>
            <div className="flex shrink-0 gap-2">
              <Button size="sm" onClick={resumeProgress} className="pointer-events-auto">
                {t("study.resumeYes", { current: pendingResume.current, total: pendingResume.total }) as string}
              </Button>
              <Button size="sm" variant="outline" onClick={handleRestart} className="pointer-events-auto">
                {t("study.restart")}
              </Button>
            </div>
          </div>
        </div>,
        document.body
      )}

      <div className="w-full">
        {tarjetaActual && (
        <StudyPlayer
          card={tarjetaActual}
          progress={progreso}
          total={total}
          userAnswer={respuestaUsuario}
          setUserAnswer={setRespuestaUsuario}
          onSubmit={evaluarRespuesta}
          isEvaluating={isEvaluating}
          evaluation={feedbackIA}
          onNext={siguienteTarjeta}
          onRetry={reintentar}
          error={evaluationError}
          quotaExceeded={quotaExceeded}
          overloaded={overloaded}
          onAcknowledgeQuota={clearEvaluationError}
          reviewItems={reviewItems}
          activeIndex={currentIndex}
          onSelectCard={goToCard}
          onRestart={handleRestart}
          onReshuffle={handleReshuffle}
          onDeferCard={deferCurrentCard}
          onDeleteCard={handleDeleteCard}
          queueRemaining={colaDeEstudio.length}
          studyMode={studyMode}
          onStudyModeChange={onStudyModeChange}
          answerRevealed={answerRevealed}
        />
        )}
      </div>
      <RestartStudyDialog
        open={restartOpen}
        onClose={() => setRestartOpen(false)}
        onConfirm={handleConfirmRestart}
      />
      <ExitStudyDialog
        open={exitOpen}
        remaining={remainingCount}
        onClose={() => setExitOpen(false)}
        onConfirm={handleConfirmExit}
      />
    </div>
  );
}
