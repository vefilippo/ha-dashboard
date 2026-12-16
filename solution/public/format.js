// Pure formatting and copy helpers for the panel (no DOM). Texts come from the active language
// (i18n.js); numbers and dates follow its locale.
// Must run on the Android 11 system WebView (Chromium ~90): only use APIs available there (see tests).

import { t, fmtNumber, fmtDateTime } from './i18n.js';

const MINUS = '−';
const DASH = '—';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// Fixed decimals with the language's decimal mark, a real minus sign, never "−0", no grouping.
function num(v, digits) {
  const zero = Number(Math.abs(v).toFixed(digits)) === 0;
  return `${v < 0 && !zero ? MINUS : ''}${fmtNumber(Math.abs(v), { decimals: digits })}`;
}

// A plain number with fixed decimals (the language's decimal mark, real minus), "—" when missing.
export const fmtDec = (v, digits) => (isNum(v) ? num(v, digits) : DASH);
export const fmtKw = (w) => (isNum(w) ? `${num(w / 1000, 1)} kW` : DASH);
export const fmtW = (w) => (isNum(w) ? `${num(w, 0)} W` : DASH);
export const fmtKwh = (k) => (isNum(k) ? `${num(k, 1)} kWh` : DASH);
export const fmtTemp = (t) => (isNum(t) ? `${num(t, 1)}°` : DASH);
export const fmtHum = (h) => (isNum(h) ? `${num(h, 0)}%` : DASH);

export const fmtClock = (d) => fmtDateTime(d, { hour: '2-digit', minute: '2-digit' });
// "mercoledì 16 dicembre" / "Wednesday 16 December": the locale orders weekday, day and month.
export const fmtDate = (d) => fmtDateTime(d, { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '');

export const lastDataLine = (d) => t('panel.lastData', { time: d ? fmtClock(d) : DASH });

// Header weather: today's min/max in whole degrees (forecast values), rain only if enabled and present.
export function weatherLine(w, showRain) {
  if (!w) return '';
  const parts = [];
  if (isNum(w.min)) parts.push(t('weather.min', { value: num(w.min, 0) }));
  if (isNum(w.max)) parts.push(t('weather.max', { value: num(w.max, 0) }));
  if (showRain) {
    if (isNum(w.rainPct)) parts.push(t('weather.rainPct', { value: num(w.rainPct, 0) }));
    else if (isNum(w.precipMm) && w.precipMm > 0) parts.push(t('weather.rainMm', { value: num(w.precipMm, 1) }));
  }
  return parts.join(' · ');
}

const count = (v) => (isNum(v) && v > 0 ? Math.round(v) : 0);

// Both halves always (prototype v23, ruling R12), except everything off and closed.
export function countsLine(view) {
  const rooms = count(view?.roomsOnCount);
  const covers = count(view?.coversOpenCount);
  if (!rooms && !covers) return t('counts.allOff');
  const a = !rooms ? t('counts.lightsOff') : t('counts.roomsOn', { count: rooms });
  const b = !covers ? t('counts.coversClosed') : t('counts.coversOpen', { count: covers });
  return `${a} · ${b}`;
}


// Presence copy for Casa. Guests (automations off) override line and sub only; the button follows
// presence. "unknown" keeps its own copy even with guests (it is the actionable message).
export function presenceCopy(view) {
  const p = view?.presence;
  let out;
  if (p === 'leave') {
    out = {
      line: view.residentName ? t('presence.homeName', { name: view.residentName }) : t('presence.home'),
      sub: countsLine(view),
      button: { label: t('presence.leaveButton'), kind: 'leave' },
    };
  } else if (p === 'arrive') {
    out = { line: t('presence.welcome'), sub: countsLine(view), button: { label: t('presence.arriveButton'), kind: 'arrive' } };
  } else if (p === 'unset') {
    out = { line: t('presence.unset'), sub: countsLine(view), button: null };
  } else if (p === 'others') {
    const n = isNum(view.homeCount) && view.homeCount >= 2 ? num(view.homeCount, 0) : null;
    out = { line: n ? t('presence.othersCount', { count: n }) : t('presence.others'), sub: t('presence.othersSub'), button: null };
  } else {
    return { line: t('presence.unknown'), sub: t('presence.unknownSub'), button: null };
  }
  // A button whose script is not configured is not shown (older views carry no scripts: keep it).
  if (out.button && view.scripts && !view.scripts[out.button.kind]) out.button = null;
  if (view.automationsOn === false) {
    // The guests box under the button says "Automazioni di presenza in pausa".
    out.line = t('presence.guests');
    out.sub = countsLine(view);
  }
  return out;
}

export function roomStateText(room) {
  const on = room?.onCount || 0;
  const total = room?.lightCount || 0;
  if (!on) return t('room.off');
  if (on < total) return t('room.someOn', { on, total });
  return isNum(room.brightness) ? t('room.onPct', { pct: num(room.brightness, 0) }) : t('room.on');
}

const COVER_STATES = new Set(['open', 'closed', 'partial', 'opening', 'closing']);
export function coverWord(cover) {
  const s = cover?.state;
  return COVER_STATES.has(s) ? t(`cover.${s}`) : DASH;
}

export function undoText(meta, secondsLeft) {
  const s = Math.max(0, Math.ceil(isNum(secondsLeft) ? secondsLeft : 0));
  switch (meta?.kind) {
    case 'leave': return t('undo.leave', { s });
    case 'arrive': return t('undo.arrive', { s });
    case 'lights_off': return t('undo.lightsOff');
    case 'covers':
      if (meta.action === 'open') return t('undo.coversOpen', { s });
      if (meta.action === 'close') return t('undo.coversClose', { s });
      return '';
    default: return '';
  }
}

const kwNum = (w) => num(w / 1000, 1);
const usable = (e) => Boolean(e) && e.available !== false;

// Meter message, keyed on the server's tier (calm | watch | near | over), never on pct.
export function meterCopy(energy) {
  if (!usable(energy)) return { message: DASH, tier: 'calm' };
  const kwOk = isNum(energy.meterW) && isNum(energy.limitW);
  const x = kwOk ? kwNum(energy.meterW) : '';
  const l = kwOk ? kwNum(energy.limitW) : '';
  switch (energy.tier) {
    case 'watch':
      return { message: isNum(energy.pct) ? t('meter.watch', { pct: num(energy.pct, 0) }) : DASH, tier: 'watch' };
    case 'near':
      return { message: kwOk ? t('meter.near', { x, l }) : DASH, tier: 'near' };
    case 'over':
      return { message: kwOk ? t('meter.over', { x, l }) : DASH, tier: 'over' };
    default: return { message: t('meter.calm'), tier: 'calm' };
  }
}

// One-line strip under the Casa header: only from the "near" tier (≥ 90 % of the limit) up.
export function casaStrip(view) {
  const e = view?.energy;
  if (!usable(e) || !isNum(e.meterW) || !isNum(e.limitW)) return null;
  if (e.tier === 'near') return { message: t('meter.strip', { x: kwNum(e.meterW), l: kwNum(e.limitW) }), tier: 'near' };
  if (e.tier === 'over') return meterCopy(e);
  return null;
}
