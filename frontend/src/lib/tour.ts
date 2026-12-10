const STORAGE_KEY = "questbook-tour-pending";

/**
 * Product rule: a brand-new account sees the guided tour exactly once, right
 * after registering. The flag is set by `register` and consumed by App on the
 * first authenticated render, so reloads and later logins never replay it.
 * Replaying is always available from the About panel.
 */
export function markTourPending(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, "1");
  } catch {
    // Storage unavailable (private mode): the tour simply won't auto-open.
  }
}

/** Reads and clears the pending flag. Returns whether a first-run tour was due. */
export function consumeTourPending(): boolean {
  try {
    const pending = window.localStorage.getItem(STORAGE_KEY) === "1";
    if (pending) window.localStorage.removeItem(STORAGE_KEY);
    return pending;
  } catch {
    return false;
  }
}
