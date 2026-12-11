import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Flashcard, EvaluationResult } from '../types';
import type { StudyMode } from '../lib/studyMode';
import { useEvaluator } from './useEvaluator';
import { shuffled } from '../lib/shuffle';
import {
  bringToFront,
  completeHead,
  deferHead,
  initStudyQueue,
  isValidQueueForDeck,
  rebuildQueueFromLegacy,
} from '../lib/studyQueue';
import apiClient from '../lib/axios';

/** Persisted partial study progress. DB is the source, localStorage is offline fallback. */
export interface SavedStudyProgress {
  currentIndex: number;
  resultsById: Record<string, boolean>;
  updatedAt: number;
  /** Hash of the deck's card ids — stale hashes are ignored, never auto-deleted. */
  hash: string;
  finished?: boolean;
  /** Cola de repaso (ids). Si falta, se reconstruye desde currentIndex. */
  queueIds?: string[];
}

/** Offer shown when a saved session is found on mount. */
export interface PendingResume {
  /** 1-based position to resume at (clamped). */
  current: number;
  total: number;
  answered: number;
}

const PATCH_DEBOUNCE_MS = 600;
const LOCAL_WRITE_DEBOUNCE_MS = 300;

const storageKey = (deckId: string) => `andel:study:${deckId}`;

/** Small djb2 hash over the card ids — enough to detect a regenerated deck. */
function hashIds(ids: string[]): string {
  const s = ids.join('|');
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  }
  return `${ids.length}:${s.length}:${h.toString(36)}`;
}

/**
 * Local fallback read. Never deletes: stale, pristine or finished snapshots
 * simply return null so the UI ignores them until the user acts explicitly.
 */
function readLocal(deckId: string, tarjetas: Flashcard[]): SavedStudyProgress | null {
  if (!deckId || tarjetas.length === 0) return null;
  try {
    const raw = window.localStorage.getItem(storageKey(deckId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedStudyProgress>;
    if (
      typeof parsed.currentIndex !== 'number' ||
      typeof parsed.updatedAt !== 'number' ||
      !parsed.resultsById ||
      typeof parsed.resultsById !== 'object' ||
      typeof parsed.hash !== 'string'
    ) {
      return null;
    }
    if (parsed.finished === true) return null;
    const deckIds = tarjetas.map((t) => t.id);
    if (parsed.hash !== hashIds(deckIds)) return null;
    const answered = Object.keys(parsed.resultsById).length;
    const queueIds = Array.isArray(parsed.queueIds) ? parsed.queueIds as string[] : undefined;
    const hasQueue =
      queueIds && isValidQueueForDeck(queueIds, deckIds) && queueIds.length > 0;
    if (!hasQueue) {
      if ((parsed.currentIndex <= 0 && answered === 0) || parsed.currentIndex >= tarjetas.length) {
        return null;
      }
    }
    return {
      currentIndex: Math.min(Math.max(0, parsed.currentIndex), tarjetas.length - 1),
      resultsById: parsed.resultsById as Record<string, boolean>,
      updatedAt: parsed.updatedAt,
      hash: parsed.hash,
      finished: false,
      queueIds: hasQueue ? queueIds : undefined,
    };
  } catch {
    return null;
  }
}

function writeLocal(deckId: string, snapshot: SavedStudyProgress): void {
  try {
    window.localStorage.setItem(storageKey(deckId), JSON.stringify(snapshot));
  } catch {
    // Private mode / quota: study still works in memory and on the server.
  }
}

function clearLocal(deckId: string): void {
  try {
    window.localStorage.removeItem(storageKey(deckId));
  } catch {
    // Ignore storage errors.
  }
}

interface RemoteSnapshot {
  currentIndex: number;
  resultsById: Record<string, boolean>;
  hash: string;
  finished: boolean;
  updatedAt: number;
}

function toSnapshot(remote: RemoteSnapshot, total: number): SavedStudyProgress | null {
  if (remote.finished) return null;
  const answered = Object.keys(remote.resultsById).length;
  if ((remote.currentIndex <= 0 && answered === 0) || remote.currentIndex >= total) return null;
  return {
    currentIndex: Math.min(Math.max(0, remote.currentIndex), total - 1),
    resultsById: remote.resultsById,
    updatedAt: remote.updatedAt,
    hash: remote.hash,
    finished: false,
    queueIds: undefined,
  };
}

/**
 * Study session state with DB-backed resume and localStorage offline fallback.
 *
 * New signature: useFlashcardStudy(deckId, tarjetas). The legacy single-arg
 * call useFlashcardStudy(tarjetas) still works (DB sync disabled, local only).
 */
export function useFlashcardStudy(
  deckIdOrTarjetas: string | Flashcard[],
  maybeTarjetas?: Flashcard[],
  studyMode: StudyMode = 'ai'
) {
  const deckId = typeof deckIdOrTarjetas === 'string' ? deckIdOrTarjetas : '';
  const tarjetas: Flashcard[] = useMemo(
    () => (typeof deckIdOrTarjetas === 'string' ? (maybeTarjetas ?? []) : deckIdOrTarjetas),
    [deckIdOrTarjetas, maybeTarjetas]
  );

  const [respuestaUsuario, setRespuestaUsuario] = useState('');
  const [feedbackIA, setFeedbackIA] = useState<EvaluationResult | null>(null);
  /** Modo rápido: respuesta del libro visible sin llamar a la IA. */
  const [answerRevealed, setAnswerRevealed] = useState(false);
  // Result per card (keyed by id: survives reorders and avoids syncing
  // lengths if the deck changes). Missing key = pending.
  const [resultsById, setResultsById] = useState<Record<string, boolean>>({});
  // Last deckProgress reported by POST /evaluate — the shared deck store
  // refreshes via study-exit refetch, so callers can ignore this (optimistic only).
  const [lastDeckProgress, setLastDeckProgress] = useState<number | null>(null);

  // While resume is unresolved, autosave is paused so the pristine 0/0 state
  // never overwrites the saved snapshot before the user picks Resume/Restart.
  const [savedSnapshot, setSavedSnapshot] = useState<SavedStudyProgress | null>(null);
  const [resumeResolved, setResumeResolved] = useState(() => !deckId);
  const [sessionLoading, setSessionLoading] = useState(() => Boolean(deckId));
  const [isOffline, setIsOffline] = useState(false);
  const [sessionError, setSessionError] = useState(false);

  const remoteCache = useRef<RemoteSnapshot | null>(null);
  const remoteChecked = useRef(false);
  const patchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const localWriteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingLocalSnapshot = useRef<SavedStudyProgress | null>(null);

  const { evaluateAnswer, isEvaluating, error: evaluationError, quotaExceeded, overloaded, clearError } = useEvaluator();

  // Card id order. null = natural deck order. Set by restart({ reshuffle }).
  const [order, setOrder] = useState<string[] | null>(null);
  /** Cola de estudio (copia barajable del mazo). Vacía = sesión completada. */
  const [colaDeEstudio, setColaDeEstudio] = useState<string[]>([]);
  const [queueReady, setQueueReady] = useState(false);

  // Order-resolved deck view. Cards missing from the order (deck regenerated
  // mid-session) are appended so no card is ever lost.
  const orderedTarjetas = useMemo(() => {
    if (!order) return tarjetas;
    const byId = new Map(tarjetas.map((t) => [t.id, t]));
    const mapped = order
      .map((id) => byId.get(id))
      .filter((t): t is Flashcard => t !== undefined);
    if (mapped.length !== tarjetas.length) {
      const seen = new Set(mapped.map((t) => t.id));
      for (const t of tarjetas) {
        if (!seen.has(t.id)) mapped.push(t);
      }
    }
    return mapped;
  }, [tarjetas, order]);

  const mazoOriginal = orderedTarjetas;
  const tarjetaActual = useMemo(() => {
    const headId = colaDeEstudio[0];
    if (!headId) return undefined;
    return mazoOriginal.find((t) => t.id === headId);
  }, [colaDeEstudio, mazoOriginal]);

  const completedInSession = mazoOriginal.length - colaDeEstudio.length;
  const progreso = colaDeEstudio.length > 0 ? completedInSession + 1 : completedInSession;
  const haTerminado = queueReady && colaDeEstudio.length === 0 && mazoOriginal.length > 0;
  const answeredCount = useMemo(() => Object.keys(resultsById).length, [resultsById]);
  const remainingCount = colaDeEstudio.length;

  const currentIndex = useMemo(() => {
    const headId = colaDeEstudio[0];
    if (!headId) return Math.max(0, mazoOriginal.length - 1);
    const idx = mazoOriginal.findIndex((t) => t.id === headId);
    return idx >= 0 ? idx : 0;
  }, [colaDeEstudio, mazoOriginal]);

  const inQueueSet = useMemo(() => new Set(colaDeEstudio), [colaDeEstudio]);

  const resetCardInput = useCallback(() => {
    setRespuestaUsuario('');
    setFeedbackIA(null);
    setAnswerRevealed(false);
    clearError();
  }, [clearError]);

  const studyModeRef = useRef(studyMode);
  useEffect(() => {
    if (studyModeRef.current === studyMode) return;
    studyModeRef.current = studyMode;
    resetCardInput();
  }, [studyMode, resetCardInput]);

  const loadColaFromMazo = useCallback(
    (shuffle: boolean) => {
      const ids = mazoOriginal.map((t) => t.id);
      setColaDeEstudio(initStudyQueue(ids, shuffle));
      setQueueReady(true);
    },
    [mazoOriginal]
  );

  // Fetch the DB session once per deck. 404 = no saved session (normal).
  // Any other failure = offline, fall back to localStorage.
  useEffect(() => {
    if (!deckId) {
      remoteChecked.current = true;
      setSessionLoading(false);
      setResumeResolved(true);
      return;
    }
    remoteChecked.current = false;
    remoteCache.current = null;
    setIsOffline(false);
    setSessionError(false);
    setSessionLoading(true);
    let cancelled = false;
    (async () => {
      try {
        const res = await apiClient.get(`/decks/${deckId}/session`);
        const s = res.data?.session;
        if (cancelled || !s) return;
        const results = (s.results ?? {}) as Record<string, boolean>;
        remoteCache.current = {
          currentIndex: typeof s.currentIndex === 'number' ? s.currentIndex : 0,
          resultsById: results && typeof results === 'object' ? results : {},
          hash: typeof s.flashcardsHash === 'string' ? s.flashcardsHash : '',
          finished: s.finished === true,
          updatedAt: s.updatedAt ? Date.parse(s.updatedAt) : Date.now(),
        };
      } catch (err: unknown) {
        if (cancelled) return;
        const status = (err as { response?: { status?: number }; config?: { url?: string } })?.response?.status;
        if (status === 404) {
          // No saved session yet (or deck gone): expected, not an outage.
        } else {
          const url = (err as { config?: { url?: string } })?.config?.url ?? `/decks/${deckId}/session`;
          console.warn(`[study-session] GET ${url} failed`, { status });
          if (status === undefined) {
            // Network Error: no response from server.
            setIsOffline(true);
          } else {
            // 401/403/500...: server reachable, sync failed.
            setSessionError(true);
          }
        }
        remoteCache.current = null;
      } finally {
        if (!cancelled) {
          remoteChecked.current = true;
          setSessionLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [deckId]);

  // Resolve the resume offer once cards are loaded and the remote check finished.
  useEffect(() => {
    if (!deckId || resumeResolved || !remoteChecked.current || tarjetas.length === 0) return;
    const currentHash = hashIds(tarjetas.map((t) => t.id));
    const remote = remoteCache.current;
    let candidate: SavedStudyProgress | null = null;
    if (remote && (remote.hash === '' || remote.hash === currentHash)) {
      candidate = toSnapshot(remote, tarjetas.length);
      // Mirror a valid remote snapshot into the local fallback for offline use.
      if (candidate) writeLocal(deckId, candidate);
    }
    if (!candidate) {
      candidate = readLocal(deckId, tarjetas);
    }
    if (candidate) {
      setSavedSnapshot(candidate);
      // Keep resumeResolved false so the banner shows and autosave stays paused.
    } else {
      setSavedSnapshot(null);
      setResumeResolved(true);
    }
  }, [deckId, tarjetas, resumeResolved, sessionLoading]);

  // Primera carga: cola = copia del mazo (el banner de reanudar puede sobrescribirla después).
  useEffect(() => {
    if (queueReady || tarjetas.length === 0) return;
    loadColaFromMazo(false);
  }, [queueReady, tarjetas.length, loadColaFromMazo]);

  // Persist on every change: localStorage immediately (offline fallback),
  // DB with debounce. Finishing never deletes — it marks finished=true.
  useEffect(() => {
    if (!deckId || !resumeResolved || !queueReady || tarjetas.length === 0) return;
    const hash = hashIds(tarjetas.map((t) => t.id));
    const answered = Object.keys(resultsById).length;
    const finished = colaDeEstudio.length === 0;
    const legacyIndex = finished ? tarjetas.length : completedInSession;

    if (!finished && colaDeEstudio.length === tarjetas.length && answered === 0) {
      // Pristine: nothing worth persisting yet (no row created, nothing deleted).
      return;
    }

    const snapshot: SavedStudyProgress = {
      currentIndex: legacyIndex,
      resultsById,
      updatedAt: Date.now(),
      hash,
      finished,
      queueIds: [...colaDeEstudio],
    };

    if (localWriteTimer.current) clearTimeout(localWriteTimer.current);
    pendingLocalSnapshot.current = snapshot;
    localWriteTimer.current = setTimeout(() => {
      writeLocal(deckId, snapshot);
      pendingLocalSnapshot.current = null;
    }, LOCAL_WRITE_DEBOUNCE_MS);

    if (patchTimer.current) clearTimeout(patchTimer.current);
    patchTimer.current = setTimeout(() => {
      apiClient
        .patch(`/decks/${deckId}/session`, {
          currentIndex: legacyIndex,
          results: resultsById,
          flashcardsHash: hash,
          finished,
        })
        .then(() => {
          // Sync recovered: clear any previous offline/sync notice.
          setIsOffline(false);
          setSessionError(false);
        })
        .catch((err: unknown) => {
          const status = (err as { response?: { status?: number }; config?: { url?: string } })?.response?.status;
          const url = (err as { config?: { url?: string } })?.config?.url ?? `/decks/${deckId}/session`;
          console.warn(`[study-session] PATCH ${url} failed`, { status });
          if (status === 404) {
            // Old backend without session routes: local fallback already holds the snapshot.
            return;
          }
          if (status === undefined) {
            // Network Error: no response from server.
            setIsOffline(true);
            return;
          }
          // 401/403/500...: server reachable, sync failed.
          setSessionError(true);
        });
    }, PATCH_DEBOUNCE_MS);

    return () => {
      if (patchTimer.current) clearTimeout(patchTimer.current);
      if (localWriteTimer.current) {
        clearTimeout(localWriteTimer.current);
        localWriteTimer.current = null;
        const pending = pendingLocalSnapshot.current;
        if (pending) {
          writeLocal(deckId, pending);
          pendingLocalSnapshot.current = null;
        }
      }
    };
  }, [deckId, colaDeEstudio, completedInSession, resultsById, tarjetas, resumeResolved, queueReady]);

  const pendingResume: PendingResume | null = useMemo(() => {
    if (resumeResolved || !savedSnapshot) return null;
    return {
      current: Math.min(savedSnapshot.currentIndex + 1, tarjetas.length),
      total: tarjetas.length,
      answered: Object.keys(savedSnapshot.resultsById).length,
    };
  }, [resumeResolved, savedSnapshot, tarjetas.length]);

  const resumeProgress = useCallback(() => {
    const deckIds = tarjetas.map((t) => t.id);
    setSavedSnapshot((saved) => {
      if (saved) {
        setResultsById(saved.resultsById);
        if (saved.queueIds && isValidQueueForDeck(saved.queueIds, deckIds)) {
          setColaDeEstudio([...saved.queueIds]);
        } else {
          setColaDeEstudio(rebuildQueueFromLegacy(deckIds, saved.currentIndex, false));
        }
        setQueueReady(true);
      }
      return null;
    });
    resetCardInput();
    setResumeResolved(true);
  }, [tarjetas, resetCardInput]);

  // Explicit user action only: clears local fallback and the DB row.
  // resultsById is keyed by card id, so it needs no remap on reorder —
  // restart simply drops it along with the index and the input state.
  const restart = useCallback(async ({ reshuffle }: { reshuffle: boolean }) => {
    if (patchTimer.current) clearTimeout(patchTimer.current);
    if (localWriteTimer.current) clearTimeout(localWriteTimer.current);
    pendingLocalSnapshot.current = null;

    if (deckId) {
      clearLocal(deckId);
      remoteCache.current = null;
    }
    setSavedSnapshot(null);
    setResumeResolved(true);
    setResultsById({});
    resetCardInput();
    // One shuffle drives both the display order and the queue so they stay
    // aligned; two independent shuffled() calls would silently diverge.
    const ids = tarjetas.map((t) => t.id);
    const nextOrder = reshuffle ? shuffled(ids) : null;
    setOrder(nextOrder);
    setColaDeEstudio(initStudyQueue(nextOrder ?? ids, false));
    setQueueReady(true);

    if (deckId) {
      try {
        await apiClient.delete(`/decks/${deckId}/session`);
      } catch {
        // 404 (no row) or offline: local state already reset.
      }
    }
  }, [deckId, resetCardInput, tarjetas]);

  // Legacy entry point: plain restart without reshuffling.
  const restartProgress = useCallback(async () => {
    await restart({ reshuffle: false });
  }, [restart]);

  /** New random card order anytime; keeps per-card results and session progress. */
  const reshuffleDeck = useCallback(() => {
    if (orderedTarjetas.length === 0) return;
    const allIds = orderedTarjetas.map((t) => t.id);
    const sessionDone = colaDeEstudio.length === 0;
    const pendingSet = new Set(sessionDone ? allIds : colaDeEstudio);
    const shuffledAll = initStudyQueue(allIds, true);
    setOrder(shuffledAll);
    setColaDeEstudio(shuffledAll.filter((id) => pendingSet.has(id)));
    setQueueReady(true);
    resetCardInput();
  }, [orderedTarjetas, colaDeEstudio, resetCardInput]);

  const evaluar = async () => {
    if (!tarjetaActual) return;

    // Sin respuesta escrita no hay nada que corregir: se revela la respuesta
    // (mismo camino que el modo rápido) para que el usuario se autoevalúe con
    // «Me la sé» / «No me la sé». Antes el Enter vacío no hacía nada.
    if (studyMode === 'quick' || !respuestaUsuario.trim()) {
      setAnswerRevealed(true);
      return;
    }

    try {
      const result = await evaluateAnswer(
        tarjetaActual.id,
        respuestaUsuario
      );

      setResultsById(prev => ({ ...prev, [tarjetaActual.id]: result.isCorrect }));
      setFeedbackIA(result);
      // Optimistic progress hint: trivial to consume (number|null). The
      // shared store refreshes via study-exit refetch, so ignoring it is fine.
      if (typeof result.deckProgress === 'number' || result.deckProgress === null) {
        setLastDeckProgress(result.deckProgress ?? null);
      }
    } catch {
      // Evaluation errors (AI down, invalid format, quota...) are already
      // exposed via `evaluationError` and rendered by StudyPlayer.
    }
  };

  /** Me la sé: quita la carta actual de la cola. */
  const completeCurrentCard = useCallback(() => {
    if (colaDeEstudio.length === 0) return;
    const headId = colaDeEstudio[0];
    setColaDeEstudio((q) => completeHead(q));
    if (headId) {
      const markedCorrect =
        studyMode === 'quick'
          ? true
          : (resultsById[headId] ?? feedbackIA?.isCorrect ?? true);
      setResultsById((prev) => ({ ...prev, [headId]: markedCorrect }));
      if (studyMode === 'quick' && deckId) {
        void apiClient
          .post(`/decks/${deckId}/study-progress`, { isCorrect: true })
          .catch(() => {
            // Offline: session PATCH + list fallback still capture progress.
          });
      }
    }
    resetCardInput();
  }, [colaDeEstudio, resetCardInput, studyMode, deckId, resultsById, feedbackIA?.isCorrect]);

  /** No me la sé: la carta actual pasa al final de la cola. */
  const deferCurrentCard = useCallback(() => {
    if (colaDeEstudio.length === 0) return;
    const headId = colaDeEstudio[0];
    setColaDeEstudio((q) => deferHead(q));
    if (headId) {
      setResultsById((prev) => {
        const next = { ...prev };
        delete next[headId];
        return next;
      });
    }
    resetCardInput();
  }, [colaDeEstudio, resetCardInput]);

  const siguienteTarjeta = completeCurrentCard;

  /**
   * Drops a deleted card from the live session: queue, results and order. The
   * deck itself is owned by the caller (the container filters its own list);
   * this only keeps the session from ever landing on a card that no longer
   * exists. When the removed card was on top, its input state is cleared so the
   * next card never inherits a stale answer or evaluation.
   */
  const removeCard = useCallback((cardId: string) => {
    const wasCurrent = colaDeEstudio[0] === cardId;
    setColaDeEstudio((q) => (q.includes(cardId) ? q.filter((id) => id !== cardId) : q));
    setResultsById((prev) => {
      if (!(cardId in prev)) return prev;
      const next = { ...prev };
      delete next[cardId];
      return next;
    });
    setOrder((prev) => (prev ? prev.filter((id) => id !== cardId) : prev));
    if (wasCurrent) resetCardInput();
  }, [colaDeEstudio, resetCardInput]);

  /** Jump to a card (review list): la pone al frente de la cola si sigue pendiente. */
  const goToCard = (index: number) => {
    if (index < 0 || index >= orderedTarjetas.length) return;
    const id = orderedTarjetas[index].id;
    if (!inQueueSet.has(id)) return;
    setColaDeEstudio((q) => bringToFront(q, id));
    resetCardInput();
  };

  const reintentar = () => {
    resetCardInput();
  };

  return {
    tarjetaActual,
    mazoOriginal,
    colaDeEstudio,
    orderedTarjetas,
    order,
    currentIndex,
    progreso,
    total: orderedTarjetas.length,
    haTerminado,
    queueReady,
    respuestaUsuario,
    setRespuestaUsuario,
    evaluarRespuesta: evaluar,
    isEvaluating,
    feedbackIA,
    answerRevealed,
    evaluationError,
    quotaExceeded,
    overloaded,
    clearEvaluationError: clearError,
    siguienteTarjeta,
    completeCurrentCard,
    deferCurrentCard,
    reintentar,
    removeCard,
    resultsById,
    goToCard,
    // Partial-progress persistence:
    pendingResume,
    resumeProgress,
    restartProgress,
    restart,
    reshuffleDeck,
    answeredCount,
    remainingCount,
    lastDeckProgress,
    sessionLoading,
    isOffline,
    sessionError,
  };
}
