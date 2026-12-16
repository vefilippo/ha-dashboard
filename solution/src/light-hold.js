// Per-light display buffer ("Attesa" in Settings). Some lights report a state that flips on its own
// (on, off for 5 s, on again) while the relay never moves. For a light with a hold, a change to a
// different state is shown only once it has lasted the whole hold; a flap back is never shown.
// Same-state updates (attributes) and lights without a hold go through at once.
// A light the panel itself just commanded skips the hold for BYPASS_MS, so the panel's own
// confirmation arrives in time (the panel reverts a tap with no confirmation after 3 s).

export const BYPASS_MS = 15000;

export function createLightHold({
  holdMsFor, // (entityId) -> ms; 0 = no hold
  shownState, // (entityId) -> the state object currently shown, or undefined
  apply, // (entityId, stateOrNull) -> void: show it
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  const pending = new Map(); // entityId -> { st, timer }
  const bypassUntil = new Map(); // entityId -> epoch ms

  const drop = (id) => {
    const p = pending.get(id);
    if (p) { clearTimer(p.timer); pending.delete(id); }
  };
  const applyNow = (id, st) => { drop(id); apply(id, st); };

  function onChange(id, st) {
    const ms = holdMsFor(id);
    const shown = shownState(id);
    const bypass = (bypassUntil.get(id) ?? 0) > now();
    if (!ms || bypass || st == null || shown == null || st.state === shown.state) { applyNow(id, st); return; }
    const p = pending.get(id);
    if (p && p.st.state === st.state) { p.st = st; return; }
    drop(id);
    const entry = { st, timer: null };
    entry.timer = setTimer(() => { pending.delete(id); apply(id, entry.st); }, ms);
    pending.set(id, entry);
  }

  // The panel sent a command to these entities: their next reports are its confirmation. A held
  // state is shown now: it is HA's latest, and a command landing on it brings no new report.
  function commanded(ids) {
    const until = now() + BYPASS_MS;
    for (const id of ids) {
      bypassUntil.set(id, until);
      const p = pending.get(id);
      if (p) applyNow(id, p.st);
    }
  }

  // Settings changed: lights that no longer have a hold show their pending state now.
  function flush() {
    for (const [id, p] of [...pending]) if (!holdMsFor(id)) applyNow(id, p.st);
  }

  function reset() {
    for (const id of [...pending.keys()]) drop(id);
    bypassUntil.clear();
  }

  return { onChange, commanded, flush, reset };
}
