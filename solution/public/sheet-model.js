// Pure model of the "Regola" sheet (no DOM): slider maths, the per-light send throttle, preset
// filtering, the "Tutte" aggregate, optimistic pending entries and the auto-close timer.
// Must run on the Android 11 system WebView (Chromium ~90).
//
// Pending entries (a plain object keyed by briKey/togKey/colKey/ALL_KEY, never mutated):
//   brightness  { intent: 'light_brightness', target: entityId, value: 0-100, since }   key briKey(id)
//               { intent: 'room_brightness', target: roomName, value: 0-100, since }   key ALL_KEY
//   on/off      { intent: 'light_toggle', target: entityId, expected: boolean, since } key togKey(id)
//   colour      { intent: 'light_color', target: entityId | roomName, preset, white, base, since }
//               key colKey(id) or colKey(ALL_KEY); base = colourBase(lights) at send
//   scene       { intent: 'run_scene', target: sceneEntity, since }                    key sceneKey(room)
// A "Tutte" brightness and per-light brightness entries exclude each other (addSheetPending).
// The newest entry that applies to a light wins (a "Tutte" value applies to every dimmable light).
// An entry is confirmed when the view shows its result (brightness within CONFIRM_TOL %), or
// reverted after PENDING_MS ("Non ha risposto. Riprova."), or on a server error for its intent.

import { t } from './i18n.js';

export const THROTTLE_MS = 250; // at most one brightness intent per light per this interval
export const CONFIRM_TOL = 2; // % a reported brightness may differ from the one sent
export const PENDING_MS = 3000;
export const SCENE_PENDING_MS = 10000; // a scene script may wait for bulbs to power up
export const IDLE_MS = 10000; // auto-close after this long without touches
export const IDLE_PRESET_MS = 20000; // ...while a preset row is open
export const ALL_ON_DEFAULT_PCT = 60; // "Tutte" on/off when no room brightness was seen yet

export const ALL_KEY = '@all';
export const briKey = (id) => (id === ALL_KEY ? ALL_KEY : `bri:${id}`);
export const togKey = (id) => `tog:${id}`;
// A pointercancel / lostpointercapture belongs to the active drag when it has the drag's pointer and
// its target is the track or inside it (setPointerCapture may have failed, leaving a child as target).
export const endsDrag = (drag, e) =>
  Boolean(drag && e && e.pointerId === drag.pointerId && drag.el && (e.target === drag.el || drag.el.contains(e.target)));
export const colKey = (id) => `col:${id}`;
export const sceneKey = (room) => `scene:${room}`;
const limitOf = (entry) => (entry.intent === 'run_scene' ? SCENE_PENDING_MS : PENDING_MS);

const HEX = /^#[0-9a-fA-F]{6}$/;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

export const safeHex = (c) => (typeof c === 'string' && HEX.test(c) ? c : null);

// ---------- slider ----------

// Pointer x over a track [left, left + width] -> integer 0-100.
export function pctFromX(x, left, width) {
  if (!(width > 0)) return 0;
  return clamp(Math.round(((x - left) / width) * 100), 0, 100);
}

// ---------- throttle (one per target) ----------
// { lastAt, lastSent, queued }: send at once when the window is open, otherwise queue the newest
// value for wakeAt; the release sends the final value at once (if it differs from the last sent).

export const newThrottle = () => ({ lastAt: null, lastSent: null, queued: null });

export function throttleInput(t, value, now) {
  if (value === t.lastSent) return { t: { ...t, queued: null }, send: null, wakeAt: null };
  if (t.lastAt === null || now - t.lastAt >= THROTTLE_MS) {
    return { t: { lastAt: now, lastSent: value, queued: null }, send: value, wakeAt: null };
  }
  return { t: { ...t, queued: value }, send: null, wakeAt: t.lastAt + THROTTLE_MS };
}

export function throttleWake(t, now) {
  if (t.queued === null) return { t, send: null, wakeAt: null };
  if (now - t.lastAt < THROTTLE_MS) return { t, send: null, wakeAt: t.lastAt + THROTTLE_MS };
  return { t: { lastAt: now, lastSent: t.queued, queued: null }, send: t.queued, wakeAt: null };
}

// Forget the last value sent (keep the window): at every new drag, and when that target's pending
// entry is confirmed or dropped, so a value equal to an old one is still sent.
export const throttleForget = (t) => ({ lastAt: t.lastAt, lastSent: null, queued: null });

export function throttleRelease(t, value, now) {
  if (value === t.lastSent) return { t: { ...t, queued: null }, send: null };
  return { t: { lastAt: now, lastSent: value, queued: null }, send: value };
}

// The value label (right-aligned, `inset` px from the track's right edge) overlaps the fill.
export function labelOnFill(pct, trackW, labelW, inset = 18) {
  if (!(trackW > 0) || !(pct > 0)) return false;
  return (pct / 100) * trackW >= trackW - inset - labelW;
}

// Over the fill the label moves to the fill's end (right inset in px), so it sits wholly on the
// fill in dark text and never straddles the fill edge.
export const labelInsetOnFill = (pct, trackW) => Math.max(12, Math.round(trackW * (1 - pct / 100)) + 12);

// ---------- presets ----------

const hex2 = (n) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0').toUpperCase();

// Same tint as the backend's view-model kelvinToHex (Tanner-Helland, softened 50 % towards white).
export function kelvinToHex(k) {
  if (!isNum(k)) return null;
  const t = clamp(k, 1000, 40000) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592;
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492;
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const soft = (c) => clamp(c, 0, 255) * 0.5 + 127.5;
  return `#${hex2(soft(r))}${hex2(soft(g))}${hex2(soft(b))}`;
}

const isPreset = (p) => p && typeof p === 'object' && typeof p.id === 'string' && typeof p.name === 'string';

function presetList(presets, withWhites, withColors) {
  const out = [];
  const p = presets && typeof presets === 'object' ? presets : {};
  if (withWhites) {
    for (const w of Array.isArray(p.whites) ? p.whites : []) {
      const color = isPreset(w) ? kelvinToHex(w.kelvin) : null;
      if (color) out.push({ id: w.id, name: w.name, color, white: true });
    }
  }
  if (withColors) {
    for (const c of Array.isArray(p.colors) ? p.colors : []) {
      const color = isPreset(c) ? safeHex(c.rgb) : null;
      if (color) out.push({ id: c.id, name: c.name, color, white: false });
    }
  }
  return out;
}

export const presetsForLight = (light, presets) =>
  presetList(presets, light.colorMode === 'ct' || light.colorMode === 'rgb', light.colorMode === 'rgb');

// "Tutte": the presets valid for at least one light of the room.
export function presetsForAll(lights, presets) {
  const anyRgb = lights.some((l) => l.colorMode === 'rgb');
  const anyColour = anyRgb || lights.some((l) => l.colorMode === 'ct');
  return presetList(presets, anyColour, anyRgb);
}

const accepts = (light, white) => (white ? light.colorMode === 'ct' || light.colorMode === 'rgb' : light.colorMode === 'rgb');

// ---------- rows ----------

// The entries that apply to one light, oldest first.
function entriesFor(light, pending) {
  const list = [];
  const add = (k) => { if (own(pending, k)) list.push(pending[k]); };
  if (light.dimmable) add(ALL_KEY);
  add(briKey(light.entityId));
  add(togKey(light.entityId));
  add(colKey(light.entityId));
  if (own(pending, colKey(ALL_KEY)) && accepts(light, pending[colKey(ALL_KEY)].white)) add(colKey(ALL_KEY));
  return list.sort((a, b) => a.since - b.since);
}

function lightRow(light, presets, pending) {
  const list = presetsForLight(light, presets);
  let on = Boolean(light.on && light.available);
  let value = on ? (light.dimmable && isNum(light.brightness) ? clamp(Math.round(light.brightness), 1, 100) : null) : 0;
  let preset = on && typeof light.preset === 'string' ? light.preset : null;
  let swatch = on ? safeHex(light.color) : null;
  const entries = entriesFor(light, pending);
  for (const e of entries) {
    if (e.intent === 'light_brightness' || e.intent === 'room_brightness') {
      value = e.value;
      on = e.value > 0;
    } else if (e.intent === 'light_toggle') {
      on = e.expected;
      if (!on) value = 0;
      else if (value === 0) value = null;
    } else if (e.intent === 'light_color') {
      const p = list.find((x) => x.id === e.preset);
      preset = e.preset;
      swatch = p ? p.color : swatch;
      if (!on) value = light.dimmable ? null : value;
      on = true;
    }
  }
  return {
    key: light.entityId,
    entityId: light.entityId,
    name: light.name,
    available: light.available !== false,
    dimmable: Boolean(light.dimmable),
    on,
    value,
    colorMode: light.colorMode === 'rgb' || light.colorMode === 'ct' ? light.colorMode : null,
    swatch,
    preset,
    presets: list,
    pending: entries.length > 0,
  };
}

function allRow(lights, rows, presets, pending) {
  const dimIdx = lights.map((l, i) => (l.dimmable ? i : -1)).filter((i) => i >= 0);
  if (dimIdx.length < 2) return null;
  const dimRows = dimIdx.map((i) => rows[i]);
  const lit = dimRows.filter((r) => r.on && isNum(r.value) && r.value > 0);
  const value = lit.length ? Math.round(lit.reduce((a, r) => a + r.value, 0) / lit.length) : 0;
  const colourRows = rows.filter((r) => r.colorMode && r.on);
  const one = (vals) => (vals.length && vals.every((v) => v !== null && v === vals[0]) ? vals[0] : null);
  const colorMode = lights.some((l) => l.colorMode === 'rgb') ? 'rgb' : lights.some((l) => l.colorMode === 'ct') ? 'ct' : null;
  return {
    key: ALL_KEY,
    entityId: null,
    name: t('sheet.all'),
    available: dimRows.some((r) => r.available),
    dimmable: true,
    on: dimRows.some((r) => r.on),
    value,
    colorMode,
    swatch: one(colourRows.map((r) => r.swatch)),
    preset: one(colourRows.map((r) => r.preset)),
    presets: presetsForAll(lights, presets),
    pending: own(pending, ALL_KEY) || own(pending, colKey(ALL_KEY)),
  };
}

// { all: row | null (fewer than two dimmable lights), lights: row[] }
export function sheetModel(room, presets, pending = {}) {
  const lights = room && Array.isArray(room.lights) ? room.lights : [];
  const rows = lights.map((l) => lightRow(l, presets, pending));
  return { all: allRow(lights, rows, presets, pending), lights: rows };
}

// ---------- scenes ----------

// One chip per configured scene. lit: the room's lit scene, unless a run is pending (then only the
// pending chip shows, as "pending").
export function sceneChips(room, pending = {}) {
  const scenes = room && Array.isArray(room.scenes) ? room.scenes : [];
  const k = sceneKey(room?.name);
  const run = own(pending, k) ? pending[k] : null;
  return scenes.map((s) => ({
    entity: s.entity,
    name: s.name,
    default: Boolean(s.default),
    lit: !run && room.scene === s.entity,
    pending: Boolean(run && run.target === s.entity),
  }));
}

// ---------- pending ----------

const briOk = (l, v) => (v === 0 ? !l.on : Boolean(l.on) && isNum(l.brightness) && Math.abs(l.brightness - v) <= CONFIRM_TOL);

// The colour/kelvin of each light at send time, to confirm presets a lamp cannot hit exactly.
export function colourBase(lights) {
  const out = {};
  for (const l of lights || []) {
    out[l.entityId] = { color: l.on ? safeHex(l.color) : null, kelvin: l.on && isNum(l.kelvin) ? l.kelvin : null };
  }
  return out;
}

// Reached the preset, or (lamps that cannot match it exactly) its colour/kelvin moved since the send.
function colourOk(l, entry) {
  if (!l.on) return false;
  if (l.preset === entry.preset) return true;
  const b = entry.base && own(entry.base, l.entityId) ? entry.base[l.entityId] : null;
  if (!b) return false;
  const color = safeHex(l.color);
  const kelvin = isNum(l.kelvin) ? l.kelvin : null;
  return (color !== null && color !== b.color) || (kelvin !== null && kelvin !== b.kelvin);
}

// Adds an entry; a "Tutte" brightness replaces the per-light ones and the reverse (the newest wins
// anyway, this keeps them from confirming or timing out against each other).
export function addSheetPending(pending, key, entry) {
  const next = {};
  const isBri = (k) => k.startsWith('bri:');
  for (const k of Object.keys(pending)) {
    if (key === ALL_KEY && isBri(k)) continue;
    if (isBri(key) && k === ALL_KEY) continue;
    next[k] = pending[k];
  }
  next[key] = entry;
  return next;
}

// 'keep' | 'confirmed' | 'gone' (silent drop) | 'timeout' (toast)
function check(entry, room, now, held) {
  const expired = !held && now - entry.since >= limitOf(entry);
  const lights = room && Array.isArray(room.lights) ? room.lights : null;
  if (!lights) return 'gone';
  if (entry.intent === 'run_scene') {
    if (room.scene === entry.target) return 'confirmed';
    return expired ? 'timeout' : 'keep';
  }
  const byId = () => lights.find((l) => l.entityId === entry.target) || null;
  let ok;
  if (entry.intent === 'room_brightness' || (entry.intent === 'light_color' && entry.target === room.name && !byId())) {
    const targets = entry.intent === 'room_brightness'
      ? lights.filter((l) => l.dimmable && l.available !== false)
      : lights.filter((l) => accepts(l, entry.white) && l.available !== false);
    if (!targets.length) return 'gone';
    ok = entry.intent === 'room_brightness'
      ? targets.every((l) => briOk(l, entry.value))
      : targets.every((l) => colourOk(l, entry));
  } else {
    const l = byId();
    if (!l) return 'gone';
    if (entry.intent === 'light_brightness') ok = briOk(l, entry.value);
    else if (entry.intent === 'light_toggle') ok = Boolean(l.on) === entry.expected;
    else if (entry.intent === 'light_color') ok = colourOk(l, entry);
    else return 'gone';
  }
  if (ok) return 'confirmed';
  return expired ? 'timeout' : 'keep';
}

// Drops confirmed and expired entries; keys in `held` (a slider being dragged) never expire.
// timedOutIntents: intent types of the expired entries (the shell skips the server's later no_response).
export function reconcileSheet(pending, room, now, held = []) {
  const next = {};
  const timedOutIntents = [];
  for (const key of Object.keys(pending)) {
    const res = check(pending[key], room, now, held.includes(key));
    if (res === 'keep') next[key] = pending[key];
    else if (res === 'timeout' && !timedOutIntents.includes(pending[key].intent)) timedOutIntents.push(pending[key].intent);
  }
  return { pending: next, timedOut: timedOutIntents.length > 0, timedOutIntents };
}

// A server error for an intent type. The backend's IntentError messages end in ": <entityId>" or
// ": <room>" when they concern one target, so when the message names a pending target only that
// entry is reverted; otherwise ("no_response", a preset id...) every entry of that intent type is.
// Silent: the shell already toasted the error.
export function dropOnError(pending, err) {
  if (!err || !err.intentType) return pending;
  const keys = Object.keys(pending).filter((k) => pending[k].intent === err.intentType);
  if (!keys.length) return pending;
  const msg = typeof err.message === 'string' ? err.message : '';
  const named = keys.filter((k) => msg.endsWith(`: ${pending[k].target}`));
  const drop = new Set(named.length ? named : keys);
  const next = {};
  for (const k of Object.keys(pending)) if (!drop.has(k)) next[k] = pending[k];
  return next;
}

export function nextSheetDeadline(pending, held = []) {
  let min = null;
  for (const k of Object.keys(pending)) {
    if (held.includes(k)) continue; // a dragged slider never expires: no redraw loop
    const t = pending[k].since + limitOf(pending[k]);
    if (min === null || t < min) min = t;
  }
  return min;
}

// "Tutte" on: the last room brightness the sheet saw, else the default.
export const allOnPct = (last) => (isNum(last) && last > 0 ? clamp(Math.round(last), 1, 100) : ALL_ON_DEFAULT_PCT);

// ---------- auto-close ----------

export function autoClose(now, presetOpen) {
  const total = presetOpen ? IDLE_PRESET_MS : IDLE_MS;
  return { deadline: now + total, total };
}
