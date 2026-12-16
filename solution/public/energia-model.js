// Pure Energia page model (no DOM): meter card, the three figures, the hourly chart (scale, bar
// classes, current/future hours, weekday-average step line, pixel layout) and "Chi consuma in casa".
// Inputs: view.energy (instant power, see view-model.js) and store.energy (statistics, see stats.js);
// either may be null and any statistic may be null (just after midnight / the 1st, no recorder data).
// Must run on the Android 11 system WebView (Chromium ~90).

import { meterCopy, fmtDec, fmtKwh } from './format.js';
import { t } from './i18n.js';

const DASH = '—';
export const GAUGE_MAX_PCT = 120; // the gauge runs past the limit; the tick marks 100 %
const HI_RATIO = 1.3; // above average: more than 30 % ...
const HI_MIN_KWH = 0.2; // ... and more than 0,2 kWh over that hour's average
const HEADROOM = 1.15;
const GRID_KWH = 1;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const usable = (e) => Boolean(e) && e.available !== false;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// W as an integer below 1 kW, kW with one decimal from 1 kW up.
function power(w) {
  if (!isNum(w)) return { value: DASH, unit: '' };
  return Math.abs(w) >= 1000 ? { value: fmtDec(w / 1000, 1), unit: 'kW' } : { value: fmtDec(w, 0), unit: 'W' };
}

// ---------- meter ----------

export function meterModel(energy) {
  const { message, tier } = meterCopy(energy);
  const ok = usable(energy);
  const kw = ok && isNum(energy.meterW) ? fmtDec(energy.meterW / 1000, 1) : DASH;
  const pctLine = ok && isNum(energy.pct) && isNum(energy.limitW) && energy.limitW > 0
    ? t('energia.pctOfLimit', { pct: fmtDec(energy.pct, 0), limit: fmtDec(energy.limitW / 1000, 1) }) : DASH;
  const fill = ok && isNum(energy.pct) ? clamp01(energy.pct / GAUGE_MAX_PCT) : 0;
  // The 100 % tick and its "limite" label only exist with a contract limit.
  const hasLimit = Boolean(energy) && isNum(energy.limitW) && energy.limitW > 0;
  return {
    kw, pctLine, fill, tier, message,
    tick: hasLimit ? 100 / GAUGE_MAX_PCT : null,
    limit: hasLimit ? t('energia.limit', { value: fmtDec(energy.limitW / 1000, 1) }) : null,
  };
}

// The statistics snapshot carries its own local hour and day of month (it can be minutes old, and
// older than the tablet's hour or day); the tablet clock is only a fallback for old payloads.
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const snapHour = (s, now) => (isInt(s.hour, 0, 23) ? s.hour : now.getHours());
const snapDay = (s, now) => (isInt(s.dayOfMonth, 1, 31) ? s.dayOfMonth : now.getDate());

// Staleness: the snapshot's epoch `at` (stats.js) read on the tablet's local calendar. After midnight,
// until the next poll (or for as long as the recorder keeps failing), the snapshot still describes
// yesterday: its "today" figures (Oggi, garage today, the hourly chart) read "—" / an empty chart, and
// "Questo mese" too once the month changed. Payloads without `at` are taken as current.
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
export function statsStale(stats, now) {
  if (!stats || !isNum(stats.at)) return { day: false, month: false };
  const taken = new Date(stats.at);
  const month = taken.getFullYear() !== now.getFullYear() || taken.getMonth() !== now.getMonth();
  return { day: month || !sameDay(taken, now), month };
}

// The statistics as usable on `now`: stale "today" values become null (rendered as "—").
function current(stats, now) {
  const s = stats || {};
  const st = statsStale(s, now);
  if (!st.day) return s;
  const out = { ...s, todayKwh: null, garageTodayKwh: null, usualDelta: null, hourly: Array(24).fill(null) };
  if (st.month) { out.monthKwh = null; out.garageMonthKwh = null; }
  return out;
}

// ---------- figures: Oggi · Questo mese · Garage ----------

export function figuresModel(stats, energy, now) {
  const s = current(stats, now);
  const today = isNum(s.todayKwh) ? fmtDec(s.todayKwh, 1) : DASH;
  let delta = null;
  if (isNum(s.todayKwh) && isNum(s.usualDelta) && Math.round(s.usualDelta * 10) !== 0) {
    const d = Math.round(s.usualDelta * 10) / 10;
    delta = d > 0
      ? { text: t('energia.vsUsual', { delta: `+${fmtDec(d, 1)}` }), tone: 'up' }
      : { text: t('energia.vsUsual', { delta: fmtDec(d, 1) }), tone: 'flat' };
  }
  const month = isNum(s.monthKwh) ? fmtDec(s.monthKwh, 1) : DASH;
  const perDay = isNum(s.monthKwh) ? t('energia.perDay', { value: fmtDec(s.monthKwh / snapDay(s, now), 1) }) : '';
  const garage = usable(energy) ? power(energy.garageW) : { value: DASH, unit: '' };
  return { today, delta, month, perDay, garage, garageSub: t('energia.garageToday', { value: fmtKwh(s.garageTodayKwh) }) };
}

// ---------- hourly chart ----------

// Rounds up to 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 × 10^n.
export function niceCeil(x) {
  if (!(x > 0)) return 1;
  const m = 10 ** Math.floor(Math.log10(x));
  for (const f of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    const v = Number((f * m).toPrecision(12));
    if (v >= x - 1e-12) return v;
  }
  return 10 * m;
}

// "media ultimi 8 lunedì" / "avg. last 8 Mondays": one plural text per weekday (0 = Sunday), so each
// language handles its own agreement (Italian: ultima domenica, ultimi sabati...).
export function avgLegend(days, weekday) {
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) return '';
  return t(`energia.avg.${weekday}`, { count: days });
}

const isHi = (v, avg) => isNum(v) && isNum(avg) && v > avg * HI_RATIO && v - avg > HI_MIN_KWH;

// bars[h] = { h, kind: 'past'|'current'|'future', v (kWh or null), hi }. The current hour is
// todayKwh − the completed hours (stats leave it null), never negative. Without hourly statistics
// (or with nothing but nulls) the chart is empty: all stubs, no current hour, no line.
export function chartModel(stats, now) {
  const s = current(stats, now);
  // No energy sensor or no recorder data: every hour null and no todayKwh -> empty chart.
  const hasData = Array.isArray(s.hourly) && s.hourly.length === 24 && (isNum(s.todayKwh) || s.hourly.some(isNum));
  const days = isNum(s.days) && s.days > 0 ? s.days : 0;
  const avg = hasData && days && Array.isArray(s.avgHourly) && s.avgHourly.length === 24
    ? s.avgHourly.map((v) => (isNum(v) ? v : 0)) : null;
  const hour = hasData ? snapHour(s, now) : null;
  let done = 0;
  const bars = [];
  for (let h = 0; h < 24; h++) {
    if (hour === null || h > hour) {
      bars.push({ h, kind: 'future', v: null, hi: false });
    } else if (h < hour) {
      const v = isNum(s.hourly[h]) ? s.hourly[h] : 0;
      done += v;
      bars.push({ h, kind: 'past', v, hi: false });
    } else {
      bars.push({ h, kind: 'current', v: null, hi: false });
    }
  }
  if (hour !== null) bars[hour].v = isNum(s.todayKwh) ? Math.max(0, s.todayKwh - done) : null;
  if (avg) for (const b of bars) b.hi = b.kind !== 'future' && isHi(b.v, avg[b.h]);
  let top = GRID_KWH;
  for (const b of bars) if (isNum(b.v) && b.v > top) top = b.v;
  if (avg) for (const v of avg) if (v > top) top = v;
  const max = niceCeil(top * HEADROOM);
  return {
    hour,
    bars,
    avg,
    max,
    grid: GRID_KWH <= max ? GRID_KWH : null,
    showHi: Boolean(avg),
    legendAvg: avg ? avgLegend(days, s.weekday) : null,
  };
}

const PAD = { top: 22, bottom: 24 }; // room for "adesso" above, x-labels (15 px) below
const GAP = 3; // per side, between bars
const MIN_BAR_H = 4;
const STUB_H = 4;
const NOW_HALF_W = 28; // half the width of the "adesso" label

// Pixel layout of a chartModel in a W × H box (SVG user units = CSS px).
export function layoutChart(model, W, H) {
  const w = Math.max(0, W || 0);
  const h = Math.max(0, H || 0);
  const base = Math.max(PAD.top, h - PAD.bottom);
  const ch = base - PAD.top;
  const bw = w / 24;
  const y = (v) => base - (clamp01(v / model.max) * ch);
  const bars = model.bars.map((b) => {
    const x = b.h * bw + GAP;
    const bwid = Math.max(0, bw - 2 * GAP);
    if (b.kind === 'future') return { x, y: base - STUB_H, w: bwid, h: STUB_H, cls: 'hb-stub' };
    const bh = Math.max(MIN_BAR_H, isNum(b.v) ? base - y(b.v) : 0);
    const cls = `hb${b.kind === 'current' ? ' hb-now' : ''}${b.hi ? ' hb-hi' : ''}`; // own names: Casa's .bar sets a CSS height
    return { x, y: base - bh, w: bwid, h: bh, cls };
  });
  let now = null;
  if (model.hour !== null) {
    const b = bars[model.hour];
    const cx = model.hour * bw + bw / 2;
    now = { x: Math.min(Math.max(cx, NOW_HALF_W), Math.max(NOW_HALF_W, w - NOW_HALF_W)), y: Math.max(16, b.y - 8) };
  }
  let step = '';
  if (model.avg) {
    step = model.avg.map((v, i) => `${i ? 'L' : 'M'}${i * bw} ${y(v)} L${(i + 1) * bw} ${y(v)}`).join(' ');
  }
  const labels = [0, 6, 12, 18].map((hh) => ({ x: hh * bw + bw / 2, y: h - 6, text: String(hh).padStart(2, '0') }));
  return {
    bars, now, step, labels,
    gridY: model.grid === null ? null : y(model.grid),
    pad: PAD, gap: GAP, minBarH: MIN_BAR_H, stubH: STUB_H, nowHalfW: NOW_HALF_W,
  };
}

// ---------- "Chi consuma in casa" ----------

// Sub-meters by current power (unavailable ones last, "—"), then "Altro". frac = share of the house
// power (mini-bar width); zero = nothing drawing (muted row).
export function listModel(energy) {
  if (!energy) return [];
  const ok = usable(energy);
  const house = ok && isNum(energy.houseW) && energy.houseW > 0 ? energy.houseW : 0;
  const row = (key, name, w, available) => {
    const live = ok && available && isNum(w);
    const p = power(live ? w : null);
    return {
      key,
      name,
      text: live ? `${p.value} ${p.unit}` : DASH,
      frac: live && house ? clamp01(w / house) : 0,
      zero: !live || w <= 0,
      w: live ? w : null,
    };
  };
  const subs = (Array.isArray(energy.subMeters) ? energy.subMeters : [])
    .map((m) => row(m.entityId, m.name || m.entityId, m.w, m.available !== false));
  const live = subs.filter((r) => r.w !== null).sort((a, b) => b.w - a.w);
  const dead = subs.filter((r) => r.w === null);
  return live.concat(dead, [row('altro', t('energia.other'), energy.altroW, true)]).map(({ w, ...r }) => r);
}

// No energy sensor configured at all (an empty install): the page shows its "not set up" state.
export const energiaEmpty = (view) => Boolean(view && view.setup && view.setup.energy === false);
