import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveIntent, IntentError, undoPlan, scenesTouched } from '../solution/src/intents.js';
import { buildView } from '../solution/src/view-model.js';
import { sampleConfig } from '../tools/sample-config.js';
import { defaultConfig } from '../solution/src/default-config.js';

const st = (id, state, attributes = {}) => ({ entity_id: id, state, attributes });

function makeView(cfg, { lights = 'off', persons = ['home', 'not_home'], autos = 'on', extra = {} } = {}) {
  const s = {};
  for (const r of cfg.rooms) {
    for (const l of r.lights) s[l] = st(l, typeof lights === 'function' ? lights(l) : lights);
    for (const c of r.covers) s[c] = st(c, 'closed');
  }
  const ids = persons.map((_, i) => `person.p${i}`);
  ids.forEach((id, i) => (s[id] = st(id, persons[i])));
  s[cfg.residentiGroup] = st(cfg.residentiGroup, 'home', { entity_id: ids });
  for (const a of cfg.presenceAutomations) s[a] = st(a, autos);
  Object.assign(s, extra);
  return buildView(cfg, s, null);
}

const call = (domain, service, ...ids) => ({ domain, service, target: { entity_id: ids } });

test('toggle_room off room turns on, on room turns off', () => {
  const cfg = sampleConfig();
  assert.deepEqual(resolveIntent(cfg, makeView(cfg), { type: 'toggle_room', room: 'Sala' }), [
    call('light', 'turn_on', 'light.switch_1_lightbulb', 'light.luci_sala'),
  ]);
  const on = makeView(cfg, { lights: 'on' });
  assert.deepEqual(resolveIntent(cfg, on, { type: 'toggle_room', room: 'Sala' }), [
    call('light', 'turn_off', 'light.switch_1_lightbulb', 'light.luci_sala'),
  ]);
});

test('toggle_room with mixed light/switch emits one call per domain', () => {
  const cfg = sampleConfig();
  cfg.rooms[1].lights = ['switch.a', 'light.b', 'light.c', 'switch.d'];
  const calls = resolveIntent(cfg, makeView(cfg), { type: 'toggle_room', room: 'Sala' });
  assert.deepEqual(calls, [
    call('light', 'turn_on', 'light.b', 'light.c'),
    call('switch', 'turn_on', 'switch.a', 'switch.d'),
  ]);
});

test('toggle_room unknown room or room without lights throws', () => {
  const cfg = sampleConfig();
  const v = makeView(cfg);
  assert.throws(() => resolveIntent(cfg, v, { type: 'toggle_room', room: 'Nope' }), IntentError);
  cfg.rooms[0].lights = [];
  assert.throws(() => resolveIntent(cfg, makeView(cfg), { type: 'toggle_room', room: 'Ingresso' }), IntentError);
});

test('all_lights_off turns off every configured light', () => {
  const cfg = sampleConfig();
  cfg.rooms[0].lights = ['switch.x'];
  const calls = resolveIntent(cfg, makeView(cfg), { type: 'all_lights_off' });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].domain, 'light');
  assert.equal(calls[0].service, 'turn_off');
  assert.ok(calls[0].target.entity_id.includes('light.scrivania'));
  assert.deepEqual(calls[1], call('switch', 'turn_off', 'switch.x'));
});

test('cover open/close on configured cover', () => {
  const cfg = sampleConfig();
  const v = makeView(cfg);
  const id = 'cover.studio_tapparelle_studio';
  assert.deepEqual(resolveIntent(cfg, v, { type: 'cover', entityId: id, action: 'open' }), [
    call('cover', 'open_cover', id),
  ]);
  assert.deepEqual(resolveIntent(cfg, v, { type: 'cover', entityId: id, action: 'close' }), [
    call('cover', 'close_cover', id),
  ]);
});

test('cover not in config or bad action throws', () => {
  const cfg = sampleConfig();
  const v = makeView(cfg);
  assert.throws(() => resolveIntent(cfg, v, { type: 'cover', entityId: 'cover.garage', action: 'open' }), IntentError);
  assert.throws(
    () => resolveIntent(cfg, v, { type: 'cover', entityId: 'cover.studio_tapparelle_studio', action: 'toggle' }),
    IntentError,
  );
  assert.throws(() => resolveIntent(cfg, v, { type: 'all_covers', action: 'x' }), IntentError);
  assert.throws(() => resolveIntent(cfg, v, { type: 'all_covers', action: 'stop' }), IntentError);
});

test('all_covers is one call with all configured covers', () => {
  const cfg = sampleConfig();
  const calls = resolveIntent(cfg, makeView(cfg), { type: 'all_covers', action: 'close' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].service, 'close_cover');
  assert.equal(calls[0].target.entity_id.length, 4);
});

test('presence_button by state', () => {
  const cfg = sampleConfig();
  const r = (o) => resolveIntent(cfg, makeView(cfg, o), { type: 'presence_button' });
  assert.deepEqual(r({ persons: ['home', 'not_home'] }), [{ ...call('script', 'turn_on', 'script.esci'), data: { variables: { max_home: 1 } } }]);
  assert.deepEqual(r({ persons: ['not_home', 'not_home'] }), [call('script', 'turn_on', 'script.rientra')]);
  assert.deepEqual(r({ persons: ['home', 'home'] }), []);
  assert.deepEqual(r({ autos: 'off' }), r({}));
  const v = makeView(cfg);
  assert.deepEqual(resolveIntent(cfg, { ...v, presence: 'unknown' }, { type: 'presence_button' }), []);
});

test('undoPlan: presence_button is deferred under key presence with the presence kind', () => {
  const cfg = sampleConfig();
  const v = makeView(cfg);
  const intent = { type: 'presence_button' };
  const calls = resolveIntent(cfg, v, intent);
  assert.deepEqual(undoPlan(intent, calls, v), { key: 'presence', immediate: [], deferred: calls, revert: [], meta: { kind: 'leave' } });
  assert.equal(undoPlan(intent, [], v), null);
});

test('undoPlan: all_lights_off is immediate and reverts the lights that were on (light/switch split, deduped)', () => {
  const cfg = sampleConfig();
  cfg.rooms[0].lights.push('switch.presa');
  cfg.rooms[2].lights.push('light.switch_2_lightbulb');
  const on = new Set(['light.switch_2_lightbulb', 'switch.presa', 'light.scrivania']);
  const v = makeView(cfg, { lights: (id) => (on.has(id) ? 'on' : 'off') });
  const intent = { type: 'all_lights_off' };
  const calls = resolveIntent(cfg, v, intent);
  assert.deepEqual(undoPlan(intent, calls, v), {
    key: 'lights_off',
    immediate: calls,
    deferred: [],
    revert: [call('light', 'turn_on', 'light.switch_2_lightbulb', 'light.scrivania'), call('switch', 'turn_on', 'switch.presa')],
    meta: { kind: 'lights_off' },
  });
  const allOff = makeView(cfg);
  assert.equal(undoPlan(intent, resolveIntent(cfg, allOff, intent), allOff), null);
});

test('undoPlan: all_covers is deferred under covers_<action>; other intents are not undoable', () => {
  const cfg = sampleConfig();
  const v = makeView(cfg);
  const intent = { type: 'all_covers', action: 'open' };
  const calls = resolveIntent(cfg, v, intent);
  assert.deepEqual(undoPlan(intent, calls, v), { key: 'covers_open', immediate: [], deferred: calls, revert: [], meta: { kind: 'covers', action: 'open' } });
  assert.equal(undoPlan({ type: 'toggle_room', room: 'Sala' }, calls, v), null);
});

test('cover stop calls stop_cover', () => {
  const cfg = sampleConfig();
  const id = 'cover.studio_tapparelle_studio';
  assert.deepEqual(resolveIntent(cfg, makeView(cfg), { type: 'cover', entityId: id, action: 'stop' }), [
    call('cover', 'stop_cover', id),
  ]);
});

test('presence_button with automations off still calls the script; unknown/others give none', () => {
  const cfg = sampleConfig();
  const v = makeView(cfg, { autos: 'off' });
  assert.equal(v.automationsOn, false);
  assert.deepEqual(resolveIntent(cfg, v, { type: 'presence_button' }), [
    { ...call('script', 'turn_on', 'script.esci'), data: { variables: { max_home: 1 } } },
  ]);
  const arrive = makeView(cfg, { autos: 'off', persons: ['not_home', 'not_home'] });
  assert.deepEqual(resolveIntent(cfg, arrive, { type: 'presence_button' }), [call('script', 'turn_on', 'script.rientra')]);
  assert.deepEqual(resolveIntent(cfg, { ...v, presence: 'unknown' }, { type: 'presence_button' }), []);
  assert.deepEqual(resolveIntent(cfg, { ...v, presence: 'others' }, { type: 'presence_button' }), []);
});

test('presence_automations on/off and validation', () => {
  const cfg = sampleConfig();
  const v = makeView(cfg);
  assert.deepEqual(resolveIntent(cfg, v, { type: 'presence_automations', on: true }), [
    call('automation', 'turn_on', ...cfg.presenceAutomations),
  ]);
  assert.deepEqual(resolveIntent(cfg, v, { type: 'presence_automations', on: false }), [
    call('automation', 'turn_off', ...cfg.presenceAutomations),
  ]);
  assert.throws(() => resolveIntent(cfg, v, { type: 'presence_automations', on: 'yes' }), IntentError);
});

test('presence_automations with no automations configured makes no call', () => {
  const cfg = sampleConfig();
  cfg.presenceAutomations = [];
  const v = makeView(cfg);
  assert.deepEqual(resolveIntent(cfg, v, { type: 'presence_automations', on: true }), []);
  assert.deepEqual(resolveIntent(cfg, v, { type: 'presence_automations', on: false }), []);
  assert.throws(() => resolveIntent(cfg, v, { type: 'presence_automations', on: 1 }), IntentError);
});

test('presence_button kind must match the current presence; missing kind keeps the old behaviour', () => {
  const cfg = sampleConfig();
  const leave = makeView(cfg, { persons: ['home', 'not_home'] });
  const arrive = makeView(cfg, { persons: ['not_home', 'not_home'] });
  const esci = [{ ...call('script', 'turn_on', 'script.esci'), data: { variables: { max_home: 1 } } }];
  assert.deepEqual(resolveIntent(cfg, leave, { type: 'presence_button', kind: 'leave' }), esci);
  assert.deepEqual(resolveIntent(cfg, arrive, { type: 'presence_button', kind: 'arrive' }), [call('script', 'turn_on', 'script.rientra')]);
  // presence flipped between render and tap: the other script must not run
  assert.throws(() => resolveIntent(cfg, arrive, { type: 'presence_button', kind: 'leave' }), (e) => e instanceof IntentError && /presence changed/.test(e.message));
  assert.throws(() => resolveIntent(cfg, leave, { type: 'presence_button', kind: 'arrive' }), IntentError);
  assert.throws(() => resolveIntent(cfg, { ...leave, presence: 'others' }, { type: 'presence_button', kind: 'leave' }), IntentError);
  for (const kind of ['bogus', null, 1]) {
    assert.throws(() => resolveIntent(cfg, leave, { type: 'presence_button', kind }), (e) => e instanceof IntentError && /invalid presence kind/.test(e.message));
  }
  assert.deepEqual(resolveIntent(cfg, leave, { type: 'presence_button' }), esci);
});

test('unknown type and non-object intents throw', () => {
  const cfg = sampleConfig();
  const v = makeView(cfg);
  for (const bad of [null, undefined, 'x', 5, [], {}, { type: 'rm_rf' }, { type: 5 }]) {
    assert.throws(() => resolveIntent(cfg, v, bad), IntentError);
  }
});

// ---- v2 light intents ----

const RGB = { supported_color_modes: ['xy', 'color_temp'] };
const CT = { supported_color_modes: ['color_temp'] };

function lightsCfg() {
  const cfg = sampleConfig();
  cfg.rooms[1].lights = ['light.luci_sala', 'light.lampada', 'switch.presa'];
  const extra = {
    'light.luci_sala': st('light.luci_sala', 'off', { entity_id: ['light.sala_a', 'light.sala_b'] }),
    'light.sala_a': st('light.sala_a', 'on', { ...RGB, brightness: 128 }),
    'light.sala_b': st('light.sala_b', 'off', CT),
    'light.lampada': st('light.lampada', 'off', { supported_color_modes: ['brightness'] }),
    'switch.presa': st('switch.presa', 'off'),
  };
  return { cfg, view: makeView(cfg, { extra }), extra };
}

test('light intents: group member allowed, non-configured light rejected', () => {
  const { cfg, view } = lightsCfg();
  assert.deepEqual(resolveIntent(cfg, view, { type: 'light_toggle', entityId: 'light.sala_b' }), [
    call('light', 'turn_on', 'light.sala_b'),
  ]);
  assert.deepEqual(resolveIntent(cfg, view, { type: 'light_toggle', entityId: 'light.sala_a' }), [
    call('light', 'turn_off', 'light.sala_a'),
  ]);
  assert.deepEqual(resolveIntent(cfg, view, { type: 'light_toggle', entityId: 'switch.presa' }), [
    call('switch', 'turn_on', 'switch.presa'),
  ]);
  assert.throws(() => resolveIntent(cfg, view, { type: 'light_toggle', entityId: 'light.other' }), IntentError);
  // the group itself is not a listed light while its members are known
  assert.throws(() => resolveIntent(cfg, view, { type: 'light_toggle', entityId: 'light.luci_sala' }), IntentError);
});

test('light ids: prototype keys and non-strings rejected', () => {
  const { cfg, view } = lightsCfg();
  for (const entityId of ['__proto__', 'constructor', 'toString', 5, null, undefined, ['light.sala_a'], { a: 1 }]) {
    assert.throws(() => resolveIntent(cfg, view, { type: 'light_toggle', entityId }), IntentError);
    assert.throws(() => resolveIntent(cfg, view, { type: 'light_brightness', entityId, pct: 50 }), IntentError);
    assert.throws(() => resolveIntent(cfg, view, { type: 'light_color', entityId, preset: 'fredda' }), IntentError);
  }
  for (const room of ['__proto__', 'constructor', 5, null, undefined]) {
    assert.throws(() => resolveIntent(cfg, view, { type: 'toggle_room', room }), IntentError);
    assert.throws(() => resolveIntent(cfg, view, { type: 'room_brightness', room, pct: 5 }), IntentError);
    assert.throws(() => resolveIntent(cfg, view, { type: 'light_color', room, preset: 'fredda' }), IntentError);
  }
  assert.throws(() => resolveIntent(cfg, view, { type: 'light_color', preset: 'fredda' }), IntentError);
  assert.throws(
    () => resolveIntent(cfg, view, { type: 'light_color', entityId: 'light.sala_a', room: 'Sala', preset: 'fredda' }),
    IntentError,
  );
});

test('allowlist fallback: unavailable group is itself listed, allowed and toggled', () => {
  const cfg = sampleConfig();
  cfg.rooms[1].lights = ['light.luci_sala'];
  const view = makeView(cfg, { extra: { 'light.luci_sala': st('light.luci_sala', 'unavailable') } });
  assert.deepEqual(resolveIntent(cfg, view, { type: 'light_toggle', entityId: 'light.luci_sala' }), [
    call('light', 'turn_on', 'light.luci_sala'),
  ]);
  assert.deepEqual(resolveIntent(cfg, view, { type: 'toggle_room', room: 'Sala' }), [
    call('light', 'turn_on', 'light.luci_sala'),
  ]);
});

test('toggle_room toggles the listed members, not the group', () => {
  const { cfg, view } = lightsCfg();
  assert.deepEqual(resolveIntent(cfg, view, { type: 'toggle_room', room: 'Sala' }), [
    call('light', 'turn_off', 'light.sala_a', 'light.sala_b', 'light.lampada'),
    call('switch', 'turn_off', 'switch.presa'),
  ]);
});

test('light_brightness: 0 off, 55 level, invalid values and non-dimmable rejected', () => {
  const { cfg, view } = lightsCfg();
  const b = (pct, entityId = 'light.sala_a') => resolveIntent(cfg, view, { type: 'light_brightness', entityId, pct });
  assert.deepEqual(b(0), [call('light', 'turn_off', 'light.sala_a')]);
  assert.deepEqual(b(55), [{ ...call('light', 'turn_on', 'light.sala_a'), data: { brightness_pct: 55 } }]);
  assert.deepEqual(b(100)[0].data, { brightness_pct: 100 });
  for (const bad of [101, -1, '50', 50.5, NaN, null, undefined, true]) assert.throws(() => b(bad), IntentError);
  assert.throws(() => b(50, 'switch.presa'), IntentError);
});

test('room_brightness: dimmable lights only, 0 turns them off, none dimmable throws', () => {
  const { cfg, view } = lightsCfg();
  assert.deepEqual(resolveIntent(cfg, view, { type: 'room_brightness', room: 'Sala', pct: 40 }), [
    { ...call('light', 'turn_on', 'light.sala_a', 'light.sala_b', 'light.lampada'), data: { brightness_pct: 40 } },
  ]);
  assert.deepEqual(resolveIntent(cfg, view, { type: 'room_brightness', room: 'Sala', pct: 0 }), [
    call('light', 'turn_off', 'light.sala_a', 'light.sala_b', 'light.lampada'),
  ]);
  assert.throws(() => resolveIntent(cfg, view, { type: 'room_brightness', room: 'Sala', pct: 101 }), IntentError);
  assert.throws(() => resolveIntent(cfg, view, { type: 'room_brightness', room: 'Ingresso', pct: 40 }), IntentError);
});

test('light_color single light: whites, colours, ct restrictions, unknown preset', () => {
  const { cfg, view } = lightsCfg();
  const c = (entityId, preset) => resolveIntent(cfg, view, { type: 'light_color', entityId, preset });
  assert.deepEqual(c('light.sala_b', 'fredda'), [
    { ...call('light', 'turn_on', 'light.sala_b'), data: { color_temp_kelvin: 6000 } },
  ]);
  assert.throws(() => c('light.sala_b', 'pesca'), IntentError);
  assert.deepEqual(c('light.sala_a', 'rosa'), [
    { ...call('light', 'turn_on', 'light.sala_a'), data: { rgb_color: [246, 163, 192] } },
  ]);
  assert.deepEqual(c('light.sala_a', 'calda')[0].data, { color_temp_kelvin: 2700 });
  assert.throws(() => c('light.sala_a', 'nope'), IntentError);
  assert.throws(() => c('light.sala_a', '__proto__'), IntentError);
  assert.throws(() => c('light.sala_a', 5), IntentError);
  assert.throws(() => c('light.lampada', 'fredda'), IntentError); // colorMode null
  assert.throws(() => c('switch.presa', 'fredda'), IntentError);
});

test('light_color room form: one grouped call, ct skipped for colours, none accepting throws', () => {
  const { cfg, view } = lightsCfg();
  const r = (preset) => resolveIntent(cfg, view, { type: 'light_color', room: 'Sala', preset });
  assert.deepEqual(r('rosa'), [{ ...call('light', 'turn_on', 'light.sala_a'), data: { rgb_color: [246, 163, 192] } }]);
  assert.deepEqual(r('naturale'), [
    { ...call('light', 'turn_on', 'light.sala_a', 'light.sala_b'), data: { color_temp_kelvin: 4000 } },
  ]);
  assert.throws(() => resolveIntent(cfg, view, { type: 'light_color', room: 'Ingresso', preset: 'rosa' }), IntentError);
  assert.throws(() => r('nope'), IntentError);
});

const withScenes = () => {
  const cfg = sampleConfig();
  cfg.rooms[1].scenes = [{ entity: 'script.sala_soft', name: 'Soft' }, { entity: 'scene.sala_film', name: 'Film' }];
  return cfg;
};

test('toggle_room: an off room with scenes runs its default scene; on room and no scenes as before', () => {
  const cfg = withScenes();
  assert.deepEqual(resolveIntent(cfg, makeView(cfg), { type: 'toggle_room', room: 'Sala' }), [call('script', 'turn_on', 'script.sala_soft')]);
  assert.deepEqual(resolveIntent(cfg, makeView(cfg, { lights: 'on' }), { type: 'toggle_room', room: 'Sala' }), [
    call('light', 'turn_off', 'light.switch_1_lightbulb', 'light.luci_sala'),
  ]);
  assert.deepEqual(resolveIntent(cfg, makeView(cfg), { type: 'toggle_room', room: 'Ingresso' }), [call('light', 'turn_on', 'light.switch_2_lightbulb')]);
});

test('run_scene: only a scene listed in that room', () => {
  const cfg = withScenes();
  const v = makeView(cfg);
  assert.deepEqual(resolveIntent(cfg, v, { type: 'run_scene', room: 'Sala', entity: 'scene.sala_film' }), [call('scene', 'turn_on', 'scene.sala_film')]);
  assert.deepEqual(resolveIntent(cfg, v, { type: 'run_scene', room: 'Sala', entity: 'script.sala_soft' }), [call('script', 'turn_on', 'script.sala_soft')]);
  assert.throws(() => resolveIntent(cfg, v, { type: 'run_scene', room: 'Ingresso', entity: 'script.sala_soft' }), (e) => e instanceof IntentError && e.message === 'unknown scene: script.sala_soft');
  assert.throws(() => resolveIntent(cfg, v, { type: 'run_scene', room: 'Sala', entity: 'script.esci' }), /unknown scene: script\.esci/);
  assert.throws(() => resolveIntent(cfg, v, { type: 'run_scene', room: 'Nope', entity: 'script.sala_soft' }), /unknown room/);
  assert.equal(undoPlan({ type: 'run_scene', room: 'Sala', entity: 'script.sala_soft' }, [call('script', 'turn_on', 'script.sala_soft')], v), null);
});

test('scenesTouched: rooms whose lit scene a panel light change clears', () => {
  const cfg = withScenes();
  const v = makeView(cfg, { lights: 'on' });
  const t = (intent) => scenesTouched(intent, resolveIntent(cfg, v, intent), v);
  assert.deepEqual(t({ type: 'toggle_room', room: 'Sala' }), ['Sala']);
  assert.deepEqual(scenesTouched({ type: 'room_brightness', room: 'Sala', pct: 40 }, [call('light', 'turn_on', 'light.luci_sala')], v), ['Sala']);
  assert.deepEqual(t({ type: 'light_toggle', entityId: 'light.switch_1_lightbulb' }), ['Sala']);
  assert.deepEqual(t({ type: 'all_lights_off' }), cfg.rooms.map((r) => r.name));
  assert.deepEqual(t({ type: 'run_scene', room: 'Sala', entity: 'script.sala_soft' }), []);
  const off = makeView(cfg);
  assert.deepEqual(scenesTouched({ type: 'toggle_room', room: 'Sala' }, resolveIntent(cfg, off, { type: 'toggle_room', room: 'Sala' }), off), [], 'running the default scene sets, never clears');
  assert.deepEqual(t({ type: 'cover', entityId: cfg.rooms[1].covers[0], action: 'open' }), []);
});

// ---------- rooms[].offScript: a room that must turn off in order (Sala: bulbs before their wall switch) ----------
const withOff = () => {
  const cfg = withScenes();
  cfg.rooms[1].offScript = 'script.sala_spegni';
  return cfg;
};

test('offScript: an on room with an off script runs it instead of the light calls; off room unchanged', () => {
  const cfg = withOff();
  assert.deepEqual(resolveIntent(cfg, makeView(cfg, { lights: 'on' }), { type: 'toggle_room', room: 'Sala' }), [call('script', 'turn_on', 'script.sala_spegni')]);
  assert.deepEqual(resolveIntent(cfg, makeView(cfg), { type: 'toggle_room', room: 'Sala' }), [call('script', 'turn_on', 'script.sala_soft')]);
  cfg.rooms[1].scenes = [];
  assert.deepEqual(resolveIntent(cfg, makeView(cfg), { type: 'toggle_room', room: 'Sala' }), [
    call('light', 'turn_on', 'light.switch_1_lightbulb', 'light.luci_sala'),
  ]);
});

test('offScript: all_lights_off runs the off script and leaves that room out of the plain turn_off', () => {
  const cfg = withOff();
  const calls = resolveIntent(cfg, makeView(cfg, { lights: 'on' }), { type: 'all_lights_off' });
  assert.deepEqual(calls[0], call('script', 'turn_on', 'script.sala_spegni'));
  const ids = calls.slice(1).flatMap((c) => c.target.entity_id);
  assert.ok(!ids.includes('light.luci_sala') && !ids.includes('light.switch_1_lightbulb'));
  assert.ok(ids.includes('light.scrivania'));
  // A light also listed in a room without an off script is still turned off directly.
  cfg.rooms[0].lights = ['light.switch_2_lightbulb', 'light.luci_sala'];
  const again = resolveIntent(cfg, makeView(cfg, { lights: 'on' }), { type: 'all_lights_off' }).flatMap((c) => c.target.entity_id);
  assert.ok(again.includes('light.luci_sala'));
});

test('offScript: the off run clears the lit scene (the room is turning off)', () => {
  const cfg = withOff();
  const v = makeView(cfg, { lights: 'on' });
  const t = (intent) => scenesTouched(intent, resolveIntent(cfg, v, intent), v);
  assert.deepEqual(t({ type: 'toggle_room', room: 'Sala' }), ['Sala']);
  assert.deepEqual(t({ type: 'all_lights_off' }), cfg.rooms.map((r) => r.name));
  assert.deepEqual(t({ type: 'run_scene', room: 'Sala', entity: 'script.sala_soft' }), []);
});

test('empty install: bulk intents and the presence button do nothing', () => {
  const cfg = defaultConfig();
  const v = buildView(cfg, {}, null);
  assert.deepEqual(resolveIntent(cfg, v, { type: 'all_lights_off' }), []);
  assert.deepEqual(resolveIntent(cfg, v, { type: 'all_covers', action: 'close' }), []);
  assert.deepEqual(resolveIntent(cfg, v, { type: 'presence_button' }), []);
  assert.deepEqual(resolveIntent(cfg, v, { type: 'presence_automations', on: false }), []);
  assert.equal(undoPlan({ type: 'all_lights_off' }, [], v), null);
});
