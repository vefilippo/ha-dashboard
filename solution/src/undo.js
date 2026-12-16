// Undo window: an action runs its `immediate` calls now, its `deferred` calls
// when the window expires, and `cancel` before expiry runs `revert` instead.
// Pure and self-contained: the server supplies `run(calls, ctx)` (executes
// ServiceCalls); ctx = { key, meta, phase: 'immediate'|'deferred'|'revert' }.
//
// Batches for one key are serialized: revert/deferred only call `run` after the
// previous batch for that key has settled (success or failure). Different keys
// are independent. If `immediate` fails, the item stays pending: `deferred`
// still runs at expiry and `cancel` still runs `revert`.

const MAX_UNDO_MS = 120000;

function checkMs(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0 || ms > MAX_UNDO_MS) {
    throw new TypeError(`undoMs must be a positive finite number <= ${MAX_UNDO_MS}`);
  }
  return ms;
}

function checkCalls(name, calls) {
  if (!Array.isArray(calls)) throw new TypeError(`${name} must be an array`);
  return [...calls];
}

export function createUndoQueue({
  undoMs,
  run,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  now = Date.now,
  onChange = () => {},
  logger = console,
} = {}) {
  if (typeof run !== 'function') throw new TypeError('run must be a function');
  let ms = checkMs(undoMs);
  const items = new Map(); // key -> { expiresAt, meta, timer, revert }
  const tails = new Map(); // key -> promise of the last queued batch

  function warn(label, err) {
    try { logger.warn(`${label}:`, err?.message ?? err); } catch { /* ignore */ }
  }

  // Runs one batch; the returned promise always resolves.
  function runSafe(calls, ctx) {
    try {
      return Promise.resolve(run(calls, ctx)).then(undefined, (err) => warn('undo: run failed', err));
    } catch (err) {
      warn('undo: run failed', err);
      return Promise.resolve();
    }
  }

  function enqueue(key, calls, phase, meta) {
    if (calls.length === 0) return;
    const ctx = { key, meta: meta && typeof meta === 'object' ? { ...meta } : meta, phase };
    const tail = tails.get(key);
    const p = tail ? tail.then(() => runSafe(calls, ctx)) : runSafe(calls, ctx);
    tails.set(key, p);
    p.then(() => { if (tails.get(key) === p) tails.delete(key); });
  }

  function changed() {
    try { onChange(); } catch (err) { warn('undo: onChange failed', err); }
  }

  function start(key, opts = {}) {
    if (typeof key !== 'string' || key === '') throw new TypeError('key must be a non-empty string');
    const { immediate = [], deferred = [], revert = [], meta } = opts ?? {};
    const imm = checkCalls('immediate', immediate);
    const def = checkCalls('deferred', deferred);
    const rev = checkCalls('revert', revert);
    if (items.has(key)) return null;
    const expiresAt = now() + ms;
    const item = {
      expiresAt,
      meta: meta && typeof meta === 'object' ? { ...meta } : meta,
      timer: null,
      revert: rev,
    };
    items.set(key, item);
    try {
      item.timer = setTimeoutImpl(() => {
        if (items.get(key) !== item) return;
        items.delete(key);
        enqueue(key, def, 'deferred', item.meta);
        changed();
      }, ms);
      item.timer?.unref?.();
    } catch (err) {
      items.delete(key);
      warn('undo: timer failed', err);
      return null;
    }
    enqueue(key, imm, 'immediate', item.meta);
    changed();
    return { key, expiresAt };
  }

  function cancel(key) {
    const item = items.get(key);
    if (!item) return false;
    items.delete(key);
    try { clearTimeoutImpl(item.timer); } catch (err) { warn('undo: clearTimeout failed', err); }
    enqueue(key, item.revert, 'revert', item.meta);
    changed();
    return true;
  }

  function list() {
    return [...items].map(([key, i]) => ({
      key,
      expiresAt: i.expiresAt,
      meta: i.meta && typeof i.meta === 'object' ? { ...i.meta } : i.meta,
    }));
  }

  function setUndoMs(next) {
    ms = checkMs(next);
  }

  // Server shutdown: drop every pending item without running deferred/revert.
  function dispose() {
    for (const item of items.values()) {
      try { clearTimeoutImpl(item.timer); } catch (err) { warn('undo: clearTimeout failed', err); }
    }
    items.clear();
  }

  return { start, cancel, list, setUndoMs, dispose };
}
