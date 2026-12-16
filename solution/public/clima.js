// Clima page: chip strip (one chip per room with sensors + "Fuori · {città}") and the "Ultime 24 ore"
// chart with the Temperatura / Umidità switch. Logic lives in clima-model.js; this file builds the
// DOM once (the chart is one inline SVG sized to its box in real pixels) and patches it in place.
// The chart owns horizontal drags (data-owns-drag): press or drag shows a cursor snapped to the
// nearest sample with a tooltip; it hides 4 s after release. While it shows, the chart carries
// data-cursor-active, which pauses the shell's return-to-Casa timer.
// Must run on the Android 11 system WebView (Chromium ~90).

import {
  xDomain, chipsModel, toggleHidden, visibleSeries, layoutChart, sampleTimes, nearestTime,
  tooltipModel, placeTooltip, resolutionMs, revealIfAllHidden, climaEmpty,
} from './clima-model.js';
import { drop, check } from './icons.js';
import { t, applyTexts } from './i18n.js';
import { emptyHtml, showEmpty } from './empty-state.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const CURSOR_HIDE_MS = 4000;
const NEUTRAL = 'var(--border-strong)';
const CHIP_M = 250; // chip width (px) below which the strip goes compact
const CHIP_S = 170; // ... and dense

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const px = (v) => Math.round(v * 10) / 10;

function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}
function setAttr(el, name, value) {
  const v = String(value);
  if (el.getAttribute(name) !== v) el.setAttribute(name, v);
}
function svgEl(tag, attrs, parent) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const k of Object.keys(attrs)) el.setAttribute(k, attrs[k]);
  parent.appendChild(el);
  return el;
}
// Keeps exactly n children of `tag` in group g (reused in place) and returns them.
function sync(g, n, tag, attrs = {}) {
  while (g.childNodes.length > n) g.removeChild(g.lastChild);
  while (g.childNodes.length < n) svgEl(tag, attrs, g);
  return Array.prototype.slice.call(g.childNodes);
}

const PAGE_HTML =
  emptyHtml() +
  '<div class="cl-strip"></div>' +
  '<div class="ecard cl-card">' +
  '<div class="cl-head"><h2 class="disp cl-title" data-i18n="clima.last24"></h2>' +
  '<div class="cl-seg"><button type="button" class="cl-segb sel" data-m="t" aria-pressed="true" data-i18n="clima.temperature"></button>' +
  '<button type="button" class="cl-segb" data-m="h" aria-pressed="false" data-i18n="clima.humidity"></button></div></div>' +
  '<div class="cl-chart" data-owns-drag>' +
  '<div class="cl-empty disp" hidden>—</div>' +
  '<div class="cl-tip num" hidden><div class="cl-tip-t"></div><div class="cl-tip-rows"></div></div>' +
  '</div>' +
  '</div>';

export function createClimaPage() {
  let els = null;
  let svg = null; // { root, grid, lines, ticks, xl, yl, cur, curLine, dots }
  let store = null;
  let mode = 't';
  let hidden = []; // room names hidden from the chart (session memory)
  let chips = { rooms: [], outside: null };
  let chipKey = null;
  let layout = null; // last layoutChart result
  let series = [];
  let times = [];
  let cursorT = null;
  let dragId = null;
  let hideTimer = null;

  const page = { id: 'clima', title: t('page.clima'), stamp: true, root: null, section: null, render };

  function build() {
    page.root.innerHTML = PAGE_HTML;
    applyTexts(page.root);
    const q = (sel) => page.root.querySelector(sel);
    els = {
      strip: q('.cl-strip'), chart: q('.cl-chart'), empty: q('.cl-empty'),
      tip: q('.cl-tip'), tipT: q('.cl-tip-t'), tipRows: q('.cl-tip-rows'),
      segs: Array.prototype.slice.call(page.root.querySelectorAll('.cl-segb')),
    };
    const root = svgEl('svg', { class: 'cl-svg', role: 'img', 'aria-label': t('clima.last24') }, els.chart);
    els.chart.insertBefore(root, els.chart.firstChild);
    svg = {
      root,
      grid: svgEl('g', { class: 'cl-grid' }, root),
      ticks: svgEl('g', { class: 'cl-ticks' }, root),
      lines: svgEl('g', { class: 'cl-lines' }, root),
      yl: svgEl('g', { class: 'cl-yl' }, root),
      xl: svgEl('g', { class: 'cl-xl' }, root),
      cur: svgEl('g', { class: 'cl-cur' }, root),
    };
    svg.curLine = svgEl('line', { class: 'cl-cur-line' }, svg.cur);
    svg.dots = svgEl('g', {}, svg.cur);

    els.strip.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-room]');
      if (!b) return;
      const names = chips.rooms.map((r) => r.name);
      const next = toggleHidden(hidden, b.dataset.room, names, plottedNames(names));
      if (next === hidden) {
        nope(b); // the last visible line stays: brief feedback, no text
        return;
      }
      hidden = next;
      draw();
    });
    els.strip.addEventListener('animationend', (e) => {
      if (e.target.classList && e.target.classList.contains('cl-nope')) e.target.classList.remove('cl-nope');
    });
    els.segs.forEach((b) => b.addEventListener('click', () => {
      if (mode === b.dataset.m) return;
      mode = b.dataset.m;
      els.segs.forEach((x) => {
        x.classList.toggle('sel', x === b);
        x.setAttribute('aria-pressed', x === b ? 'true' : 'false');
      });
      draw();
    }));

    const c = els.chart;
    c.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary || e.button > 0) return;
      dragId = e.pointerId;
      clearTimeout(hideTimer);
      try { c.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
      moveTo(e);
    });
    c.addEventListener('pointermove', (e) => { if (e.pointerId === dragId) moveTo(e); });
    const release = (e) => {
      if (e.pointerId !== dragId) return;
      dragId = null;
      clearTimeout(hideTimer);
      hideTimer = setTimeout(hideCursor, CURSOR_HIDE_MS);
    };
    c.addEventListener('pointerup', release);
    c.addEventListener('pointercancel', release);
    c.addEventListener('lostpointercapture', release);

    if (window.ResizeObserver) {
      new ResizeObserver(() => drawChart()).observe(els.chart);
      new ResizeObserver(() => fitStrip()).observe(els.strip);
    } else {
      window.addEventListener('resize', () => { fitStrip(); drawChart(); });
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { fitStrip(); drawChart(); });
  }

  // ---------- chips ----------

  function renderChips() {
    chips = chipsModel(store.view, store.climate, hidden);
    const key = chips.rooms.map((r) => r.name).join('\n') + (chips.outside ? '\nfuori' : '');
    if (key !== chipKey) {
      chipKey = key;
      els.strip.innerHTML = chips.rooms.map((r) =>
        `<button type="button" class="cl-chip" data-room="${esc(r.name)}">` +
        '<span class="cl-sq"></span>' +
        `<span class="cl-ctx"><span class="cl-name">${esc(r.name)}</span>` +
        `<span class="cl-vals"><span class="disp cl-t"></span><span class="cl-h num">${drop(16)}<span></span></span></span></span>` +
        `<span class="cl-vis">${check(18)}</span></button>`).join('') +
        (chips.outside
          ? '<div class="cl-chip cl-out"><span class="cl-ctx"><span class="cl-name"></span>' +
            `<span class="cl-vals"><span class="disp cl-t"></span><span class="cl-h num">${drop(16)}<span></span></span></span></span></div>`
          : '');
      fitStrip();
    }
    const nodes = els.strip.children;
    chips.rooms.forEach((r, i) => {
      const n = nodes[i];
      n.classList.toggle('hid', r.hidden);
      setAttr(n, 'aria-pressed', r.hidden ? 'false' : 'true');
      setAttr(n, 'aria-label', t(r.hidden ? 'clima.chipShow' : 'clima.chipHide', { name: r.name }));
      const bg = r.color || NEUTRAL;
      const sq = n.querySelector('.cl-sq');
      if (sq.style.background !== bg) sq.style.background = bg;
      setText(n.querySelector('.cl-t'), r.temp);
      setText(n.querySelector('.cl-h > span'), r.hum);
    });
    if (chips.outside) {
      const n = nodes[chips.rooms.length];
      setText(n.querySelector('.cl-name'), chips.outside.label);
      setText(n.querySelector('.cl-t'), chips.outside.temp);
      setText(n.querySelector('.cl-h > span'), chips.outside.hum);
    }
  }

  // Rooms with points in the current mode (the lines that can be the last visible one).
  function plottedNames(names) {
    const { x0 } = xDomain(store.climate, Date.now());
    return visibleSeries(store.climate, mode, [], x0, names).filter((x) => x.points.length).map((x) => x.name);
  }

  function nope(chip) {
    chip.classList.remove('cl-nope');
    void chip.offsetWidth; // restart the animation
    chip.classList.add('cl-nope');
  }

  // Compact / dense chips when many share the row (no wrap, no scroll).
  function fitStrip() {
    if (!els) return;
    const n = els.strip.children.length;
    const w = n ? els.strip.clientWidth / n : Infinity;
    els.strip.classList.toggle('cl-m', w < CHIP_M && w >= CHIP_S);
    els.strip.classList.toggle('cl-s', w < CHIP_S);
  }

  // ---------- chart ----------

  function drawChart() {
    if (!els || !store) return;
    const W = els.chart.clientWidth;
    const H = els.chart.clientHeight;
    if (!W || !H) return;
    setAttr(svg.root, 'width', W);
    setAttr(svg.root, 'height', H);
    setAttr(svg.root, 'viewBox', `0 0 ${W} ${H}`);
    const climate = store.climate;
    const { x0, x1 } = xDomain(climate, Date.now());
    const names = store.view ? chips.rooms.map((r) => r.name) : undefined;
    series = visibleSeries(climate, mode, hidden, x0, names);
    times = sampleTimes(series);
    const l = layoutChart({ series, mode, x0, x1, resMs: resolutionMs(climate) }, W, H);
    l.x0 = x0;
    l.x1 = x1;
    layout = l;
    els.empty.hidden = !l.empty;
    svg.root.style.display = l.empty ? 'none' : '';

    sync(svg.grid, l.grid.length, 'line').forEach((ln, i) => {
      setAttr(ln, 'x1', l.plot.l);
      setAttr(ln, 'x2', l.plot.r);
      setAttr(ln, 'y1', px(l.grid[i]));
      setAttr(ln, 'y2', px(l.grid[i]));
    });
    sync(svg.ticks, l.empty ? 0 : l.ticks.length, 'line').forEach((ln, i) => {
      setAttr(ln, 'x1', px(l.ticks[i]));
      setAttr(ln, 'x2', px(l.ticks[i]));
      setAttr(ln, 'y1', l.plot.b);
      setAttr(ln, 'y2', l.plot.b + 5);
    });
    sync(svg.lines, l.paths.length, 'path').forEach((p, i) => {
      setAttr(p, 'd', l.paths[i].d);
      const c = l.paths[i].color || NEUTRAL;
      if (p.style.stroke !== c) p.style.stroke = c;
    });
    sync(svg.yl, l.yLabels.length, 'text').forEach((t, i) => {
      setAttr(t, 'x', px(l.yLabels[i].x));
      setAttr(t, 'y', px(l.yLabels[i].y));
      setText(t, l.yLabels[i].text);
    });
    const xl = l.empty ? [] : l.xLabels;
    sync(svg.xl, xl.length, 'text').forEach((t, i) => {
      setAttr(t, 'x', px(xl[i].x));
      setAttr(t, 'y', px(xl[i].y));
      setAttr(t, 'text-anchor', xl[i].anchor);
      setAttr(t, 'class', xl[i].now ? 'cl-now' : '');
      setText(t, xl[i].text);
    });
    drawCursor();
  }

  function moveTo(e) {
    if (!layout || layout.empty || !times.length) return;
    const rect = els.chart.getBoundingClientRect();
    const xp = e.clientX - rect.left;
    const l = layout;
    const t = l.x0 + ((xp - l.plot.l) / (l.plot.r - l.plot.l)) * (l.x1 - l.x0);
    const snapped = nearestTime(times, t);
    if (snapped === cursorT) return;
    cursorT = snapped;
    drawCursor();
  }

  function hideCursor() {
    clearTimeout(hideTimer);
    hideTimer = null;
    dragId = null;
    cursorT = null;
    drawCursor();
  }

  function drawCursor() {
    const l = layout;
    if (cursorT !== null && l && !l.empty && times.length) cursorT = nearestTime(times, cursorT);
    const show = cursorT !== null && Boolean(l) && !l.empty;
    if (show !== els.chart.hasAttribute('data-cursor-active')) {
      if (show) els.chart.setAttribute('data-cursor-active', '');
      else els.chart.removeAttribute('data-cursor-active');
    }
    svg.cur.style.display = show ? '' : 'none';
    els.tip.hidden = !show;
    if (!show) return;
    const cx = px(l.x(cursorT));
    setAttr(svg.curLine, 'x1', cx);
    setAttr(svg.curLine, 'x2', cx);
    setAttr(svg.curLine, 'y1', l.plot.t);
    setAttr(svg.curLine, 'y2', l.plot.b);
    const tm = tooltipModel(series, cursorT, mode);
    const pts = tm.rows.filter((r) => r.value !== null);
    const ys = pts.map((r) => l.y(r.value));
    sync(svg.dots, pts.length, 'circle', { r: 7 }).forEach((c, i) => {
      setAttr(c, 'cx', cx);
      setAttr(c, 'cy', px(ys[i]));
      const fill = pts[i].color || NEUTRAL;
      if (c.style.fill !== fill) c.style.fill = fill;
    });
    setText(els.tipT, tm.time);
    els.tipRows.innerHTML = tm.rows.map((r) =>
      `<div class="cl-tip-r"><i style="background:${r.color || NEUTRAL}"></i><span class="cl-tip-n">${esc(r.name)}</span><b>${esc(r.text)}</b></div>`).join('');
    const p = placeTooltip({
      px: cx, ys, tipW: els.tip.offsetWidth, tipH: els.tip.offsetHeight,
      W: els.chart.clientWidth, top: l.plot.t, bottom: l.plot.b,
    });
    els.tip.style.left = `${px(p.left)}px`;
    els.tip.style.top = `${px(p.top)}px`;
    els.tip.classList.toggle('flipped', p.flipped);
  }

  function draw() {
    const names = store.view ? chipsModel(store.view, store.climate, []).rooms.map((r) => r.name) : undefined;
    hidden = revealIfAllHidden(hidden, plottedNames(names));
    renderChips();
    drawChart();
  }

  function render(s) {
    store = s;
    if (!els) build();
    // Nothing set up (an empty install): only the "not set up" block.
    const empty = climaEmpty(s.view);
    showEmpty(page.root.querySelector('.empty-state'), empty ? { title: t('clima.emptyTitle'), line: t('clima.emptyLine') } : null);
    for (const c of page.root.querySelectorAll('.cl-strip, .cl-card')) c.hidden = empty;
    if (empty) return;
    // Off screen or offline: no cursor (it would pause the idle timer of another page).
    if (cursorT !== null && page.section && page.section.getAttribute('aria-hidden') === 'true') hideCursor();
    draw();
  }

  return page;
}
