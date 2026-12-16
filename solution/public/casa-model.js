// Pure Casa page model (no DOM): optimistic pending state and the card/chip/presence models.
// Must run on the Android 11 system WebView (Chromium ~90).
//
// Pending entries (a plain object keyed by roomKey/coverKey/GUESTS_KEY, never mutated):
//   room   { intent: 'toggle_room', room, expected: boolean, since, scene }  (scene: the tap runs the default scene)
//   guests { intent: 'presence_automations', expected: automationsOn, since }
//   cover  { intent: 'cover', entityId, action: 'open'|'close', baseState, basePos, since }  (panel-sent move)
//          { intent: 'cover', entityId, action: 'stop', since }
//          { intent: 'cover', entityId, action: 'stop', dir, baseState, basePos, since }  (stop of a
//            panel-only move: HA never reported moving, so wait for its state/position to change)
// An entry is confirmed only when the next view shows that room/cover/switch in the expected state;
// views arrive every few seconds for unrelated reasons (energy), so "a view arrived" proves nothing.

import { presenceCopy, roomStateText, coverWord, fmtTemp, fmtHum, lastDataLine } from './format.js';
import { t } from './i18n.js';

export const PENDING_MS = 3000; // no confirmation within this: revert + "Non ha risposto. Riprova."
export const MOVE_MS = 60000; // a panel-sent cover move shows "si apre…/si chiude…" at most this long
export const SCENE_PENDING_MS = 10000; // a tap that runs a scene script may wait for bulbs to power up

export const roomKey = (name) => `room:${name}`;
export const coverKey = (entityId) => `cover:${entityId}`;
export const GUESTS_KEY = 'guests';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

export function addPending(pending, key, entry) {
  return { ...pending, [key]: entry };
}

export function findCover(view, entityId) {
  const rooms = view && Array.isArray(view.rooms) ? view.rooms : [];
  for (const r of rooms) {
    for (const c of r.covers || []) if (c.entityId === entityId) return c;
  }
  return null;
}

const isMoveEntry = (e) => e.intent === 'cover' && e.action !== 'stop';
const limitOf = (e) => (isMoveEntry(e) ? MOVE_MS : e.scene ? SCENE_PENDING_MS : PENDING_MS);

// One entry against the view: 'keep' | 'confirmed' | 'gone' (silent drop) | 'timeout' (toast).
function check(entry, view, now) {
  const expired = now - entry.since >= limitOf(entry);
  if (!view) return expired ? (isMoveEntry(entry) ? 'gone' : 'timeout') : 'keep';
  if (entry.intent === 'toggle_room') {
    const r = (view.rooms || []).find((x) => x.name === entry.room);
    if (!r) return 'gone';
    if (Boolean(r.on) === entry.expected) return 'confirmed';
  } else if (entry.intent === 'presence_automations') {
    if ((view.automationsOn !== false) === entry.expected) return 'confirmed';
  } else if (entry.intent === 'cover') {
    const c = findCover(view, entry.entityId);
    if (!c) return 'gone';
    if (entry.action === 'stop') {
      const moving = c.state === 'opening' || c.state === 'closing';
      if (!moving && entry.dir) {
        if (c.state !== entry.baseState || c.position !== entry.basePos) return 'confirmed';
        return expired ? 'gone' : 'keep'; // it had already arrived: the real state shows again
      }
      if (!moving) return 'confirmed';
    } else {
      if (c.state !== entry.baseState || c.position !== entry.basePos) return 'confirmed';
      return expired ? 'gone' : 'keep'; // the real state shows again, no toast (spec 5c, shutters)
    }
  } else {
    return 'gone';
  }
  return expired ? 'timeout' : 'keep';
}

// Drops confirmed and expired entries. timedOut: at least one entry expired unconfirmed (toast once);
// timedOutIntents: their intent types (the shell then skips the server's later no_response for them).
export function reconcile(pending, view, now) {
  const next = {};
  const timedOutIntents = [];
  for (const key of Object.keys(pending)) {
    const res = check(pending[key], view, now);
    if (res === 'keep') next[key] = pending[key];
    else if (res === 'timeout' && !timedOutIntents.includes(pending[key].intent)) timedOutIntents.push(pending[key].intent);
  }
  return { pending: next, timedOut: timedOutIntents.length > 0, timedOutIntents };
}

// A server error for this intent type: revert silently (the shell already toasts). The backend's
// IntentError messages end in ": <room>" / ": <entityId>" when they concern one target: then only
// that entry is reverted; otherwise ("no_response"...) every entry of that intent type is.
export function dropForIntent(pending, intentType, message = '') {
  if (!intentType) return pending;
  const keys = Object.keys(pending).filter((k) => pending[k].intent === intentType);
  const msg = typeof message === 'string' ? message : '';
  const named = keys.filter((k) => {
    const target = pending[k].room !== undefined ? pending[k].room : pending[k].entityId;
    return target !== undefined && msg.endsWith(`: ${target}`);
  });
  const drop = new Set(named.length ? named : keys);
  const next = {};
  for (const key of Object.keys(pending)) if (!drop.has(key)) next[key] = pending[key];
  return next;
}

export function nextDeadline(pending) {
  let min = null;
  for (const key of Object.keys(pending)) {
    const t = pending[key].since + limitOf(pending[key]);
    if (min === null || t < min) min = t;
  }
  return min;
}

// ---------- view models ----------

const CHIP = {
  open: { icon: 'open', dir: null, action: 'close', tone: 'open' },
  partial: { icon: 'half', dir: null, action: 'close', tone: 'open' },
  closed: { icon: 'closed', dir: null, action: 'open', tone: 'closed' },
  opening: { icon: 'moving', dir: 'up', action: 'stop', tone: 'moving' },
  closing: { icon: 'moving', dir: 'down', action: 'stop', tone: 'moving' },
};
const UNAVAILABLE_CHIP = { icon: 'closed', dir: null, action: null, tone: 'closed' };

// Shutter chip: HA's own state, unless a panel-sent move is still unconfirmed (then "si apre…/si
// chiude…"); a stop waiting for HA is pending and ignores taps.
export function coverChip(cover, entry) {
  let state = cover && typeof cover.state === 'string' && own(CHIP, cover.state) ? cover.state : null;
  const localDir = entry && (isMoveEntry(entry) ? entry.action : entry.dir);
  if (localDir && state !== 'opening' && state !== 'closing') {
    state = localDir === 'open' ? 'opening' : 'closing';
  }
  const base = state ? CHIP[state] : UNAVAILABLE_CHIP;
  const stopping = Boolean(entry && entry.action === 'stop');
  return {
    entityId: cover ? cover.entityId : null,
    icon: base.icon,
    dir: base.dir,
    word: coverWord({ state }),
    action: stopping ? null : base.action,
    tone: base.tone,
    pending: stopping,
  };
}

// The pending entry of a tap on a room card (on = what the card shows now). Turning on a room with
// scenes runs its default scene, and turning off a room with an off script runs it: both get the longer wait.
export function roomTapEntry(room, on, now) {
  const scene = on ? Boolean(room.offScript) : Array.isArray(room.scenes) && room.scenes.length > 0;
  return { intent: 'toggle_room', room: room.name, expected: !on, since: now, scene };
}

export function cardModel(room, pending = {}) {
  const key = roomKey(room.name);
  const entry = own(pending, key) ? pending[key] : null;
  const on = entry ? entry.expected : Boolean(room.on);
  const climate = room.climate;
  const firstCover = Array.isArray(room.covers) && room.covers.length ? room.covers[0] : null;
  const ck = firstCover ? coverKey(firstCover.entityId) : null;
  // Lit scene (spec "Tile", pick T1=A): its name as a tag, then the short count.
  const lit = !entry && room.on && room.scene ? (room.scenes || []).find((s) => s.entity === room.scene) : null;
  return {
    name: room.name,
    on,
    pending: Boolean(entry),
    tag: lit ? lit.name : null,
    state: entry ? (on ? t('room.on') : t('room.off')) : lit ? t('room.count', { on: room.onCount || 0, total: room.lightCount || 0 }) : roomStateText(room),
    color: on ? (room.color || null) : null,
    bar: !entry && room.on && room.dimmable && isNum(room.brightness) ? room.brightness : null,
    badge: climate ? { temp: fmtTemp(climate.temp), hum: isNum(climate.humidity) ? fmtHum(climate.humidity) : null } : null,
    regola: room.adjustable === true || (Array.isArray(room.scenes) && room.scenes.length > 0),
    cover: firstCover ? coverChip(firstCover, own(pending, ck) ? pending[ck] : null) : null,
  };
}

// Guests ("Ho ospiti" / box with "Fine"): on = presence automations off. Hidden when no presence
// automation is configured: a tap would change nothing and revert with a false "Non ha risposto".
export function guestsModel(view, pending = {}) {
  const entry = own(pending, GUESTS_KEY) ? pending[GUESTS_KEY] : null;
  const automationsOn = entry ? entry.expected : !(view && view.automationsOn === false);
  return { on: !automationsOn, pending: Boolean(entry), hidden: Boolean(view && view.automationsConfigured === false) };
}

// Which picture the hero shows: playing dead offline, the lit house while guests are in (follows the
// optimistic guests state), else the casetta.
export function sceneArt(presence, guests) {
  if (presence.art === 'dead') return 'dead';
  return guests.on && !guests.hidden ? 'ospiti' : 'casa';
}

// One chip per resident, only when the Residenti group has two or more people; none offline.
export function residentsModel(view, offline) {
  const list = !offline && view && Array.isArray(view.residents) ? view.residents : [];
  if (list.length < 2) return null;
  return list.map((r) => {
    const name = String(r.name);
    const text = r.home === true ? t('resident.home') : t('resident.away');
    return { name, home: r.home === true, text, label: t('resident.label', { name, text }) };
  });
}

// Toggling guests: the new guests value is !g.on, so automations become !(!g.on) = g.on.
export const guestsIntent = (g) => ({ type: 'presence_automations', on: g.on });

// The big button sends the kind of the label on screen ("Esco di casa" = leave, "Sono a casa" =
// arrive): if presence changed meanwhile, the server refuses instead of running the other script.
export function presenceIntent(button) {
  const kind = button && (button.kind === 'leave' || button.kind === 'arrive') ? button.kind : undefined;
  return kind ? { type: 'presence_button', kind } : { type: 'presence_button' };
}

export function presenceModel(view, offline, lastDataAt) {
  if (offline) {
    return { line: t('panel.offline'), sub: lastDataLine(isNum(lastDataAt) ? new Date(lastDataAt) : null), button: null, art: 'dead' };
  }
  if (!view) return { line: '', sub: '', button: null, art: 'casa' };
  const c = presenceCopy(view);
  return { line: c.line, sub: c.sub, button: c.button, art: 'casa' };
}

export function bulkOffLabel(view) {
  const n = view && isNum(view.roomsOnCount) && view.roomsOnCount > 0 ? Math.round(view.roomsOnCount) : 0;
  return n ? t('casa.allOffCount', { count: n }) : t('casa.allOff');
}

// An install without rooms: Casa shows this instead of the grid (the "waiting" opossum and where to
// add rooms: Settings opens from a PC or phone, never from the tablet). null when there are rooms.
export function casaEmptyModel(view, panelUrl) {
  if (!view || !Array.isArray(view.rooms) || view.rooms.length > 0) return null;
  return { title: t('casa.emptyTitle'), line: t('casa.emptyLine', { url: `${String(panelUrl).replace(/\/$/, '')}/settings` }), art: 'waiting' };
}
