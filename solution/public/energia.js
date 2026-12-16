// Energia page: "Al contatore adesso" meter card, the wide card (Oggi · Questo mese · Garage and the
// "Oggi, ora per ora" chart) and "Chi consuma in casa". Logic lives in energia-model.js; this file
// builds the DOM once (the chart is one inline SVG) and patches it in place on every render.
// The two columns sit in a stretching grid, so the wide card's bottom meets the list card's.
// Must run on the Android 11 system WebView (Chromium ~90).

import { meterModel, figuresModel, chartModel, layoutChart, listModel, energiaEmpty } from './energia-model.js';
import { emptyHtml, showEmpty } from './empty-state.js';
import { t, applyTexts } from './i18n.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const TIERS = ['calm', 'watch', 'near', 'over'];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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
const px = (v) => Math.round(v * 10) / 10;

const PAGE_HTML =
  emptyHtml() +
  '<div class="en-col">' +
  '<div class="ecard meter calm">' +
  '<div class="mrow"><span data-i18n="energia.meterNow"></span><span class="mu num m-pct"></span></div>' +
  '<div class="mnum"><span class="big2 disp m-kw"></span><span class="unit m-unit">kW</span></div>' +
  '<div class="gwrap"><div class="gauge"><i class="m-fill"></i></div><div class="tick"></div></div>' +
  '<div class="glab"><span class="mu num m-limit"></span></div>' +
  '<div class="m-msg num"></div>' +
  '</div>' +
  '<div class="ecard ewide">' +
  '<div class="stats">' +
  '<div><div class="k" data-i18n="energia.today"></div><div class="v disp"><span class="f-today"></span> <small class="f-today-u">kWh</small></div><div class="s num f-delta"></div></div>' +
  '<div><div class="k" data-i18n="energia.month"></div><div class="v disp"><span class="f-month"></span> <small class="f-month-u">kWh</small></div><div class="s num f-perday"></div></div>' +
  '<div class="st-garage"><div class="k" data-i18n="energia.garage"></div><div class="v disp"><span class="f-garage"></span> <small class="f-garage-u"></small></div><div class="s num f-garage-sub"></div></div>' +
  '</div>' +
  '<div class="lgd"><span data-i18n="energia.hourly"></span><span class="lgd-r">' +
  '<span class="li"><i class="sw-today"></i><span data-i18n="energia.legendToday"></span></span>' +
  '<span class="li l-hi"><i class="sw-hi"></i><span data-i18n="energia.legendHigh"></span></span>' +
  '<span class="li l-avg"><i class="sw-avg"></i><span class="num l-avg-t"></span></span>' +
  '</span></div>' +
  '<div class="hours"></div>' +
  '</div>' +
  '</div>' +
  '<div class="ecard elist-card"><h2 class="disp elist-title" data-i18n="energia.whoUses"></h2><div class="elist"></div></div>';

export function createEnergiaPage() {
  let els = null;
  let chart = null; // SVG parts
  let model = null; // last chartModel
  let listKey = null;

  const page = { id: 'energia', title: t('page.energia'), stamp: true, root: null, section: null, render };

  function build() {
    page.root.innerHTML = PAGE_HTML;
    applyTexts(page.root);
    const q = (sel) => page.root.querySelector(sel);
    els = {
      meter: q('.meter'), pct: q('.m-pct'), kw: q('.m-kw'), unit: q('.m-unit'), fill: q('.m-fill'), tick: q('.tick'), glab: q('.glab'), limit: q('.m-limit'), msg: q('.m-msg'),
      today: q('.f-today'), todayU: q('.f-today-u'), delta: q('.f-delta'),
      month: q('.f-month'), monthU: q('.f-month-u'), perDay: q('.f-perday'),
      garage: q('.f-garage'), garageU: q('.f-garage-u'), garageSub: q('.f-garage-sub'),
      lHi: q('.l-hi'), lAvg: q('.l-avg'), lAvgT: q('.l-avg-t'),
      hours: q('.hours'), list: q('.elist'),
    };
    buildChart();
    if (window.ResizeObserver) new ResizeObserver(() => drawChart()).observe(els.hours);
    else window.addEventListener('resize', () => drawChart());
  }

  function buildChart() {
    const svg = svgEl('svg', { class: 'hchart', role: 'img', 'aria-label': t('energia.hourly') }, els.hours);
    const grid = svgEl('line', { class: 'h-grid', x1: 0, x2: 0, y1: 0, y2: 0 }, svg);
    const gridLabel = svgEl('text', { class: 'h-glab', x: 2, y: 0 }, svg);
    gridLabel.textContent = '1 kWh';
    const bars = [];
    for (let h = 0; h < 24; h++) bars.push(svgEl('rect', { rx: 4, class: 'hb-stub' }, svg));
    const step = svgEl('path', { class: 'h-avg', d: '' }, svg);
    const now = svgEl('text', { class: 'h-now', 'text-anchor': 'middle' }, svg);
    now.textContent = t('chart.now');
    const labels = [];
    for (let i = 0; i < 4; i++) labels.push(svgEl('text', { class: 'h-x', 'text-anchor': 'middle' }, svg));
    chart = { svg, grid, gridLabel, bars, step, now, labels };
  }

  function drawChart() {
    if (!chart || !model) return;
    const W = els.hours.clientWidth;
    const H = els.hours.clientHeight;
    setAttr(chart.svg, 'width', W);
    setAttr(chart.svg, 'height', H);
    setAttr(chart.svg, 'viewBox', `0 0 ${W} ${H}`);
    const l = layoutChart(model, W, H);
    l.bars.forEach((b, i) => {
      const r = chart.bars[i];
      setAttr(r, 'x', px(b.x));
      setAttr(r, 'y', px(b.y));
      setAttr(r, 'width', px(b.w));
      setAttr(r, 'height', px(b.h));
      setAttr(r, 'rx', b.cls === 'hb-stub' ? 2 : 4);
      setAttr(r, 'class', b.cls);
    });
    const showGrid = l.gridY !== null;
    chart.grid.style.display = showGrid ? '' : 'none';
    chart.gridLabel.style.display = showGrid ? '' : 'none';
    if (showGrid) {
      setAttr(chart.grid, 'x2', W);
      setAttr(chart.grid, 'y1', px(l.gridY));
      setAttr(chart.grid, 'y2', px(l.gridY));
      setAttr(chart.gridLabel, 'y', px(l.gridY - 7));
    }
    setAttr(chart.step, 'd', l.step);
    chart.step.style.display = l.step ? '' : 'none';
    chart.now.style.display = l.now ? '' : 'none';
    if (l.now) {
      setAttr(chart.now, 'x', px(l.now.x));
      setAttr(chart.now, 'y', px(l.now.y));
    }
    l.labels.forEach((lab, i) => {
      const t = chart.labels[i];
      setAttr(t, 'x', px(lab.x));
      setAttr(t, 'y', px(lab.y));
      setText(t, lab.text);
    });
  }

  function renderMeter(energy) {
    const m = meterModel(energy);
    for (const t of TIERS) els.meter.classList.toggle(t, t === m.tier);
    setText(els.pct, m.pctLine);
    setText(els.kw, m.kw);
    els.unit.hidden = m.kw === '—';
    els.fill.style.width = `${(m.fill * 100).toFixed(2)}%`;
    els.tick.hidden = m.tick === null;
    els.glab.hidden = m.limit === null;
    if (m.tick !== null) {
      const left = `${(m.tick * 100).toFixed(3)}%`;
      els.tick.style.left = left;
      els.limit.style.left = left;
    }
    setText(els.limit, m.limit || '');
    setText(els.msg, m.message);
  }

  function renderFigures(stats, energy) {
    const f = figuresModel(stats, energy, new Date());
    setText(els.today, f.today);
    els.todayU.hidden = f.today === '—';
    setText(els.delta, f.delta ? f.delta.text : '');
    els.delta.classList.toggle('up', Boolean(f.delta && f.delta.tone === 'up'));
    setText(els.month, f.month);
    els.monthU.hidden = f.month === '—';
    setText(els.perDay, f.perDay);
    setText(els.garage, f.garage.value);
    setText(els.garageU, f.garage.unit);
    els.garageU.hidden = !f.garage.unit;
    setText(els.garageSub, f.garageSub);
  }

  function renderList(energy) {
    const rows = listModel(energy);
    const key = rows.map((r) => `${r.key}\t${r.name}`).join('\n'); // names are only written on rebuild
    if (key !== listKey) {
      listKey = key;
      els.list.innerHTML = rows.map((r) =>
        `<div class="lrow" data-key="${esc(r.key)}"><b class="lrow-n">${esc(r.name)}</b>` +
        '<div class="mini"><i></i></div><em class="num"></em></div>').join('');
    }
    const nodes = els.list.children;
    rows.forEach((r, i) => {
      const n = nodes[i];
      n.classList.toggle('zero', r.zero);
      n.querySelector('.mini i').style.width = `${(r.frac * 100).toFixed(2)}%`;
      setText(n.querySelector('em'), r.text);
    });
  }

  function render(store) {
    if (!els) build();
    // Nothing set up (an empty install): only the "not set up" block.
    const empty = energiaEmpty(store.view);
    showEmpty(page.root.querySelector('.empty-state'), empty ? { title: t('energia.emptyTitle'), line: t('energia.emptyLine') } : null);
    for (const c of page.root.querySelectorAll('.en-col, .elist-card')) c.hidden = empty;
    if (empty) return;
    const energy = store.view ? store.view.energy : null;
    renderMeter(energy);
    renderFigures(store.energy, energy);
    model = chartModel(store.energy, new Date());
    els.lHi.hidden = !model.showHi;
    els.lAvg.hidden = !model.legendAvg;
    setText(els.lAvgT, model.legendAvg || '');
    drawChart();
    renderList(energy);
  }

  return page;
}
