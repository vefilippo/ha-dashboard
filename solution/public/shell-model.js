// Pure shell helpers (no DOM) for app.js: version reload after a deploy, undo countdown against the
// server clock, and the one-toast-per-failure rule. Must run on the Android 11 system WebView (Chromium ~90).

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// ---------- version: reload after a deploy ----------

// The server's first WS message is { type: 'hello', version }. The page remembers the first version it
// saw; a later (re)connect that reports another one means a deploy: reload to get the new frontend.
// Returns the version to remember and whether to reload. A missing/empty version changes nothing.
export function versionCheck(seen, version) {
  if (typeof version !== 'string' || version === '') return { seen, reload: false };
  if (typeof seen !== 'string') return { seen: version, reload: false };
  return { seen, reload: version !== seen };
}

// ---------- language: reload when Settings switched it ----------

// The page loads its texts for the view's language before the first render; a later view in another
// language (a Settings save) means: reload. Missing values change nothing.
export function languageCheck(loaded, viewLanguage) {
  return { reload: typeof loaded === 'string' && typeof viewLanguage === 'string' && viewLanguage !== '' && loaded !== viewLanguage };
}

// ---------- undo countdown ----------

// Every 'undo' message carries the server clock (now). offset = server - tablet, measured at receipt
// (a LAN message takes milliseconds), so expiresAt (server epoch) is compared on the server's clock.
export function clockOffset(serverNow, localNow) {
  return isNum(serverNow) && isNum(localNow) ? serverNow - localNow : 0;
}

// Milliseconds left on an undo item, clamped to [0, totalMs].
export function undoLeftMs(expiresAt, offset, localNow, totalMs) {
  if (!isNum(expiresAt)) return 0;
  const left = expiresAt - (localNow + (isNum(offset) ? offset : 0));
  return Math.min(totalMs, Math.max(0, left));
}

// ---------- one toast per failure ----------

// A page whose optimistic entry got no confirmation toasts "Non ha risposto. Riprova." after its own
// short timeout (3 s); the server answers 'no_response' for the same call only after its HA call
// timeout (10 s). The shell remembers which intent types a page already toasted for, and swallows the
// server's later 'no_response' for that type within this window (once per timed-out toast).
export const TIMEOUT_TOAST_WINDOW_MS = 15000;

// recent: { [intentType]: epoch ms of the page's timeout toast }. Returns a new object.
export function noteTimeouts(recent, intentTypes, now) {
  const next = { ...recent };
  for (const t of Array.isArray(intentTypes) ? intentTypes : []) if (typeof t === 'string') next[t] = now;
  return next;
}

// Whether the server error needs no toast, and the recent map without the entry it consumed.
export function errorToast(recent, error, now) {
  const type = error && error.intentType;
  const at = typeof type === 'string' && Object.prototype.hasOwnProperty.call(recent, type) ? recent[type] : null;
  if (error && error.message === 'no_response' && at !== null && now - at <= TIMEOUT_TOAST_WINDOW_MS) {
    const next = { ...recent };
    delete next[type];
    return { toast: false, recent: next };
  }
  return { toast: true, recent };
}
