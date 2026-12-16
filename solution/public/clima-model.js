// Pure Clima page model (no DOM): chip strip, room visibility rule, 24 h chart scales, ticks and
// label thinning, gap splitting, cursor snapping and tooltip content/placement.
// Inputs: view.rooms[].climate / view.outside (current values, see view-model.js) and store.climate
// (24 h series, see stats.js: { resolution, rooms: [{ name, color, t: [[ms, v]], h: [[ms, v]] }] }).
// Series colours come from the payload by room name, never from an index.
// Must run on the Android 11 system WebView (Chromium ~90).

import { fmtTemp, fmtHum, fmtDec, fmtClock } from './format.js';
import { t } from './i18n.js';

const DASH = '—';
const HOUR = 3600000;
export const DAY_MS = 24 * HOUR;
export const RES_MS = { '5minute': 300000, hour: HOUR };
export const MIN_LABEL_GAP = 28; // px between y labels
export const TICK_EVERY_H = 4;
const STEP = { t: 1, h: 5 };
const NICE = [1, 2, 5, 10, 20, 50, 100];
const HEX = /^#[0-9a-fA-F]{6}$/;

// Plot padding inside the chart box: y labels on the right, hour labels below.
export const PAD = { l: 4, r: 52, t: 12, b: 30 };
const LABEL_HALF_W = 21; // half the width of a 15 px "HH:00" label
const ADESSO_W = 52; // width of "adesso" at 15 px (right-aligned at the plot's right edge)
const TIP_GAP = 16;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const safeColor = (c) => (typeof c === 'string' && HEX.test(c) ? c : null);
const r1 = (v) => Math.round(v * 10) / 10;

export const resolutionMs = (climate) => (climate && RES_MS[climate.resolution]) || RES_MS['5minute'];

function eachPoint(climate, fn) {
  const rooms = climate && Array.isArray(climate.rooms) ? climate.rooms : [];
  for (const r of rooms) {
    for (const key of ['t', 'h']) {
      const arr = r && Array.isArray(r[key]) ? r[key] : [];
      for (const p of arr) if (Array.isArray(p) && isNum(p[0])) fn(p);
    }
  }
}

// x domain: the 24 h before the latest sample (the snapshot's "now"), else before fallbackNow.
export function xDomain(climate, fallbackNow) {
  let x1 = -Infinity;
  eachPoint(climate, (p) => { if (p[0] > x1) x1 = p[0]; });
  if (x1 === -Infinity) x1 = fallbackNow;
  return { x0: x1 - DAY_MS, x1 };
}

function payloadRoom(climate, name) {
  const rooms = climate && Array.isArray(climate.rooms) ? climate.rooms : [];
  return rooms.find((r) => r && r.name === name) || null;
}

// ---------- chips ----------

export function chipsModel(view, climate, hidden) {
  if (!view) return { rooms: [], outside: null };
  const hid = new Set(hidden || []);
  const rooms = (Array.isArray(view.rooms) ? view.rooms : [])
    .filter((r) => r && r.climate)
    .map((r) => {
      const p = payloadRoom(climate, r.name);
      return {
        name: r.name,
        color: p ? safeColor(p.color) : null,
        temp: fmtTemp(r.climate.temp),
        hum: fmtHum(r.climate.humidity),
        hidden: hid.has(r.name),
      };
    });
  const o = view.outside;
  const outside = o
    ? { label: o.label ? t('clima.outsideLabel', { label: o.label }) : t('clima.outside'), temp: fmtTemp(o.temp), hum: fmtHum(o.humidity) }
    : null;
  return { rooms, outside };
}

// Tapping a chip toggles its line. `names` are the chips; `plotted` the chips with points in the
// current mode (default: all chips). Hiding is refused (the same array is returned) when it would
// leave no plotted line visible; showing is always allowed.
export function toggleHidden(hidden, name, names, plotted) {
  const cur = (hidden || []).slice();
  const i = cur.indexOf(name);
  if (i >= 0) {
    cur.splice(i, 1);
    return cur;
  }
  if (!names.includes(name)) return hidden || [];
  const withData = plotted || names;
  const visible = withData.filter((n) => names.includes(n) && !cur.includes(n));
  if (visible.length === 1 && visible[0] === name) return hidden || [];
  cur.push(name);
  return cur;
}

// After a mode switch or new data: when every room with points in the current mode is hidden,
// show them again (the chart never ends up with zero lines). Otherwise `hidden` is returned as is.
export function revealIfAllHidden(hidden, plotted) {
  const cur = hidden || [];
  if (!plotted || !plotted.length || !plotted.every((n) => cur.includes(n))) return cur;
  return cur.filter((n) => !plotted.includes(n));
}

// ---------- series ----------

// Visible series for mode 't' | 'h': not hidden, optionally limited to `names` (the chips),
// points from x0 on with finite values, in time order.
export function visibleSeries(climate, mode, hidden, x0, names) {
  const rooms = climate && Array.isArray(climate.rooms) ? climate.rooms : [];
  const hid = new Set(hidden || []);
  const only = names ? new Set(names) : null;
  const key = mode === 'h' ? 'h' : 't';
  return rooms
    .filter((r) => r && !hid.has(r.name) && (!only || only.has(r.name)))
    .map((r) => ({
      name: r.name,
      color: safeColor(r.color),
      points: (Array.isArray(r[key]) ? r[key] : [])
        .filter((p) => Array.isArray(p) && isNum(p[0]) && isNum(p[1]) && p[0] >= x0)
        .sort((a, b) => a[0] - b[0]),
    }));
}

// Splits a line where two samples are more than 2× the resolution apart.
export function splitGaps(points, resMs) {
  const out = [];
  let seg = null;
  let prev = null;
  for (const p of points) {
    if (!seg || p[0] - prev > 2 * resMs) {
      seg = [];
      out.push(seg);
    }
    seg.push(p);
    prev = p[0];
  }
  return out;
}

// ---------- y scale ----------

// y domain from the visible series only, padded by a quarter step and rounded out to the step
// (1° for temperature, 5 % for humidity). null without points.
export function yDomain(series, mode) {
  const step = STEP[mode === 'h' ? 'h' : 't'];
  let min = Infinity;
  let max = -Infinity;
  for (const s of series) {
    for (const p of s.points) {
      if (p[1] < min) min = p[1];
      if (p[1] > max) max = p[1];
    }
  }
  if (min === Infinity) return null;
  const pad = step / 4;
  let lo = Math.floor((min - pad) / step) * step;
  let hi = Math.ceil((max + pad) / step) * step;
  if (mode === 'h') { // humidity lives in 0..100 %
    lo = Math.max(0, lo);
    hi = Math.min(100, hi);
  }
  if (hi <= lo) {
    if (mode === 'h' && lo >= 100) lo = 100 - step;
    else hi = lo + step;
  }
  return { lo, hi, step };
}

// y label values: multiples of step × k, with k the smallest of 1, 2, 5, 10 … keeping the labels
// at least MIN_LABEL_GAP px apart on a plot plotH px tall.
export function yTicks(dom, plotH) {
  const span = dom.hi - dom.lo;
  if (!(span > 0) || !(plotH > 0)) return [];
  const perStep = (dom.step / span) * plotH;
  const k = NICE.find((n) => n * perStep >= MIN_LABEL_GAP) || NICE[NICE.length - 1];
  const every = dom.step * k;
  const out = [];
  for (let v = Math.ceil(dom.lo / every - 1e-9) * every; v <= dom.hi + 1e-9; v += every) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

// ---------- x ticks ----------

// Real local full hours (00, 04, 08 …) between x0 and x1, labelled "HH:00". On DST days the
// local hour is what counts (a skipped 02:00 has no tick; a repeated hour is not a multiple of 4).
export function timeTicks(x0, x1) {
  const out = [];
  const d = new Date(x0);
  if (d.getMinutes() || d.getSeconds() || d.getMilliseconds()) {
    d.setMinutes(0, 0, 0);
    d.setTime(d.getTime() + HOUR);
  }
  for (let t = d.getTime(); t <= x1; t += HOUR) {
    const h = new Date(t);
    if (h.getMinutes() !== 0) continue; // DST oddities in half-hour zones
    if (h.getHours() % TICK_EVERY_H === 0) out.push({ t, label: `${String(h.getHours()).padStart(2, '0')}:00` });
  }
  return out;
}

// ---------- cursor ----------

export function sampleTimes(series) {
  const set = new Set();
  for (const s of series) for (const p of s.points) set.add(p[0]);
  return Array.from(set).sort((a, b) => a - b);
}

// Closest sample time (the earlier one on a tie); null without samples.
export function nearestTime(times, t) {
  if (!times.length) return null;
  let lo = 0;
  let hi = times.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  return Math.abs(times[hi] - t) < Math.abs(t - times[lo]) ? times[hi] : times[lo];
}

export function valuesAt(series, ts) {
  return series.map((s) => {
    const p = s.points.find((q) => q[0] === ts);
    return { name: s.name, color: s.color, value: p ? p[1] : null };
  });
}

export function tooltipModel(series, ts, mode) {
  const fmt = mode === 'h' ? fmtHum : fmtTemp;
  return {
    time: fmtClock(new Date(ts)),
    rows: valuesAt(series, ts).map((v) => ({ name: v.name, color: v.color, value: v.value, text: v.value === null ? DASH : fmt(v.value) })),
  };
}

// Tooltip position inside a chart W px wide: right of the cursor (left of it when it would not
// fit), above the cursor points; below them when they sit in the top third of the plot
// (top..bottom). When the preferred side has no room (it would cover the lines), the other side
// of the points is tried before clamping. Always kept inside the chart.
export function placeTooltip({ px, ys, tipW, tipH, W, top, bottom, gap = TIP_GAP }) {
  let left = px + gap;
  if (left + tipW > W) left = px - gap - tipW;
  left = Math.max(0, Math.min(W - tipW, left));
  if (!ys.length) return { left, top: Math.max(0, top), flipped: false };
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const above = minY - gap - tipH;
  const below = maxY + gap;
  const fitsAbove = above >= 0;
  const fitsBelow = below + tipH <= bottom;
  let flipped = minY < top + (bottom - top) / 3;
  if (flipped && !fitsBelow && fitsAbove) flipped = false;
  else if (!flipped && !fitsAbove && fitsBelow) flipped = true;
  const y = Math.max(0, Math.min(bottom - tipH, flipped ? below : above));
  return { left, top: y, flipped };
}

// ---------- layout ----------

// Pixel layout of the chart at its real size W × H: plot box, scales, one path per visible series
// (subpaths split at gaps; a lone sample is a dot-length segment), y gridlines and labels on the
// right, hour tick marks with "HH:00" labels (dropped where they would hit "adesso" or the left edge)
// and "adesso" at the right edge. `empty` when no visible series has points.
export function layoutChart({ series, mode, x0, x1, resMs }, W, H) {
  const plot = { l: PAD.l, r: Math.max(PAD.l + 1, W - PAD.r), t: PAD.t, b: Math.max(PAD.t + 1, H - PAD.b) };
  const span = x1 - x0 || 1;
  const x = (t) => plot.l + ((t - x0) / span) * (plot.r - plot.l);
  const dom = yDomain(series, mode);
  const out = { plot, x, y: () => plot.b, dom, empty: !dom, paths: [], grid: [], yLabels: [], ticks: [], xLabels: [] };
  if (!dom) return out;
  const y = (v) => plot.b - ((v - dom.lo) / (dom.hi - dom.lo)) * (plot.b - plot.t);
  out.y = y;
  const unit = mode === 'h' ? '%' : '°';
  for (const v of yTicks(dom, plot.b - plot.t)) {
    const yy = y(v);
    out.grid.push(yy);
    out.yLabels.push({ x: plot.r + 10, y: yy + 5, text: `${fmtDec(v, 0)}${unit}` });
  }
  for (const s of series) {
    let d = '';
    for (const seg of splitGaps(s.points, resMs)) {
      d += `M${r1(x(seg[0][0]))} ${r1(y(seg[0][1]))}`;
      if (seg.length === 1) d += 'h0.01';
      for (let i = 1; i < seg.length; i++) d += `L${r1(x(seg[i][0]))} ${r1(y(seg[i][1]))}`;
    }
    if (d) out.paths.push({ name: s.name, color: s.color, d });
  }
  const adessoLeft = plot.r - ADESSO_W;
  for (const k of timeTicks(x0, x1)) {
    const xx = x(k.t);
    out.ticks.push(xx);
    if (xx - LABEL_HALF_W < 0 || xx + LABEL_HALF_W > adessoLeft - 8) continue;
    out.xLabels.push({ x: xx, y: H - 6, text: k.label, anchor: 'middle' });
  }
  out.xLabels.push({ x: plot.r, y: H - 6, text: t('chart.now'), anchor: 'end', now: true });
  return out;
}

// No temperature or humidity sensor configured at all: the page shows its "not set up" state.
export const climaEmpty = (view) => Boolean(view && view.setup && view.setup.climate === false);
