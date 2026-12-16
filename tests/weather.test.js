import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeWeather, startWeatherPolling } from '../solution/src/weather.js';

const ENTITY = 'weather.forecast_home';
const metno = [
  { datetime: '2026-12-14T11:00:00+00:00', condition: 'cloudy', temperature: 9.4, templow: 3.1, precipitation: 1.2, wind_speed: 14.0 },
  { datetime: '2026-12-15T11:00:00+00:00', condition: 'rainy', temperature: 7.0, templow: 4.0, precipitation: 6.5, wind_speed: 20.5 },
  { datetime: '2026-12-16T11:00:00+00:00', condition: 'sunny', temperature: 10.0, templow: 2.0, precipitation: 0, wind_speed: 8.0 },
];
const state = { state: 'partlycloudy', attributes: { temperature: 8.2 } };

test('summarize: Met.no-shaped forecast', () => {
  assert.deepEqual(summarizeWeather(state, metno), {
    condition: 'partlycloudy', temp: 8.2, min: 3.1, max: 9.4, rainPct: null, precipMm: 1.2,
  });
});

test('summarize: precipitation_probability', () => {
  const r = summarizeWeather(state, [{ temperature: 12, templow: 5, precipitation_probability: 40, precipitation: 0 }]);
  assert.equal(r.rainPct, 40);
  assert.equal(r.precipMm, 0);
});

test('summarize: empty or missing forecast', () => {
  for (const f of [[], null, undefined]) {
    assert.deepEqual(summarizeWeather(state, f), {
      condition: 'partlycloudy', temp: 8.2, min: null, max: null, rainPct: null, precipMm: null,
    });
  }
});

test('summarize: missing or unavailable state', () => {
  const empty = { condition: null, temp: null, min: 3.1, max: 9.4, rainPct: null, precipMm: 1.2 };
  assert.deepEqual(summarizeWeather(null, metno), empty);
  assert.deepEqual(summarizeWeather({ state: 'unavailable', attributes: {} }, metno), empty);
  assert.equal(summarizeWeather({ state: 'unknown' }, metno).condition, null);
  assert.equal(summarizeWeather({ state: 'sunny', attributes: { temperature: '5' } }, null).temp, null);
});

function fakeHa(impl) {
  const calls = [];
  return {
    calls,
    isConnected: true,
    callService: (...args) => { calls.push(args); return impl(calls.length); },
  };
}
const ok = { context: {}, response: { [ENTITY]: { forecast: metno } } };
const tick = (ms) => new Promise((r) => setTimeout(r, ms));

test('polling: calls service and delivers forecast immediately', async () => {
  const ha = fakeHa(async () => ok);
  const got = [];
  const p = startWeatherPolling(ha, ENTITY, (f) => got.push(f), 100000);
  await tick(10);
  p.stop();
  assert.deepEqual(ha.calls[0], ['weather', 'get_forecasts', {
    target: { entity_id: [ENTITY] }, data: { type: 'daily' }, returnResponse: true,
  }]);
  assert.deepEqual(got, [metno]);
});

test('polling: survives rejection and keeps polling', async () => {
  const ha = fakeHa(async (n) => { if (n === 1) throw new Error('boom'); return ok; });
  const got = [];
  const p = startWeatherPolling(ha, ENTITY, (f) => got.push(f), 20, { warn() {} });
  await tick(80);
  p.stop();
  assert.ok(ha.calls.length >= 2);
  assert.ok(got.length >= 1);
});

test('polling: logs one warning per failure streak, again after a success', async () => {
  const warns = [];
  const logger = { warn: (m) => warns.push(m) };
  // fail, fail, ok, fail
  const ha = fakeHa(async (n) => { if (n === 3) return ok; throw new Error('boom'); });
  const p = startWeatherPolling(ha, ENTITY, () => {}, 100000, logger);
  await tick(10);
  await p.refresh();
  assert.equal(warns.length, 1);
  assert.match(warns[0], /boom/);
  await p.refresh();
  await p.refresh();
  p.stop();
  assert.equal(warns.length, 2);
});

test('polling: malformed response or disconnected does not call onUpdate', async () => {
  const ha = fakeHa(async () => ({ response: {} }));
  const got = [];
  const p = startWeatherPolling(ha, ENTITY, (f) => got.push(f), 100000);
  await tick(10);
  ha.isConnected = false;
  await p.refresh();
  p.stop();
  assert.equal(ha.calls.length, 1);
  assert.deepEqual(got, []);
});

test('polling: refresh fetches immediately; stop stops', async () => {
  const ha = fakeHa(async () => ok);
  const got = [];
  const p = startWeatherPolling(ha, ENTITY, (f) => got.push(f), 100000);
  await tick(10);
  await p.refresh();
  assert.equal(got.length, 2);
  p.stop();
  const n = ha.calls.length;
  await tick(10);
  assert.equal(ha.calls.length, n);
});

test('polling: stop prevents further interval fetches', async () => {
  const ha = fakeHa(async () => ok);
  const p = startWeatherPolling(ha, ENTITY, () => {}, 20);
  await tick(50);
  p.stop();
  const n = ha.calls.length;
  await tick(80);
  assert.equal(ha.calls.length, n);
});
