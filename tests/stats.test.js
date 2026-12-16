process.env.TZ = 'Europe/Rome';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  localDayStart,
  sameWeekdaysBefore,
  hourlyChange,
  averageHourly,
  usualDelta,
  weekdayName,
  createStatsPoller,
} from '../solution/src/stats.js';

const D = (s) => new Date(s);
const rows = (dayStartIso, vals, hourMs = 3600000) =>
  vals.map((v, i) => ({ start: D(dayStartIso).getTime() + i * hourMs, end: D(dayStartIso).getTime() + (i + 1) * hourMs, change: v }));

test('weekdayName is Italian lowercase', () => {
  assert.equal(weekdayName(D('2026-12-14T12:00:00+01:00')), 'lunedì');
  assert.equal(weekdayName(D('2026-12-13T12:00:00+01:00')), 'domenica');
  assert.equal(weekdayName(D('2026-12-16T12:00:00+01:00')), 'mercoledì');
});

test('localDayStart', () => {
  assert.equal(localDayStart(D('2026-12-14T22:40:00+01:00')).getTime(), D('2026-12-14T00:00:00+01:00').getTime());
});

test('sameWeekdaysBefore: previous Mondays newest first', () => {
  const r = sameWeekdaysBefore(D('2026-12-14T10:00:00+01:00'), 8);
  assert.equal(r.length, 8);
  assert.equal(r[0].getTime(), D('2026-12-07T00:00:00+01:00').getTime());
  assert.equal(r[7].getTime(), D('2026-10-19T00:00:00+02:00').getTime());
});

test('hourlyChange at 22:40: 22 numbers then 2 nulls', () => {
  const ds = D('2026-12-14T00:00:00+01:00');
  const out = hourlyChange(rows('2026-12-14T00:00:00+01:00', Array(23).fill(0.5)), ds, D('2026-12-14T22:40:00+01:00'));
  assert.equal(out.length, 24);
  assert.deepEqual(out.slice(0, 22), Array(22).fill(0.5));
  assert.deepEqual(out.slice(22), [null, null]);
});

test('hourlyChange: missing past hours are 0, empty input', () => {
  const ds = D('2026-12-14T00:00:00+01:00');
  const out = hourlyChange([], ds, D('2026-12-14T03:10:00+01:00'));
  assert.deepEqual(out, [0, 0, 0, ...Array(21).fill(null)]);
  const past = hourlyChange(undefined, ds, D('2026-12-15T00:00:00+01:00'));
  assert.deepEqual(past, Array(24).fill(0));
});

test('hourlyChange DST: 23 h day leaves slot 2 at 0, 25 h day sums both 02 rows', () => {
  const spring = D('2026-03-29T00:00:00+01:00');
  const r23 = [];
  for (let i = 0; i < 23; i++) r23.push({ start: spring.getTime() + i * 3600000, change: 1 });
  const o = hourlyChange(r23, spring, D('2026-03-30T00:00:00+02:00'));
  assert.equal(o[1], 1);
  assert.equal(o[2], 0);
  assert.equal(o[3], 1);
  assert.equal(o.reduce((a, b) => a + b, 0), 23);
  const fall = D('2026-10-25T00:00:00+02:00');
  const r25 = [];
  for (let i = 0; i < 25; i++) r25.push({ start: fall.getTime() + i * 3600000, change: 1 });
  const p = hourlyChange(r25, fall, D('2026-10-26T00:00:00+01:00'));
  assert.equal(p[2], 2);
  assert.equal(p.reduce((a, b) => a + b, 0), 25);
});

test('averageHourly and usualDelta', () => {
  const a = averageHourly([Array(24).fill(1), Array(24).fill(3)]);
  assert.deepEqual(a, Array(24).fill(2));
  assert.deepEqual(averageHourly([]), Array(24).fill(0));
  const today = [3, 3, 3, ...Array(21).fill(null)];
  assert.equal(usualDelta(today, a, 2), 3);
  assert.equal(usualDelta(today, a, 1), 2);
});

// ---- poller ----
const NOW = D('2026-12-14T10:40:00+01:00'); // Monday
const cfg = (over = {}) => ({
  energy: { totalEnergy: 'sensor.tot', garageEnergy: 'sensor.gar', avgWeekdays: 2, ...over },
  rooms: [
    { name: 'Sala', temperature: 'sensor.t1', humidity: 'sensor.h1' },
    { name: 'Bagno', temperature: null, humidity: null },
    { name: 'Camera', temperature: 'sensor.t2', humidity: null },
  ],
});
const quiet = { warn() {}, error() {}, log() {}, info() {} };
function fakeHa(handler) {
  const calls = [];
  return { calls, wsCommand: async (m) => { calls.push(m); return handler(m); } };
}
function energyHandler(m) {
  if (m.type === 'recorder/statistic_during_period') {
    return { change: m.statistic_id === 'sensor.tot' ? 12.34 : 2 };
  }
  if (m.type === 'recorder/statistics_during_period' && m.types[0] === 'change') {
    const out = [];
    const today = D('2026-12-14T00:00:00+01:00').getTime();
    for (const dayOff of [0, -7, -14]) {
      const base = today + dayOff * 86400000;
      for (let h = 0; h < 24; h++) if (dayOff !== 0 || h < 10) out.push({ start: base + h * 3600000, end: base + (h + 1) * 3600000, change: dayOff === 0 ? 1 : 0.5 });
    }
    return { 'sensor.tot': out };
  }
  return {};
}

test('energy payload from recorded shape', async () => {
  const ha = fakeHa(energyHandler);
  let en = null;
  const p = createStatsPoller({ ha, getConfig: () => cfg(), onEnergy: (x) => (en = x), onClimate() {}, everyMs: 1e9, now: () => NOW, logger: quiet });
  await p.refresh();
  p.stop();
  assert.equal(en.todayKwh, 12.34);
  assert.equal(en.monthKwh, 12.34);
  assert.equal(en.garageTodayKwh, 2);
  assert.equal(en.weekday, 'lunedì');
  assert.equal(en.hour, NOW.getHours()); // local hour/day of the snapshot (the panel must not use its own clock)
  assert.equal(en.dayOfMonth, NOW.getDate());
  assert.equal(en.at, NOW.getTime()); // snapshot time: the panel dashes today's figures once its date moved on
  assert.equal(en.days, 2);
  assert.equal(en.hourly.length, 24);
  assert.deepEqual(en.hourly.slice(0, 10), Array(10).fill(1));
  assert.equal(en.hourly[10], null);
  assert.deepEqual(en.avgHourly, Array(24).fill(0.5));
  assert.equal(en.usualDelta, 5); // completed hours 0..9: 10*1 - 10*0.5
  const per = ha.calls.find((c) => c.type === 'recorder/statistic_during_period');
  assert.deepEqual(per.types, ['change']);
  assert.match(per.fixed_period.start_time, /T00:00:00\+01:00$/);
});

test('empty responses: figures null, no throw', async () => {
  const ha = fakeHa(() => ({}));
  let en = null, cl = null;
  const p = createStatsPoller({ ha, getConfig: () => cfg(), onEnergy: (x) => (en = x), onClimate: (x) => (cl = x), everyMs: 1e9, now: () => NOW, logger: quiet });
  await p.refresh();
  p.stop();
  assert.equal(en.todayKwh, null);
  assert.equal(en.monthKwh, null);
  assert.equal(en.days, 0);
  assert.equal(en.usualDelta, null);
  assert.deepEqual(en.avgHourly, Array(24).fill(0));
  assert.deepEqual(en.hourly.slice(0, 10), Array(10).fill(0));
  assert.deepEqual(cl.rooms.map((r) => r.t), [[], []]);
});

test('unconfigured sensors give null figures', async () => {
  const ha = fakeHa(energyHandler);
  let en = null;
  const p = createStatsPoller({ ha, getConfig: () => cfg({ totalEnergy: null, garageEnergy: null }), onEnergy: (x) => (en = x), onClimate() {}, everyMs: 1e9, now: () => NOW, logger: quiet });
  await p.refresh();
  p.stop();
  assert.equal(en.todayKwh, null);
  assert.equal(en.garageTodayKwh, null);
  assert.equal(en.garageMonthKwh, null);
  assert.equal(en.usualDelta, null);
  assert.equal(en.hour, NOW.getHours());
  assert.equal(en.dayOfMonth, NOW.getDate());
  assert.deepEqual(en.hourly, Array(24).fill(null));
});

function climateHandler(fiveMinuteEmpty) {
  return (m) => {
    if (m.types?.[0] !== 'mean') return {};
    if (m.period === '5minute' && fiveMinuteEmpty) return {};
    return {
      'sensor.t1': [{ start: 1000, end: 2000, mean: 21.46 }, { start: 2000, end: 3000, mean: null }],
      'sensor.h1': [{ start: 1000, end: 2000, mean: 45.6 }],
    };
  };
}

test('climate 5minute', async () => {
  const ha = fakeHa(climateHandler(false));
  let cl = null;
  const p = createStatsPoller({ ha, getConfig: () => cfg(), onEnergy() {}, onClimate: (x) => (cl = x), everyMs: 1e9, now: () => NOW, logger: quiet });
  await p.refresh();
  p.stop();
  assert.equal(cl.resolution, '5minute');
  assert.deepEqual(cl.rooms[0], { name: 'Sala', color: '#F3B489', t: [[1000, 21.5]], h: [[1000, 46]] });
  assert.deepEqual(cl.rooms[1], { name: 'Camera', color: '#E8A0C0', t: [], h: [] });
});

test('climate falls back to hour when 5minute is empty', async () => {
  const ha = fakeHa(climateHandler(true));
  let cl = null;
  const p = createStatsPoller({ ha, getConfig: () => cfg(), onEnergy() {}, onClimate: (x) => (cl = x), everyMs: 1e9, now: () => NOW, logger: quiet });
  await p.refresh();
  p.stop();
  assert.equal(cl.resolution, 'hour');
  assert.equal(cl.rooms[0].t.length, 1);
  const periods = ha.calls.filter((c) => c.types?.[0] === 'mean').map((c) => c.period);
  assert.deepEqual(periods, ['5minute', 'hour']);
});

test('failure is logged once and previous payload kept', async () => {
  let fail = false;
  const ha = fakeHa((m) => {
    if (fail) throw new Error('boom');
    return energyHandler(m);
  });
  const warns = [];
  const logger = { warn: (...a) => warns.push(a), error: (...a) => warns.push(a), log() {}, info() {} };
  const energies = [];
  const p = createStatsPoller({ ha, getConfig: () => cfg(), onEnergy: (x) => energies.push(x), onClimate() {}, everyMs: 1e9, now: () => NOW, logger });
  await p.refresh();
  assert.equal(energies.length, 1);
  fail = true;
  await p.refresh();
  await p.refresh();
  assert.equal(energies.length, 1);
  assert.equal(warns.filter((w) => /energy/i.test(String(w[0]))).length, 1);
  fail = false;
  await p.refresh();
  assert.equal(energies.length, 2);
  p.stop();
});

test('stop() clears the timer (injected timers)', async () => {
  const ha = fakeHa(() => ({}));
  let fn = null, cleared = null;
  const p = createStatsPoller({ ha, getConfig: () => cfg(), onEnergy() {}, onClimate() {}, everyMs: 1234, now: () => NOW, logger: quiet,
    setIntervalImpl: (f, ms) => { fn = f; assert.equal(ms, 1234); return 'T'; }, clearIntervalImpl: (t) => { cleared = t; } });
  fn();
  await p.refresh();
  assert.ok(ha.calls.length > 0);
  p.stop();
  assert.equal(cleared, 'T');
});

test('refresh during an in-flight run coalesces into exactly one more run', async () => {
  let release;
  let gate = new Promise((r) => (release = r));
  const ha = fakeHa(async () => { await gate; return {}; });
  let runs = 0;
  const p = createStatsPoller({ ha, getConfig: () => cfg(), onEnergy() { runs++; }, onClimate() {}, everyMs: 1e9, now: () => NOW, logger: quiet });
  const a = p.refresh();
  const b = p.refresh();
  const b2 = p.refresh();
  assert.notEqual(a, b);
  assert.equal(b, b2);
  const first = release;
  gate = Promise.resolve();
  first();
  await a;
  assert.equal(runs, 1);
  await b;
  assert.equal(runs, 2);
  const c = p.refresh();
  await c;
  assert.equal(runs, 3);
  p.stop();
});

test('UTC time zone warns once at creation', () => {
  const warns = [];
  const mk = (timeZone) => createStatsPoller({ ha: fakeHa(() => ({})), getConfig: () => cfg(), onEnergy() {}, onClimate() {}, everyMs: 1e9, logger: { warn: (m) => warns.push(m) }, timeZone, setIntervalImpl: () => 0, clearIntervalImpl() {} });
  mk('Europe/Rome');
  assert.equal(warns.length, 0);
  mk('UTC');
  mk('Etc/UTC');
  assert.equal(warns.length, 2);
});

test('day and month queries are distinct; hourly request shape; units kWh', async () => {
  const ha = fakeHa((m) => {
    if (m.type === 'recorder/statistic_during_period') {
      return { change: m.fixed_period.start_time.startsWith('2026-12-01') ? 300 : 12 };
    }
    return {};
  });
  let en;
  const p = createStatsPoller({ ha, getConfig: () => cfg({ garageEnergy: null }), onEnergy: (x) => (en = x), onClimate() {}, everyMs: 1e9, now: () => NOW, logger: quiet });
  await p.refresh();
  p.stop();
  assert.equal(en.todayKwh, 12);
  assert.equal(en.monthKwh, 300);
  const per = ha.calls.filter((c) => c.type === 'recorder/statistic_during_period');
  assert.equal(per.length, 2);
  assert.equal(per[0].fixed_period.start_time, '2026-12-14T00:00:00+01:00');
  assert.equal(per[1].fixed_period.start_time, '2026-12-01T00:00:00+01:00');
  assert.equal(per[0].fixed_period.end_time, '2026-12-14T10:40:00+01:00');
  assert.deepEqual(per[0].units, { energy: 'kWh' });
  const h = ha.calls.find((c) => c.type === 'recorder/statistics_during_period');
  assert.equal(h.start_time, '2026-11-30T00:00:00+01:00'); // two Mondays back: 2026-11-30
  assert.equal(h.period, 'hour');
  assert.deepEqual(h.types, ['change']);
  assert.deepEqual(h.statistic_ids, ['sensor.tot']);
  assert.deepEqual(h.units, { energy: 'kWh' });
});

test('climate failure streak logs once, recovery logged once', async () => {
  let fail = true;
  const ha = fakeHa((m) => { if (m.types?.[0] === 'mean' && fail) throw new Error('x'); return {}; });
  const warns = [], infos = [];
  const p = createStatsPoller({ ha, getConfig: () => cfg(), onEnergy() {}, onClimate() {}, everyMs: 1e9, now: () => NOW, logger: { warn: (m) => warns.push(m), info: (m) => infos.push(m) }, timeZone: 'Europe/Rome' });
  await p.refresh();
  await p.refresh();
  assert.equal(warns.filter((w) => /climate/.test(w)).length, 1);
  fail = false;
  await p.refresh();
  await p.refresh();
  assert.equal(infos.filter((w) => /climate/.test(w)).length, 1);
  p.stop();
});

test('wsCommand rejects non-recorder messages', async () => {
  const { HaClient } = await import('../solution/src/ha-client.js');
  const c = Object.create(HaClient.prototype);
  await assert.rejects(c.wsCommand({ type: 'call_service' }), /recorder/);
  await assert.rejects(c.wsCommand({}), /recorder/);
});

test('wsCommand allows exactly the two read-only recorder queries', async () => {
  const { HaClient } = await import('../solution/src/ha-client.js');
  const c = Object.create(HaClient.prototype);
  for (const type of ['recorder/clear_statistics', 'recorder/update_statistics_metadata', 'recorder/import_statistics', 'recorder/']) {
    await assert.rejects(c.wsCommand({ type }), /only allows/, type);
  }
  // allowed types reach _command (which rejects here only because the client is not connected)
  for (const type of ['recorder/statistic_during_period', 'recorder/statistics_during_period']) {
    await assert.rejects(c.wsCommand({ type }), /not connected/, type);
  }
});
