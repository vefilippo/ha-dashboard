import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runStamp, createSceneMemory, UNLIT_AFTER_MS } from '../solution/src/scene-memory.js';

const script = (t) => ({ entity_id: 'script.sala_soft', state: 'off', attributes: { last_triggered: t } });
const ROOMS = [
  { name: 'Sala', scenes: [{ entity: 'script.sala_soft', name: 'Soft' }, { entity: 'scene.sala_cena', name: 'Cena' }] },
  { name: 'Studio', scenes: [{ entity: 'script.sala_soft', name: 'Soft' }] },
  { name: 'Bagno', scenes: [] },
];

function setup() {
  let t = 1000;
  const mem = createSceneMemory({ rooms: () => ROOMS, now: () => t });
  const view = (on) => ROOMS.map((r) => ({ name: r.name, on: Boolean(on[r.name]) }));
  return { mem, view, tick: (ms) => { t += ms; } };
}

test('runStamp: script last_triggered, scene state, nothing else', () => {
  assert.equal(runStamp(script('2026-12-15T10:00:00Z')), '2026-12-15T10:00:00Z');
  assert.equal(runStamp(script(null)), null);
  assert.equal(runStamp({ entity_id: 'scene.x', state: '2026-12-15T10:00:00Z' }), '2026-12-15T10:00:00Z');
  assert.equal(runStamp({ entity_id: 'scene.x', state: 'unknown' }), null);
  assert.equal(runStamp({ entity_id: 'scene.x', state: 'unavailable' }), null);
  assert.equal(runStamp({ entity_id: 'light.x', state: 'on' }), null);
  assert.equal(runStamp(null), null);
  assert.equal(runStamp(undefined), null);
});

test('a run seen while the room is off lights it once on, and clears when it goes off', () => {
  const { mem, view } = setup();
  mem.onState('script.sala_soft', script('T1'), script('T0'));
  const off = view({});
  mem.apply(off);
  assert.equal(off[0].scene, null, 'no tag while the room is off');
  const on = view({ Sala: true });
  mem.apply(on);
  assert.equal(on[0].scene, 'script.sala_soft');
  mem.apply(view({}));
  const again = view({ Sala: true });
  mem.apply(again);
  assert.equal(again[0].scene, null, 'a manual on after the off shows no scene');
});

test('a run that never turns the room on is forgotten after 15 s', () => {
  const { mem, view, tick } = setup();
  mem.onState('script.sala_soft', script('T1'), script('T0'));
  tick(UNLIT_AFTER_MS - 1);
  mem.apply(view({}));
  assert.equal(mem.lit('Sala'), 'script.sala_soft');
  tick(2);
  mem.apply(view({}));
  assert.equal(mem.lit('Sala'), null);
});

test('same stamp again changes nothing; touch clears the room', () => {
  const { mem, view } = setup();
  mem.onState('script.sala_soft', script('T1'), script('T1'));
  assert.equal(mem.lit('Sala'), null);
  mem.onState('scene.sala_cena', { entity_id: 'scene.sala_cena', state: 'T2' }, { entity_id: 'scene.sala_cena', state: 'T1' });
  assert.equal(mem.lit('Sala'), 'scene.sala_cena');
  mem.touch(['Sala']);
  const v = view({ Sala: true });
  mem.apply(v);
  assert.equal(v[0].scene, null);
});

test('two rooms listing the same script are both lit', () => {
  const { mem } = setup();
  mem.onState('script.sala_soft', script('T1'), script('T0'));
  assert.equal(mem.lit('Sala'), 'script.sala_soft');
  assert.equal(mem.lit('Studio'), 'script.sala_soft');
  assert.equal(mem.lit('Bagno'), null);
});

test('a room missing from the view is dropped; reset clears all', () => {
  const { mem } = setup();
  mem.onState('script.sala_soft', script('T1'), script('T0'));
  mem.apply([{ name: 'Studio', on: true }]);
  assert.equal(mem.lit('Sala'), null);
  assert.equal(mem.lit('Studio'), 'script.sala_soft');
  mem.reset();
  assert.equal(mem.lit('Studio'), null);
});

test('a script/scene that (re)appears is not a run', () => {
  const { mem } = setup();
  mem.onState('script.sala_soft', script('T1'), undefined);
  assert.equal(mem.lit('Sala'), null, 'new to HA (reload)');
  mem.onState('script.sala_soft', script('T1'), { entity_id: 'script.sala_soft', state: 'unavailable', attributes: {} });
  assert.equal(mem.lit('Sala'), null, 'back from unavailable');
  mem.onState('scene.sala_cena', { entity_id: 'scene.sala_cena', state: 'T2' }, { entity_id: 'scene.sala_cena', state: 'unknown' });
  assert.equal(mem.lit('Sala'), 'scene.sala_cena', 'first activation of a scene still counts');
});

test('a run older than 15 s that never lit the room is forgotten even if the first view sees the room on', () => {
  const { mem, view, tick } = setup();
  mem.onState('script.sala_soft', script('T1'), script('T0'));
  tick(UNLIT_AFTER_MS + 5000);
  const v = view({ Sala: true });
  mem.apply(v);
  assert.equal(v[0].scene, null);
});
