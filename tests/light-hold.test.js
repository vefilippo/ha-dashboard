import test from 'node:test';
import assert from 'node:assert/strict';
import { createLightHold, BYPASS_MS } from '../solution/src/light-hold.js';

// Fake clock: timers fire only when tick() passes their due time.
function setup(holds = { 'light.camera': 10000 }) {
  let t = 0;
  let timers = [];
  const shown = new Map([['light.camera', { state: 'on' }], ['light.sala', { state: 'on' }]]);
  const applied = [];
  const hold = createLightHold({
    holdMsFor: (id) => holds[id] ?? 0,
    shownState: (id) => shown.get(id),
    apply: (id, st) => { shown.set(id, st); applied.push([id, st?.state ?? null]); },
    now: () => t,
    setTimer: (fn, ms) => { const h = { fn, due: t + ms }; timers.push(h); return h; },
    clearTimer: (h) => { timers = timers.filter((x) => x !== h); },
  });
  const tick = (ms) => {
    t += ms;
    for (const h of timers.filter((x) => x.due <= t)) { timers = timers.filter((x) => x !== h); h.fn(); }
  };
  return { hold, tick, shown, applied, pending: () => timers.length };
}

test('a light without a hold is shown at once', () => {
  const s = setup();
  s.hold.onChange('light.sala', { state: 'off' });
  assert.deepEqual(s.applied, [['light.sala', 'off']]);
});

test('a held light shows a new state only after it lasted the whole hold', () => {
  const s = setup();
  s.hold.onChange('light.camera', { state: 'off' });
  assert.deepEqual(s.applied, []);
  s.tick(9999);
  assert.deepEqual(s.applied, []);
  s.tick(1);
  assert.deepEqual(s.applied, [['light.camera', 'off']]);
});

test('a flap back to the shown state within the hold is never shown', () => {
  const s = setup();
  s.hold.onChange('light.camera', { state: 'off' });
  s.tick(5000);
  s.hold.onChange('light.camera', { state: 'on', attributes: { n: 2 } });
  assert.deepEqual(s.applied, [['light.camera', 'on']], 'same state: attributes refreshed at once');
  s.tick(20000);
  assert.deepEqual(s.applied, [['light.camera', 'on']]);
  assert.equal(s.pending(), 0);
});

test('the hold restarts when the pending state changes, not on a repeat of it', () => {
  const s = setup();
  s.hold.onChange('light.camera', { state: 'off' });
  s.tick(6000);
  s.hold.onChange('light.camera', { state: 'off', attributes: { n: 2 } });
  s.tick(4000);
  assert.deepEqual(s.applied, [['light.camera', 'off']], 'repeat keeps the first due time');
  s.hold.onChange('light.camera', { state: 'unavailable' });
  s.tick(9999);
  assert.equal(s.applied.length, 1);
  s.tick(1);
  assert.deepEqual(s.applied.at(-1), ['light.camera', 'unavailable']);
});

test('after the panel commands a light, its changes skip the hold for BYPASS_MS', () => {
  const s = setup();
  s.hold.commanded(['light.camera']);
  s.tick(BYPASS_MS - 1);
  s.hold.onChange('light.camera', { state: 'off' });
  assert.deepEqual(s.applied, [['light.camera', 'off']]);
  s.tick(1);
  s.hold.onChange('light.camera', { state: 'on' });
  assert.deepEqual(s.applied.length, 1, 'bypass over: held again');
});

test('a command shows a pending held state at once (HA sends nothing if the command lands on it)', () => {
  const s = setup();
  s.hold.onChange('light.camera', { state: 'off' });
  s.hold.commanded(['light.camera']);
  assert.deepEqual(s.applied, [['light.camera', 'off']]);
  s.tick(20000);
  assert.equal(s.applied.length, 1, 'no late timer');
  assert.equal(s.pending(), 0);
});

test('removal and first sight are applied at once; reset drops everything pending', () => {
  const s = setup();
  s.hold.onChange('light.camera', null);
  assert.deepEqual(s.applied, [['light.camera', null]]);
  s.shown.delete('light.camera');
  s.hold.onChange('light.camera', { state: 'off' });
  assert.deepEqual(s.applied.at(-1), ['light.camera', 'off'], 'nothing shown yet: no hold');
  s.hold.onChange('light.camera', { state: 'on' });
  s.hold.reset();
  s.tick(20000);
  assert.equal(s.applied.length, 2);
  assert.equal(s.pending(), 0);
});

test('a hold removed in settings releases the pending state at once', () => {
  const holds = { 'light.camera': 10000 };
  const s = setup(holds);
  s.hold.onChange('light.camera', { state: 'off' });
  delete holds['light.camera'];
  s.hold.flush();
  assert.deepEqual(s.applied, [['light.camera', 'off']]);
  assert.equal(s.pending(), 0);
});
