import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  RES_MS,
  MIN_LABEL_GAP,
  resolutionMs,
  xDomain,
  chipsModel,
  toggleHidden,
  revealIfAllHidden,
  visibleSeries,
  splitGaps,
  yDomain,
  yTicks,
  timeTicks,
  sampleTimes,
  nearestTime,
  valuesAt,
  placeTooltip,
  layoutChart,
  tooltipModel,
  climaEmpty,
} from '../solution/public/clima-model.js';
import { useLanguage } from './helpers/lang.js';

useLanguage('it'); // these tests pin the Italian texts (tests/panel-english.test.js covers English)

const M = '−'; // real minus sign
const MIN5 = 300000;
const HOUR = 3600000;
// 14:20 on Tuesday 15 December 2026, local time
const NOW = new Date(2026, 11, 15, 14, 20).getTime();

// n samples every `step` ms ending at `end`, values from fn(i)
const series = (n, step, end, fn) => Array.from({ length: n }, (_, i) => [end - (n - 1 - i) * step, fn(i)]);

const climate = (over = {}) => ({
  resolution: '5minute',
  rooms: [
    { name: 'Sala', color: '#F3B489', t: series(4, MIN5, NOW, (i) => 21 + i * 0.5), h: series(4, MIN5, NOW, (i) => 40 + i) },
    { name: 'Camera', color: '#E8A0C0', t: series(4, MIN5, NOW, (i) => 19 + i * 0.1), h: series(4, MIN5, NOW, (i) => 50 + i) },
  ],
  ...over,
});

const view = (over = {}) => ({
  rooms: [
    { name: 'Ingresso', climate: null },
    { name: 'Sala', climate: { temp: 23.3, humidity: 28 } },
    { name: 'Camera', climate: { temp: -1.25, humidity: null } },
    { name: 'Studio', climate: { temp: 22, humidity: 40 } },
  ],
  outside: { temp: 1.1, humidity: 86, label: 'Roma' },
  ...over,
});

// ---------- domain ----------

test('resolutionMs: 5minute and hour, default 5 minutes', () => {
  assert.equal(resolutionMs({ resolution: '5minute' }), RES_MS['5minute']);
  assert.equal(resolutionMs({ resolution: 'hour' }), HOUR);
  assert.equal(resolutionMs(null), MIN5);
  assert.equal(resolutionMs({ resolution: 'day' }), MIN5);
});

test('xDomain: now is the latest timestamp in the payload, 24 h window', () => {
  const c = climate();
  c.rooms[1].h.push([NOW + MIN5, 55]);
  const d = xDomain(c, 0);
  assert.equal(d.x1, NOW + MIN5);
  assert.equal(d.x0, NOW + MIN5 - 24 * HOUR);
});

test('xDomain: falls back to the given clock without samples', () => {
  assert.deepEqual(xDomain(null, NOW), { x0: NOW - 24 * HOUR, x1: NOW });
  assert.deepEqual(xDomain({ resolution: 'hour', rooms: [{ name: 'Sala', color: '#F3B489', t: [], h: [] }] }, NOW), { x0: NOW - 24 * HOUR, x1: NOW });
});

// ---------- chips ----------

test('chipsModel: one chip per room with climate, colour from the payload by name', () => {
  const m = chipsModel(view(), climate(), []);
  assert.deepEqual(m.rooms.map((r) => r.name), ['Sala', 'Camera', 'Studio']);
  assert.equal(m.rooms[0].color, '#F3B489');
  assert.equal(m.rooms[1].color, '#E8A0C0');
  assert.equal(m.rooms[2].color, null, 'no series in the payload -> neutral');
  assert.equal(m.rooms[0].temp, '23,3°');
  assert.equal(m.rooms[0].hum, '28%');
  assert.equal(m.rooms[1].temp, `${M}1,3°`);
  assert.equal(m.rooms[1].hum, '—');
  assert.equal(m.rooms[0].hidden, false);
});

test('chipsModel: colour is taken by name, never by index; bad colours become neutral', () => {
  const c = climate();
  c.rooms.reverse();
  c.rooms[0].color = 'red;background:url(x)';
  const m = chipsModel(view(), c, []);
  assert.equal(m.rooms[0].color, '#F3B489');
  assert.equal(m.rooms[1].color, null);
});

test('chipsModel: hidden rooms flagged; outside chip label and values', () => {
  const m = chipsModel(view(), climate(), ['Camera']);
  assert.equal(m.rooms[1].hidden, true);
  assert.deepEqual(m.outside, { label: 'Fuori · Roma', temp: '1,1°', hum: '86%' });
  assert.equal(chipsModel(view({ outside: null }), null, []).outside, null);
  assert.equal(chipsModel(view({ outside: { temp: null, humidity: 80, label: '' } }), null, []).outside.label, 'Fuori');
});

test('chipsModel: no view -> no chips', () => {
  assert.deepEqual(chipsModel(null, climate(), []), { rooms: [], outside: null });
});

test('toggleHidden: hides and shows a room', () => {
  const names = ['Sala', 'Camera', 'Studio'];
  assert.deepEqual(toggleHidden([], 'Sala', names), ['Sala']);
  assert.deepEqual(toggleHidden(['Sala', 'Camera'], 'Sala', names), ['Camera']);
});

test('toggleHidden: the last visible line cannot be hidden', () => {
  const names = ['Sala', 'Camera'];
  assert.deepEqual(toggleHidden(['Camera'], 'Sala', names), ['Camera']);
  assert.deepEqual(toggleHidden([], 'Sala', ['Sala']), []);
  // stale hidden names (rooms no longer in the view) do not count as visible
  assert.deepEqual(toggleHidden(['Camera', 'Gone'], 'Sala', names), ['Camera', 'Gone']);
});

test('toggleHidden: only rooms with points in the current mode count as visible lines', () => {
  const names = ['Sala', 'Camera', 'Studio'];
  // Studio has no humidity: Sala is the last plotted line
  assert.deepEqual(toggleHidden(['Camera'], 'Sala', names, ['Sala', 'Camera']), ['Camera']);
  // a room without points can always be hidden
  assert.deepEqual(toggleHidden(['Camera'], 'Studio', names, ['Sala', 'Camera']), ['Camera', 'Studio']);
  // showing is always allowed
  assert.deepEqual(toggleHidden(['Camera'], 'Camera', names, ['Sala']), []);
});

// ---------- series ----------

test('visibleSeries: skips hidden rooms, picks t or h, drops points before x0 and bad values', () => {
  const c = climate();
  c.rooms[0].t.unshift([NOW - 25 * HOUR, 30]);
  c.rooms[0].t.push([NOW + 1, null]);
  const s = visibleSeries(c, 't', ['Camera'], NOW - 24 * HOUR);
  assert.equal(s.length, 1);
  assert.equal(s[0].name, 'Sala');
  assert.equal(s[0].color, '#F3B489');
  assert.equal(s[0].points.length, 4);
  assert.equal(visibleSeries(c, 'h', [], 0)[1].points[0][1], 50);
  assert.deepEqual(visibleSeries(null, 't', [], 0), []);
});

test('visibleSeries: only rooms that are chips (shown in the view) when names given', () => {
  const s = visibleSeries(climate(), 't', [], 0, ['Camera']);
  assert.deepEqual(s.map((x) => x.name), ['Camera']);
});

test('splitGaps: breaks the line where samples are more than 2x the resolution apart', () => {
  const pts = [[0, 1], [MIN5, 2], [2 * MIN5, 3], [5 * MIN5, 4], [6 * MIN5, 5]];
  assert.deepEqual(splitGaps(pts, MIN5), [[[0, 1], [MIN5, 2], [2 * MIN5, 3]], [[5 * MIN5, 4], [6 * MIN5, 5]]]);
  // exactly 2x is not a gap
  assert.equal(splitGaps([[0, 1], [2 * MIN5, 2]], MIN5).length, 1);
  assert.deepEqual(splitGaps([], MIN5), []);
});

// ---------- y scale ----------

test('yDomain: temperature padded to whole degrees from visible series', () => {
  const s = visibleSeries(climate(), 't', [], 0); // 19..19.3 and 21..22.5
  assert.deepEqual(yDomain(s, 't'), { lo: 18, hi: 23, step: 1 });
  const onlyCamera = visibleSeries(climate(), 't', ['Sala'], 0); // 19..19.3
  assert.deepEqual(yDomain(onlyCamera, 't'), { lo: 18, hi: 20, step: 1 });
});

test('yDomain: humidity in 5 % steps; null without points', () => {
  const s = visibleSeries(climate(), 'h', [], 0); // 40..53
  assert.deepEqual(yDomain(s, 'h'), { lo: 35, hi: 55, step: 5 });
  assert.equal(yDomain([], 't'), null);
  assert.equal(yDomain([{ name: 'x', color: null, points: [] }], 't'), null);
});

test('yDomain: humidity stays within 0..100 %', () => {
  const s = [{ name: 'x', color: null, points: [[0, 99], [1, 0]] }];
  assert.deepEqual(yDomain(s, 'h'), { lo: 0, hi: 100, step: 5 });
  const top = yDomain([{ name: 'x', color: null, points: [[0, 100], [1, 100]] }], 'h');
  assert.ok(top.lo < top.hi && top.hi <= 100);
  const bottom = yDomain([{ name: 'x', color: null, points: [[0, 0]] }], 'h');
  assert.ok(bottom.lo === 0 && bottom.hi > 0);
});

test('yDomain: a flat line still gets a span', () => {
  const s = [{ name: 'x', color: null, points: [[0, 20], [1, 20]] }];
  const d = yDomain(s, 't');
  assert.ok(d.lo < 20 && d.hi > 20);
});

test('yTicks: every step when there is room', () => {
  assert.deepEqual(yTicks({ lo: 18, hi: 23, step: 1 }, 400), [18, 19, 20, 21, 22, 23]);
});

test('yTicks: thinned to keep >= 28 px apart, multiples of the step', () => {
  const dom = { lo: 10, hi: 30, step: 1 };
  const t = yTicks(dom, 200); // 10 px per degree -> every 5 degrees
  assert.deepEqual(t, [10, 15, 20, 25, 30]);
  for (let i = 1; i < t.length; i++) assert.ok(((t[i] - t[i - 1]) / 20) * 200 >= MIN_LABEL_GAP);
  const h = yTicks({ lo: 35, hi: 65, step: 5 }, 120); // 20 px per 5 % -> every 10 %
  assert.deepEqual(h, [40, 50, 60]);
  assert.ok(h.every((v) => v % 5 === 0));
});

test('yTicks: negative temperatures', () => {
  assert.deepEqual(yTicks({ lo: -3, hi: 1, step: 1 }, 400), [-3, -2, -1, 0, 1]);
});

// ---------- x ticks ----------

test('timeTicks: real local full hours every 4 h, labels HH:00', () => {
  const x1 = NOW; // 14:20
  const t = timeTicks(x1 - 24 * HOUR, x1);
  assert.deepEqual(t.map((k) => k.label), ['16:00', '20:00', '00:00', '04:00', '08:00', '12:00']);
  for (const k of t) {
    const d = new Date(k.t);
    assert.equal(d.getMinutes(), 0);
    assert.equal(d.getHours() % 4, 0);
    assert.ok(k.t >= x1 - 24 * HOUR && k.t <= x1);
  }
});

test('timeTicks: a tick exactly at x0 is included', () => {
  const x1 = new Date(2026, 11, 15, 12, 0).getTime();
  const t = timeTicks(x1 - 24 * HOUR, x1);
  assert.equal(t[0].label, '12:00');
  assert.equal(t[t.length - 1].label, '12:00');
  assert.equal(t.length, 7);
});

test('timeTicks: DST days in Europe/Rome follow the local clock', () => {
  const tz = process.env.TZ;
  process.env.TZ = 'Europe/Rome';
  try {
    for (const [y, m, d, realGapH] of [[2026, 2, 29, 3], [2026, 9, 25, 5]]) {
      const x1 = new Date(y, m, d, 14, 20).getTime();
      const t = timeTicks(x1 - 24 * HOUR, x1);
      assert.deepEqual(t.map((k) => k.label), ['16:00', '20:00', '00:00', '04:00', '08:00', '12:00'], `${y}-${m + 1}-${d}`);
      for (const k of t) assert.equal(new Date(k.t).getMinutes(), 0);
      // 00:00 -> 04:00 spans 3 real hours in spring, 5 in autumn
      assert.equal((t[3].t - t[2].t) / HOUR, realGapH);
    }
  } finally {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
});

// ---------- cursor ----------

test('sampleTimes: sorted union of visible sample times', () => {
  const s = [
    { name: 'a', color: null, points: [[3, 1], [1, 1]] },
    { name: 'b', color: null, points: [[2, 1], [3, 1]] },
  ];
  assert.deepEqual(sampleTimes(s), [1, 2, 3]);
});

test('nearestTime: snaps to the closest sample', () => {
  const times = [0, 10, 20, 30];
  assert.equal(nearestTime(times, -5), 0);
  assert.equal(nearestTime(times, 14), 10);
  assert.equal(nearestTime(times, 16), 20);
  assert.equal(nearestTime(times, 15), 10);
  assert.equal(nearestTime(times, 99), 30);
  assert.equal(nearestTime([], 5), null);
});

test('valuesAt: exact value per visible series, null when missing', () => {
  const s = [
    { name: 'a', color: '#F3B489', points: [[1, 20.5], [2, 21]] },
    { name: 'b', color: null, points: [[1, 30]] },
  ];
  assert.deepEqual(valuesAt(s, 2), [{ name: 'a', color: '#F3B489', value: 21 }, { name: 'b', color: null, value: null }]);
});

test('tooltipModel: time HH:MM and one formatted line per visible room', () => {
  const s = visibleSeries(climate(), 't', [], 0);
  const m = tooltipModel(s, NOW, 't');
  assert.equal(m.time, '14:20');
  assert.deepEqual(m.rows.map((r) => [r.name, r.text]), [['Sala', '22,5°'], ['Camera', '19,3°']]);
  const h = tooltipModel(visibleSeries(climate(), 'h', [], 0), NOW - MIN5, 'h');
  assert.equal(h.time, '14:15');
  assert.deepEqual(h.rows.map((r) => r.text), ['42%', '52%']);
  const gap = tooltipModel([{ name: 'x', color: null, points: [[0, 1]] }], NOW, 't');
  assert.equal(gap.rows[0].text, '—');
});

test('placeTooltip: above the points on the right of the cursor', () => {
  const p = placeTooltip({ px: 100, ys: [300, 340], tipW: 150, tipH: 90, W: 800, top: 10, bottom: 400 });
  assert.equal(p.flipped, false);
  assert.equal(p.left, 116);
  assert.ok(p.top + 90 <= 300, 'tooltip bottom above the highest point');
  assert.ok(p.top >= 0);
});

test('placeTooltip: flips below when the values sit in the top third', () => {
  const p = placeTooltip({ px: 100, ys: [60, 120], tipW: 150, tipH: 90, W: 800, top: 10, bottom: 400 });
  assert.equal(p.flipped, true);
  assert.ok(p.top >= 120, 'below the lowest point');
  assert.ok(p.top + 90 <= 400);
});

test('placeTooltip: no room below -> above the points instead of covering them', () => {
  const p = placeTooltip({ px: 100, ys: [130, 330], tipW: 150, tipH: 90, W: 800, top: 10, bottom: 400 });
  assert.equal(p.flipped, false);
  assert.ok(p.top + 90 <= 130);
});

test('placeTooltip: no room above -> below the points', () => {
  const p = placeTooltip({ px: 100, ys: [160, 200], tipW: 150, tipH: 150, W: 800, top: 10, bottom: 400 });
  assert.equal(p.flipped, true);
  assert.ok(p.top >= 200);
});

test('placeTooltip: room on neither side -> preferred side clamped inside', () => {
  const p = placeTooltip({ px: 100, ys: [100, 330], tipW: 150, tipH: 90, W: 800, top: 10, bottom: 400 });
  assert.equal(p.flipped, true);
  assert.ok(p.top >= 0 && p.top + 90 <= 400);
});

test('placeTooltip: switches to the left side near the right edge and stays inside', () => {
  const p = placeTooltip({ px: 760, ys: [300], tipW: 150, tipH: 90, W: 800, top: 10, bottom: 400 });
  assert.equal(p.left, 760 - 16 - 150);
  const narrow = placeTooltip({ px: 100, ys: [300], tipW: 190, tipH: 90, W: 200, top: 10, bottom: 400 });
  assert.ok(narrow.left >= 0 && narrow.left + 190 <= 200);
});

test('placeTooltip: no values -> not flipped, inside the chart', () => {
  const p = placeTooltip({ px: 100, ys: [], tipW: 150, tipH: 90, W: 800, top: 10, bottom: 400 });
  assert.equal(p.flipped, false);
  assert.ok(p.top >= 0);
});

// ---------- layout ----------

test('layoutChart: scales map the domain onto the plot at real pixel size', () => {
  const c = climate();
  const { x0, x1 } = xDomain(c, 0);
  const s = visibleSeries(c, 't', [], x0);
  const l = layoutChart({ series: s, mode: 't', x0, x1, resMs: MIN5 }, 800, 400);
  assert.equal(l.empty, false);
  assert.equal(l.x(x0), l.plot.l);
  assert.equal(l.x(x1), l.plot.r);
  assert.equal(l.y(l.dom.lo), l.plot.b);
  assert.equal(l.y(l.dom.hi), l.plot.t);
  assert.ok(l.plot.r < 800 && l.plot.b < 400);
  assert.equal(l.paths.length, 2);
  assert.match(l.paths[0].d, /^M[\d.]+ [\d.]+(L[\d.]+ [\d.]+){3}$/);
  assert.ok(l.yLabels.every((k) => /^\d+°$/.test(k.text)));
  assert.ok(l.yLabels.every((k) => k.x > l.plot.r));
  assert.equal(l.xLabels[l.xLabels.length - 1].text, 'adesso');
  assert.equal(l.xLabels[l.xLabels.length - 1].anchor, 'end');
});

test('layoutChart: hour labels never collide with "adesso" or leave the chart', () => {
  const x1 = new Date(2026, 11, 15, 12, 10).getTime(); // a 12 tick 10 minutes before now
  const l = layoutChart({ series: [{ name: 'a', color: null, points: [[x1 - HOUR, 20], [x1, 21]] }], mode: 't', x0: x1 - 24 * HOUR, x1, resMs: MIN5 }, 600, 300);
  const hours = l.xLabels.filter((k) => k.text !== 'adesso');
  assert.ok(hours.length > 0);
  assert.ok(!hours.some((k) => k.text === '12:00'), 'the 12:00 tick next to "adesso" has no label');
  for (const k of hours) assert.ok(/^\d\d:00$/.test(k.text) && k.x - 21 >= 0 && k.x + 21 <= l.plot.r - 52 - 8);
  assert.ok(l.ticks.length >= hours.length);
});

test('layoutChart: gaps split the path into separate subpaths', () => {
  const pts = [[0, 20], [MIN5, 21], [10 * MIN5, 22], [11 * MIN5, 22]];
  const l = layoutChart({ series: [{ name: 'a', color: null, points: pts }], mode: 't', x0: 0, x1: 11 * MIN5, resMs: MIN5 }, 600, 300);
  assert.equal((l.paths[0].d.match(/M/g) || []).length, 2);
});

test('layoutChart: a lone sample between gaps is still drawn', () => {
  const pts = [[0, 20], [10 * MIN5, 22], [20 * MIN5, 22]];
  const l = layoutChart({ series: [{ name: 'a', color: null, points: pts }], mode: 't', x0: 0, x1: 20 * MIN5, resMs: MIN5 }, 600, 300);
  assert.equal((l.paths[0].d.match(/M/g) || []).length, 3);
  assert.match(l.paths[0].d, /^M[\d.]+ [\d.]+h0\.01M/, 'the lone first sample is a dot-length segment');
});

test('layoutChart: humidity labels in %, thinned on a short chart', () => {
  const s = [{ name: 'a', color: null, points: [[0, 20], [MIN5, 80]] }];
  const l = layoutChart({ series: s, mode: 'h', x0: 0, x1: MIN5, resMs: MIN5 }, 600, 160);
  assert.ok(l.yLabels.every((k) => /^\d+%$/.test(k.text)));
  for (let i = 1; i < l.yLabels.length; i++) assert.ok(Math.abs(l.yLabels[i].y - l.yLabels[i - 1].y) >= MIN_LABEL_GAP);
});

test('layoutChart: no points -> empty', () => {
  const l = layoutChart({ series: [], mode: 't', x0: 0, x1: HOUR, resMs: MIN5 }, 600, 300);
  assert.equal(l.empty, true);
  assert.deepEqual(l.paths, []);
  assert.deepEqual(l.yLabels, []);
});

test('revealIfAllHidden: unhides the plotted rooms only when all of them are hidden', () => {
  const h = ['Camera'];
  assert.equal(revealIfAllHidden(h, ['Camera', 'Studio']), h, 'one still visible: same array');
  assert.deepEqual(revealIfAllHidden(['Camera', 'Studio'], ['Camera', 'Studio']), []);
  // Mode switch: only Camera has humidity and it is hidden -> shown again; Studio stays hidden.
  assert.deepEqual(revealIfAllHidden(['Camera', 'Studio'], ['Camera']), ['Studio']);
  assert.deepEqual(revealIfAllHidden(['Camera'], []), ['Camera'], 'nothing plotted: unchanged');
  assert.deepEqual(revealIfAllHidden(null, ['Camera']), []);
});

test('clima page reconciles hidden rooms on every draw and clears cl-nope on animationend', () => {
  const js = fs.readFileSync(new URL('../solution/public/clima.js', import.meta.url), 'utf8');
  const draw = js.slice(js.indexOf('function draw()'), js.indexOf('function render('));
  assert.match(draw, /hidden = revealIfAllHidden\(hidden, plottedNames\(/);
  assert.ok(draw.indexOf('revealIfAllHidden') < draw.indexOf('renderChips()'));
  assert.match(js, /addEventListener\('animationend'[\s\S]{0,160}classList\.remove\('cl-nope'\)/);
});

test('empty install: climaEmpty only when no climate sensor is configured', () => {
  assert.equal(climaEmpty({ setup: { energy: true, climate: false } }), true);
  assert.equal(climaEmpty({ setup: { energy: false, climate: true } }), false);
  assert.equal(climaEmpty(null), false);
});
