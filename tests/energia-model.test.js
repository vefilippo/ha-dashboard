import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  GAUGE_MAX_PCT,
  niceCeil,
  avgLegend,
  energiaEmpty,
  meterModel,
  figuresModel,
  chartModel,
  layoutChart,
  listModel,
  statsStale,
} from '../solution/public/energia-model.js';
import { useLanguage } from './helpers/lang.js';

useLanguage('it'); // these tests pin the Italian texts (tests/panel-english.test.js covers English)

const M = '−'; // real minus sign

const energy = (over = {}) => ({
  available: true, houseW: 1600, garageW: 2, meterW: 1602, limitW: 4500, pct: 36, tier: 'calm',
  subMeters: [], altroW: 1600, ...over,
});

// 10:30 on Monday 14 December 2026, local time
const NOW = new Date(2026, 11, 14, 10, 30);

const hourlyUpTo = (hour, values) => Array.from({ length: 24 }, (_, h) => (h < hour ? (values[h] ?? 0) : null));
const stats = (over = {}) => ({
  todayKwh: 4.0,
  monthKwh: 186.4,
  hourly: hourlyUpTo(10, [0.2, 0.2, 0.2, 0.2, 0.2, 0.3, 0.4, 0.9, 0.5, 0.5]),
  avgHourly: Array(24).fill(0.3),
  usualDelta: 0.9,
  weekday: 1,
  days: 8,
  garageTodayKwh: 0.1,
  garageMonthKwh: 2.4,
  ...over,
});

// ---------- meter ----------

test('meterModel: kW one decimal, "{p}% di {l} kW", gauge to 120 % with the tick at 100 %', () => {
  const m = meterModel(energy({ meterW: 1845, pct: 41 }));
  assert.equal(m.kw, '1,8');
  assert.equal(m.pctLine, '41% di 4,5 kW');
  assert.equal(m.tier, 'calm');
  assert.equal(m.message, 'Tutto tranquillo.');
  assert.equal(GAUGE_MAX_PCT, 120);
  assert.ok(Math.abs(m.fill - 41 / 120) < 1e-9);
  assert.ok(Math.abs(m.tick - 100 / 120) < 1e-9);
  assert.equal(m.limit, 'limite 4,5 kW');
});

test('meterModel: no tick and no limit label without a contract limit', () => {
  for (const e of [null, energy({ limitW: 0 }), energy({ limitW: null })]) {
    const m = meterModel(e);
    assert.equal(m.tick, null);
    assert.equal(m.limit, null);
  }
  assert.equal(meterModel(energy({ available: false })).limit, 'limite 4,5 kW');
});

test('meterModel: tiers and copy follow the server tier', () => {
  assert.equal(meterModel(energy({ meterW: 3510, pct: 78, tier: 'watch' })).message, 'Occhio: sei al 78%.');
  const near = meterModel(energy({ meterW: 4230, pct: 94, tier: 'near' }));
  assert.equal(near.tier, 'near');
  assert.equal(near.message, 'Sei a 4,2 kW su 4,5. Aspetta prima di accendere altro.');
  const over = meterModel(energy({ meterW: 6705, pct: 149, tier: 'over' }));
  assert.equal(over.tier, 'over');
  assert.equal(over.message, 'Oltre il limite: 6,7 kW su 4,5. Spegni qualcosa.');
  assert.equal(over.fill, 1); // clamped at 120 %
  assert.equal(over.pctLine, '149% di 4,5 kW');
});

test('meterModel: missing or unavailable energy reads "—", calm, empty gauge', () => {
  for (const e of [null, undefined, energy({ available: false })]) {
    const m = meterModel(e);
    assert.equal(m.kw, '—');
    assert.equal(m.pctLine, '—');
    assert.equal(m.fill, 0);
    assert.equal(m.tier, 'calm');
    assert.equal(m.message, '—');
  }
  assert.equal(meterModel(energy({ pct: -5 })).fill, 0);
});

// ---------- figures ----------

test('figuresModel: Oggi, Questo mese with the daily average, Garage now and today', () => {
  const f = figuresModel(stats(), energy({ garageW: 2 }), NOW);
  assert.equal(f.today, '4,0');
  assert.deepEqual(f.delta, { text: '+0,9 rispetto al solito', tone: 'up' });
  assert.equal(f.month, '186,4');
  assert.equal(f.perDay, '13,3 al giorno'); // 186,4 / 14 days
  assert.deepEqual(f.garage, { value: '2', unit: 'W' });
  assert.equal(f.garageSub, 'oggi 0,1 kWh');
});

test('figuresModel: "al giorno" divides by the snapshot\'s day of month, tablet clock only as fallback', () => {
  // snapshot from 23:57 on the 31st, tablet already at 00:02 on the 1st
  const late = stats({ monthKwh: 310, hour: 23, dayOfMonth: 31 });
  assert.equal(figuresModel(late, energy(), new Date(2027, 0, 1, 0, 2)).perDay, '10,0 al giorno');
  // snapshot from 00:02 on the 1st
  assert.equal(figuresModel(stats({ monthKwh: 0.3, hour: 0, dayOfMonth: 1 }), energy(), new Date(2027, 0, 1, 0, 4)).perDay, '0,3 al giorno');
  // old payload without dayOfMonth
  assert.equal(figuresModel(stats({ monthKwh: 140 }), energy(), NOW).perDay, '10,0 al giorno');
});

test('figuresModel: garage from 1 kW shows kW with one decimal', () => {
  assert.deepEqual(figuresModel(stats(), energy({ garageW: 4000 }), NOW).garage, { value: '4,0', unit: 'kW' });
  assert.deepEqual(figuresModel(stats(), energy({ garageW: 999 }), NOW).garage, { value: '999', unit: 'W' });
});

test('figuresModel: "rispetto al solito" is pesca only above usual, muted otherwise, hidden without data', () => {
  assert.deepEqual(figuresModel(stats({ usualDelta: -0.4 }), energy(), NOW).delta, { text: `${M}0,4 rispetto al solito`, tone: 'flat' });
  assert.equal(figuresModel(stats({ usualDelta: 0 }), energy(), NOW).delta, null); // exactly as usual: no line
  assert.equal(figuresModel(stats({ usualDelta: 0.04 }), energy(), NOW).delta, null);
  assert.equal(figuresModel(stats({ usualDelta: null }), energy(), NOW).delta, null);
  assert.equal(figuresModel(stats({ todayKwh: null }), energy(), NOW).delta, null);
});

test('figuresModel: missing statistics and energy read "—" and never throw', () => {
  const f = figuresModel(null, null, NOW);
  assert.equal(f.today, '—');
  assert.equal(f.delta, null);
  assert.equal(f.month, '—');
  assert.equal(f.perDay, '');
  assert.deepEqual(f.garage, { value: '—', unit: '' });
  assert.equal(f.garageSub, 'oggi —');
  const g = figuresModel(stats({ todayKwh: null, monthKwh: null, garageTodayKwh: null }), energy({ available: false }), NOW);
  assert.equal(g.today, '—');
  assert.equal(g.month, '—');
  assert.equal(g.perDay, '');
  assert.deepEqual(g.garage, { value: '—', unit: '' });
  assert.equal(g.garageSub, 'oggi —');
});

// ---------- chart ----------

test('niceCeil: rounds up to 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8 × 10^n', () => {
  assert.equal(niceCeil(1.15), 1.5);
  assert.equal(niceCeil(1.5), 1.5);
  assert.equal(niceCeil(2.07), 2.5);
  assert.equal(niceCeil(3.45), 4);
  assert.equal(niceCeil(9.2), 10);
  assert.equal(niceCeil(11.5), 15);
  assert.equal(niceCeil(0.4), 0.4);
});

test('chartModel: past, current (todayKwh − completed hours) and future bars', () => {
  const c = chartModel(stats(), NOW);
  assert.equal(c.hour, 10);
  assert.equal(c.bars.length, 24);
  assert.deepEqual(c.bars.slice(0, 10).map((b) => b.kind), Array(10).fill('past'));
  assert.equal(c.bars[10].kind, 'current');
  assert.ok(Math.abs(c.bars[10].v - (4.0 - 3.6)) < 1e-9);
  assert.deepEqual(c.bars.slice(11).map((b) => b.kind), Array(13).fill('future'));
  assert.equal(c.bars[11].v, null);
});

test('chartModel: the current hour comes from the snapshot, not the tablet clock (10:57 -> 11:02)', () => {
  const snap = stats({ hour: 10 }); // taken at 10:57: hours 0..9 completed, 10 running
  const c = chartModel(snap, new Date(2026, 11, 14, 11, 2));
  assert.equal(c.hour, 10);
  assert.equal(c.bars[10].kind, 'current');
  assert.ok(Math.abs(c.bars[10].v - 0.4) < 1e-9); // not hour 10's data shifted onto 11
  assert.equal(c.bars[11].kind, 'future');
  assert.equal(c.bars[11].hi, false);
});

test('chartModel: yesterday\'s 23:57 snapshot seen at 00:02 on the 1st keeps its own hour', () => {
  const hourly = hourlyUpTo(23, Array(23).fill(0.4));
  const snap = stats({ hourly, todayKwh: 9.6, hour: 23, dayOfMonth: 31 });
  const c = chartModel(snap, new Date(2027, 0, 1, 0, 2));
  assert.equal(c.hour, 23);
  assert.equal(c.bars[0].kind, 'past');
  assert.ok(Math.abs(c.bars[23].v - 0.4) < 1e-9);
  // a fresh snapshot right after midnight: nothing yet
  const fresh = chartModel(stats({ hourly: Array(24).fill(null), todayKwh: 0, hour: 0, dayOfMonth: 1 }), new Date(2027, 0, 1, 0, 2));
  assert.equal(fresh.hour, 0);
  assert.equal(fresh.bars[0].v, 0);
  assert.ok(fresh.bars.slice(1).every((b) => b.kind === 'future'));
});

test('stale snapshot: after midnight yesterday\'s figures read "—" and the chart is empty', () => {
  const at = new Date(2026, 11, 14, 23, 57).getTime();
  const hourly = hourlyUpTo(23, Array(23).fill(0.4));
  const snap = stats({ hourly, todayKwh: 9.6, hour: 23, dayOfMonth: 14, at });
  // same day: unchanged
  const same = new Date(2026, 11, 14, 23, 59);
  assert.deepEqual(statsStale(snap, same), { day: false, month: false });
  assert.equal(figuresModel(snap, energy(), same).today, '9,6');
  assert.equal(chartModel(snap, same).hour, 23);
  // next day, 00:02: Oggi, its delta and garage today read "—"; the month (same month) stays
  const next = new Date(2026, 11, 15, 0, 2);
  assert.deepEqual(statsStale(snap, next), { day: true, month: false });
  const f = figuresModel(snap, energy(), next);
  assert.equal(f.today, '—');
  assert.equal(f.delta, null);
  assert.equal(f.month, '186,4');
  assert.equal(f.garageSub, 'oggi —');
  const c = chartModel(snap, next);
  assert.equal(c.hour, null); // no current hour, no "adesso"
  assert.ok(c.bars.every((b) => b.kind === 'future'));
  assert.equal(c.avg, null);
});

test('stale snapshot: a new month also dashes "Questo mese"; payloads without at are taken as current', () => {
  const snap = stats({ hour: 23, dayOfMonth: 31, at: new Date(2026, 11, 31, 23, 58).getTime() });
  const ny = new Date(2027, 0, 1, 0, 1);
  assert.deepEqual(statsStale(snap, ny), { day: true, month: true });
  const f = figuresModel(snap, energy(), ny);
  assert.equal(f.today, '—');
  assert.equal(f.month, '—');
  assert.equal(f.perDay, '');
  const old = stats({ hour: 10 });
  assert.deepEqual(statsStale(old, new Date(2026, 11, 20)), { day: false, month: false });
  assert.deepEqual(statsStale(null, NOW), { day: false, month: false });
  assert.equal(figuresModel(old, energy(), new Date(2026, 11, 20)).today, '4,0');
});

test('chartModel: an invalid snapshot hour falls back to the tablet clock', () => {
  for (const hour of [undefined, null, -1, 24, 3.5, '10']) assert.equal(chartModel(stats({ hour }), NOW).hour, 10);
});

test('chartModel: current hour clamps at 0 and is null without todayKwh', () => {
  assert.equal(chartModel(stats({ todayKwh: 3.0 }), NOW).bars[10].v, 0);
  assert.equal(chartModel(stats({ todayKwh: null }), NOW).bars[10].v, null);
});

test('chartModel: above average = more than 30 % and more than 0,2 kWh over the hour average', () => {
  const avg = Array(24).fill(0.5);
  avg[1] = 0.1;
  const hourly = hourlyUpTo(10, [0.71, 0.35, 0.66, 0.7, 0.5]);
  const c = chartModel(stats({ hourly, avgHourly: avg, todayKwh: 10 }), NOW);
  assert.equal(c.bars[0].hi, true); // +0,21 and +42 %
  assert.equal(c.bars[1].hi, true); // +0,25 and +250 %
  assert.equal(c.bars[2].hi, false); // +0,16: under 0,2 kWh
  assert.equal(c.bars[3].hi, false); // exactly 0,2 kWh over: not more than
  assert.equal(c.bars[4].hi, false);
  assert.equal(c.bars[10].hi, true); // current hour follows the same rule
  assert.equal(c.bars[11].hi, false);
  // +0,25 kWh but only +25 %
  const d = chartModel(stats({ hourly: hourlyUpTo(10, [1.25]), avgHourly: Array(24).fill(1), todayKwh: 1.25 }), NOW);
  assert.equal(d.bars[0].hi, false);
});

test('chartModel: y-scale = max(hourly, current, average, 1) × 1,15 rounded up; gridline at 1 kWh', () => {
  assert.equal(chartModel(stats(), NOW).max, 1.5); // max 0,9 -> 1 -> 1,15 -> 1,5
  const avg = Array(24).fill(0.3);
  avg[19] = 1.9;
  assert.equal(chartModel(stats({ avgHourly: avg }), NOW).max, 2.5); // 1,9 × 1,15 = 2,185
  assert.equal(chartModel(stats({ todayKwh: 7.6 }), NOW).max, 5); // current 4,0 × 1,15 = 4,6
  assert.equal(chartModel(stats(), NOW).grid, 1);
});

test('chartModel: step line and legend from the same-weekday average; hidden without days', () => {
  const c = chartModel(stats(), NOW);
  assert.equal(c.avg.length, 24);
  assert.equal(c.legendAvg, 'media ultimi 8 lunedì');
  assert.equal(chartModel(stats({ days: 1, weekday: 0 }), NOW).legendAvg, 'media ultima domenica');
  assert.equal(c.showHi, true);
  for (const days of [0, null, undefined]) {
    const z = chartModel(stats({ days, avgHourly: Array(24).fill(0) }), NOW);
    assert.equal(z.avg, null);
    assert.equal(z.legendAvg, null);
    assert.equal(z.showHi, false);
    assert.ok(z.bars.every((b) => !b.hi));
  }
});

test('chartModel: no statistics -> empty chart (all stubs, no current hour, no line)', () => {
  const unconfigured = { todayKwh: null, monthKwh: null, hourly: Array(24).fill(null), avgHourly: Array(24).fill(0), usualDelta: null, weekday: 2, days: 0 };
  for (const s of [null, undefined, {}, stats({ hourly: null }), unconfigured]) {
    const c = chartModel(s, NOW);
    assert.equal(c.bars.length, 24);
    assert.ok(c.bars.every((b) => b.kind === 'future' && b.v === null && !b.hi));
    assert.equal(c.hour, null);
    assert.equal(c.avg, null);
    assert.equal(c.legendAvg, null);
    assert.equal(c.max, 1.5);
  }
});

test('layoutChart: bar rects, stubs, current-hour label, step path, gridline, x-labels', () => {
  const c = chartModel(stats(), NOW);
  const W = 480;
  const H = 200;
  const l = layoutChart(c, W, H);
  const bw = W / 24;
  const base = H - l.pad.bottom;
  const ch = base - l.pad.top;
  assert.equal(l.bars.length, 24);
  // past bar 7 (0,9 kWh of a 1,5 scale)
  const b7 = l.bars[7];
  assert.ok(Math.abs(b7.h - (0.9 / 1.5) * ch) < 1e-6);
  assert.ok(Math.abs(b7.y + b7.h - base) < 1e-6);
  assert.ok(Math.abs(b7.x - (7 * bw + l.gap)) < 1e-6);
  assert.equal(b7.cls, 'hb hb-hi'); // 0,9 vs 0,3
  assert.equal(l.bars[0].cls, 'hb');
  assert.equal(l.bars[10].cls, 'hb hb-now'); // 0,4 vs 0,3 -> +33 % but only +0,1 kWh
  assert.equal(l.bars[11].cls, 'hb-stub');
  assert.equal(l.bars[11].h, l.stubH);
  assert.ok(l.bars[0].h >= l.minBarH);
  // "adesso" above the current bar, kept inside the chart
  assert.ok(l.now);
  assert.ok(Math.abs(l.now.x - (10 * bw + bw / 2)) < 1e-6);
  assert.ok(l.now.y < l.bars[10].y);
  // gridline at 1 kWh
  assert.ok(Math.abs(l.gridY - (base - ch / 1.5)) < 1e-6);
  // step path: 24 horizontal steps
  assert.match(l.step, /^M0 /);
  assert.equal((l.step.match(/L/g) || []).length, 24 * 2 - 1);
  assert.deepEqual(l.labels.map((x) => x.text), ['00', '06', '12', '18']);
  assert.ok(Math.abs(l.labels[1].x - (6 * bw + bw / 2)) < 1e-6);
});

test('layoutChart: "adesso" stays inside the edges, no path without average, no current without stats', () => {
  const late = chartModel(stats({ hourly: hourlyUpTo(23, []), todayKwh: 0.2 }), new Date(2026, 11, 14, 23, 50));
  const l = layoutChart(late, 300, 160);
  assert.ok(l.now.x <= 300 - l.nowHalfW);
  const early = layoutChart(chartModel(stats({ hourly: hourlyUpTo(0, []), todayKwh: 0 }), new Date(2026, 11, 14, 0, 5)), 300, 160);
  assert.ok(early.now.x >= early.nowHalfW);
  assert.equal(early.bars[0].cls, 'hb hb-now');
  assert.equal(early.bars[0].h, early.minBarH);
  const none = layoutChart(chartModel(null, NOW), 300, 160);
  assert.equal(none.now, null);
  assert.equal(none.step, '');
  assert.ok(none.bars.every((b) => b.cls === 'hb-stub'));
  assert.equal(layoutChart(chartModel(stats({ days: 0 }), NOW), 300, 160).step, '');
});

test('layoutChart: degenerate sizes never throw', () => {
  const l = layoutChart(chartModel(stats(), NOW), 0, 0);
  assert.equal(l.bars.length, 24);
  assert.ok(l.bars.every((b) => b.w >= 0 && b.h >= 0));
});

test('avgLegend: Italian agreement for N >= 2 and N = 1 (weekday 0 = Sunday)', () => {
  for (const [i, d] of [[1, 'lunedì'], [2, 'martedì'], [3, 'mercoledì'], [4, 'giovedì'], [5, 'venerdì']]) {
    assert.equal(avgLegend(8, i), `media ultimi 8 ${d}`);
    assert.equal(avgLegend(1, i), `media ultimo ${d}`);
  }
  assert.equal(avgLegend(2, 6), 'media ultimi 2 sabati');
  assert.equal(avgLegend(20, 0), 'media ultime 20 domeniche');
  assert.equal(avgLegend(1, 6), 'media ultimo sabato');
  assert.equal(avgLegend(1, 0), 'media ultima domenica');
  assert.equal(avgLegend(8, 'x'), '', 'no weekday: no legend text');
});

// ---------- "Chi consuma in casa" ----------

const sub = (name, w, available = true) => ({ entityId: `sensor.${name.toLowerCase()}`, name, w, available });

test('listModel: sorted by W, unavailable last with "—", Altro last; bars relative to the house', () => {
  const rows = listModel(energy({
    houseW: 2000,
    subMeters: [sub('Studio', 118), sub('Lavatrice', 650), sub('Forno', 0, false), sub('NAS', 20), sub('Forno grande', 1200)],
    altroW: 12,
  }));
  assert.deepEqual(rows.map((r) => r.name), ['Forno grande', 'Lavatrice', 'Studio', 'NAS', 'Forno', 'Altro']);
  assert.deepEqual(rows.map((r) => r.text), ['1,2 kW', '650 W', '118 W', '20 W', '—', '12 W']);
  assert.equal(rows[1].frac, 650 / 2000);
  assert.equal(rows[4].frac, 0);
  assert.equal(rows[4].zero, true);
  assert.equal(rows[5].key, 'altro');
  assert.equal(rows[0].key, 'sensor.forno grande');
});

test('listModel: zero rows are muted, fractions clamp to 0..1, no house power gives empty bars', () => {
  const rows = listModel(energy({ houseW: 100, subMeters: [sub('TV', 0), sub('Forno', 400)], altroW: 0 }));
  assert.equal(rows[0].frac, 1);
  assert.equal(rows[1].zero, true);
  assert.equal(rows[2].zero, true);
  assert.ok(listModel(energy({ houseW: 0, subMeters: [sub('TV', 5)], altroW: 0 })).every((r) => r.frac === 0));
});

test('listModel: no energy -> no rows; unavailable energy -> every value "—"', () => {
  assert.deepEqual(listModel(null), []);
  const rows = listModel(energy({ available: false, subMeters: [sub('TV', 5)], altroW: 0 }));
  assert.deepEqual(rows.map((r) => r.text), ['—', '—']);
  assert.ok(rows.every((r) => r.frac === 0 && r.zero));
});

test('energia scripts avoid APIs newer than Chromium 90', () => {
  for (const f of ['energia-model.js', 'energia.js']) {
    const src = fs.readFileSync(new URL(`../solution/public/${f}`, import.meta.url), 'utf8');
    for (const re of [/Object\.hasOwn\b/, /\.at\(/, /structuredClone/, /\.findLast/, /\.toSorted/, /\?\?=|\|\|=|&&=/, /\binert\b/, /:has\(/]) {
      assert.doesNotMatch(src, re, `${f} uses ${re}`);
    }
  }
});

test('empty install: energiaEmpty only when no energy sensor is configured', () => {
  assert.equal(energiaEmpty({ setup: { energy: false, climate: true } }), true);
  assert.equal(energiaEmpty({ setup: { energy: true, climate: false } }), false);
  assert.equal(energiaEmpty(null), false, 'no view yet: not "empty"');
});
