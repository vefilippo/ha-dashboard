import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createUndoQueue } from '../solution/src/undo.js';

function fakeClock() {
  let t = 1000;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => t,
    setTimeoutImpl: (fn, ms) => { const id = nextId++; timers.set(id, { fn, at: t + ms }); return id; },
    clearTimeoutImpl: (id) => { timers.delete(id); },
    advance(ms) {
      t += ms;
      for (const [id, tm] of [...timers]) {
        if (tm.at <= t && timers.has(id)) { timers.delete(id); tm.fn(); }
      }
    },
    pending: () => timers.size,
  };
}

function setup(opts = {}) {
  const clock = fakeClock();
  const ran = [];
  const warns = [];
  let changes = 0;
  const q = createUndoQueue({
    undoMs: 5000,
    run: opts.run ?? ((calls) => { ran.push(calls); }),
    setTimeoutImpl: clock.setTimeoutImpl,
    clearTimeoutImpl: clock.clearTimeoutImpl,
    now: clock.now,
    onChange: () => { changes++; },
    logger: { warn: (...a) => warns.push(a) },
  });
  return { q, clock, ran, warns, changes: () => changes };
}

const c = (id) => ({ domain: 'light', service: 'turn_on', target: { entity_id: [id] } });

test('start runs immediate, deferred only at expiry, once', async () => {
  const { q, clock, ran } = setup();
  const r = q.start('k', { immediate: [c('a')], deferred: [c('b')] });
  assert.deepEqual(r, { key: 'k', expiresAt: 6000 });
  assert.deepEqual(ran, [[c('a')]]);
  clock.advance(4999);
  assert.equal(ran.length, 1);
  clock.advance(1);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(ran, [[c('a')], [c('b')]]);
  clock.advance(10000);
  assert.equal(ran.length, 2);
  assert.deepEqual(q.list(), []);
});

test('second start with same key is null and runs nothing', () => {
  const { q, ran } = setup();
  q.start('k', { immediate: [c('a')] });
  assert.equal(q.start('k', { immediate: [c('x')], deferred: [c('y')] }), null);
  assert.equal(ran.length, 1);
});

test('cancel before expiry runs revert, deferred never runs', () => {
  const { q, clock, ran } = setup();
  q.start('k', { deferred: [c('d')], revert: [c('r')] });
  assert.equal(q.cancel('k'), true);
  assert.deepEqual(ran, [[c('r')]]);
  clock.advance(10000);
  assert.deepEqual(ran, [[c('r')]]);
  assert.equal(clock.pending(), 0);
  assert.deepEqual(q.list(), []);
});

test('cancel after expiry or unknown key is false', () => {
  const { q, clock } = setup();
  q.start('k', { deferred: [c('d')] });
  clock.advance(5000);
  assert.equal(q.cancel('k'), false);
  assert.equal(q.cancel('nope'), false);
});

test('empty arrays do not call run', () => {
  const { q, clock, ran } = setup();
  q.start('k', {});
  q.cancel('k');
  q.start('k2');
  clock.advance(5000);
  assert.equal(ran.length, 0);
});

test('list returns key, expiresAt, meta in start order', () => {
  const { q, clock } = setup();
  q.start('a', { meta: { n: 1 } });
  clock.advance(100);
  q.start('b');
  assert.deepEqual(q.list(), [
    { key: 'a', expiresAt: 6000, meta: { n: 1 } },
    { key: 'b', expiresAt: 6100, meta: undefined },
  ]);
});

test('different keys are independent', () => {
  const { q, clock, ran } = setup();
  q.start('a', { deferred: [c('a')] });
  clock.advance(1000);
  q.start('b', { deferred: [c('b')] });
  q.cancel('a');
  clock.advance(5000);
  assert.deepEqual(ran, [[c('b')]]);
});

test('setUndoMs affects only later items', () => {
  const { q, clock } = setup();
  q.start('a');
  q.setUndoMs(1000);
  const r = q.start('b');
  assert.equal(r.expiresAt, 2000);
  assert.equal(q.list()[0].expiresAt, 6000);
  clock.advance(1000);
  assert.deepEqual(q.list().map((i) => i.key), ['a']);
});

test('onChange fires on start, expiry, cancel, not on no-ops', () => {
  const { q, clock, changes } = setup();
  q.start('a');
  assert.equal(changes(), 1);
  q.start('a');
  assert.equal(changes(), 1);
  q.cancel('zzz');
  assert.equal(changes(), 1);
  q.cancel('a');
  assert.equal(changes(), 2);
  q.start('b');
  clock.advance(5000);
  assert.equal(changes(), 4);
});

test('invalid key and undoMs throw TypeError', () => {
  const { q } = setup();
  for (const k of ['', undefined, 5, null]) assert.throws(() => q.start(k), TypeError);
  assert.throws(() => createUndoQueue({ undoMs: 1000 }), TypeError);
  for (const ms of [0, -1, NaN, Infinity, 120001, '5', undefined]) {
    assert.throws(() => createUndoQueue({ undoMs: ms, run() {} }), TypeError);
    assert.throws(() => q.setUndoMs(ms), TypeError);
  }
});

const tick = () => new Promise((r) => setImmediate(r));

test('rejecting run is caught and logged once on every path', async () => {
  const { q, clock, warns } = setup({ run: () => Promise.reject(new Error('boom')) });
  q.start('a', { immediate: [c('a')] });
  await tick();
  assert.equal(warns.length, 1);
  q.start('b', { deferred: [c('b')] });
  clock.advance(5000);
  await tick();
  assert.equal(warns.length, 2);
  q.start('c', { revert: [c('c')] });
  q.cancel('c');
  await tick();
  assert.equal(warns.length, 3);
});

test('throwing run never escapes start/cancel/timer', async () => {
  const { q, clock, warns } = setup({ run: () => { throw new Error('sync'); } });
  assert.doesNotThrow(() => q.start('k', { immediate: [c('a')], deferred: [c('d')] }));
  assert.doesNotThrow(() => clock.advance(5000));
  await tick();
  q.start('k2', { revert: [c('r')] });
  assert.doesNotThrow(() => q.cancel('k2'));
  assert.equal(warns.length, 3);
});

test('throwing onChange is caught and labelled', () => {
  const clock = fakeClock();
  const warns = [];
  const q = createUndoQueue({
    undoMs: 5000, run() {}, setTimeoutImpl: clock.setTimeoutImpl, clearTimeoutImpl: clock.clearTimeoutImpl,
    now: clock.now, onChange: () => { throw new Error('x'); }, logger: { warn: (...a) => warns.push(a) },
  });
  assert.doesNotThrow(() => q.start('k'));
  assert.match(warns[0][0], /onChange failed/);
});

test('revert waits for in-flight immediate of the same key; other keys unaffected', async () => {
  const log = [];
  const gates = [];
  const run = (calls) => {
    const id = calls[0].target.entity_id[0];
    log.push(`start:${id}`);
    return new Promise((res) => gates.push(() => { log.push(`end:${id}`); res(); }));
  };
  const { q } = setup({ run });
  q.start('k', { immediate: [c('imm')], revert: [c('rev')] });
  q.start('other', { immediate: [c('oth')] });
  q.cancel('k');
  await tick();
  assert.deepEqual(log, ['start:imm', 'start:oth']);
  gates[0]();
  await tick();
  assert.deepEqual(log, ['start:imm', 'start:oth', 'end:imm', 'start:rev']);
});

test('deferred waits for in-flight immediate', async () => {
  const log = [];
  let release;
  const run = (calls) => {
    const id = calls[0].target.entity_id[0];
    log.push(`start:${id}`);
    if (id === 'imm') return new Promise((res) => { release = res; });
  };
  const { q, clock } = setup({ run });
  q.start('k', { immediate: [c('imm')], deferred: [c('def')] });
  clock.advance(5000);
  await tick();
  assert.deepEqual(log, ['start:imm']);
  release();
  await tick();
  assert.deepEqual(log, ['start:imm', 'start:def']);
});

test('failing immediate keeps item pending; deferred and revert still run', async () => {
  const ran = [];
  const run = (calls) => {
    ran.push(calls[0].target.entity_id[0]);
    if (calls[0].target.entity_id[0] === 'imm') return Promise.reject(new Error('no'));
  };
  const a = setup({ run });
  a.q.start('k', { immediate: [c('imm')], deferred: [c('def')] });
  await tick();
  assert.equal(a.q.list().length, 1);
  a.clock.advance(5000);
  await tick();
  assert.deepEqual(ran, ['imm', 'def']);
  ran.length = 0;
  const b = setup({ run });
  b.q.start('k', { immediate: [c('imm')], revert: [c('rev')] });
  await tick();
  assert.equal(b.q.cancel('k'), true);
  await tick();
  assert.deepEqual(ran, ['imm', 'rev']);
});

test('key can be reused after expiry and after cancel', () => {
  const { q, clock } = setup();
  q.start('k');
  clock.advance(5000);
  assert.notEqual(q.start('k'), null);
  q.cancel('k');
  assert.notEqual(q.start('k'), null);
});

test('non-array call lists throw TypeError and leave nothing pending', () => {
  const { q } = setup();
  for (const f of ['immediate', 'deferred', 'revert']) {
    assert.throws(() => q.start('k', { [f]: 'x' }), TypeError);
    assert.throws(() => q.start('k', { [f]: null }), TypeError);
  }
  assert.deepEqual(q.list(), []);
});

test('start copies arrays and meta; list returns meta copies', () => {
  const { q, clock, ran } = setup();
  const def = [c('d')];
  const meta = { n: 1 };
  q.start('k', { deferred: def, meta });
  def.push(c('evil'));
  meta.n = 2;
  q.list()[0].meta.n = 3;
  assert.equal(q.list()[0].meta.n, 1);
  clock.advance(5000);
  assert.deepEqual(ran, [[c('d')]]);
});

test('setTimeout failure leaves key free and returns null', () => {
  const warns = [];
  const q = createUndoQueue({
    undoMs: 5000, run() {}, setTimeoutImpl: () => { throw new Error('t'); }, logger: { warn: (...a) => warns.push(a) },
  });
  assert.equal(q.start('k'), null);
  assert.deepEqual(q.list(), []);
  assert.equal(warns.length, 1);
});

test('timer is unref-ed and dispose clears timers without running deferred', () => {
  const clock = fakeClock();
  let unrefs = 0;
  const ran = [];
  const q = createUndoQueue({
    undoMs: 5000, run: (x) => { ran.push(x); },
    setTimeoutImpl: (fn, ms) => { const id = clock.setTimeoutImpl(fn, ms); return { id, unref() { unrefs++; } }; },
    clearTimeoutImpl: (t) => clock.clearTimeoutImpl(t.id), now: clock.now,
  });
  q.start('a', { deferred: [c('a')] });
  q.start('b', { deferred: [c('b')] });
  assert.equal(unrefs, 2);
  q.dispose();
  assert.equal(clock.pending(), 0);
  clock.advance(10000);
  assert.deepEqual(ran, []);
  assert.deepEqual(q.list(), []);
});

test('run receives ctx { key, meta, phase } on every path', async () => {
  const seen = [];
  const { q, clock } = setup({ run: (calls, ctx) => { seen.push(ctx); } });
  q.start('a', { immediate: [c('x')], deferred: [c('y')], meta: { kind: 'k' } });
  q.start('b', { immediate: [c('x')], revert: [c('z')], meta: { kind: 'r' } });
  q.cancel('b');
  clock.advance(5000);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(seen.filter((x) => x.key === 'a'), [
    { key: 'a', meta: { kind: 'k' }, phase: 'immediate' },
    { key: 'a', meta: { kind: 'k' }, phase: 'deferred' },
  ]);
  assert.deepEqual(seen.filter((x) => x.key === 'b'), [
    { key: 'b', meta: { kind: 'r' }, phase: 'immediate' },
    { key: 'b', meta: { kind: 'r' }, phase: 'revert' },
  ]);
});
