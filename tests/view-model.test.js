import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildView, kelvinToHex } from '../solution/src/view-model.js';
import { sampleConfig } from '../tools/sample-config.js';
import { defaultConfig } from '../solution/src/default-config.js';

const st = (id, state, attributes = {}) => ({ entity_id: id, state, attributes });

function baseStates(cfg, { lights = 'off', covers = 'closed', persons = ['home', 'not_home'], autos = 'on' } = {}) {
  const s = {};
  for (const r of cfg.rooms) {
    for (const l of r.lights) s[l] = st(l, lights);
    for (const c of r.covers) s[c] = st(c, covers);
  }
  const ids = persons.map((_, i) => `person.p${i}`);
  ids.forEach((id, i) => (s[id] = st(id, persons[i])));
  s[cfg.residentiGroup] = st(cfg.residentiGroup, 'home', { entity_id: ids });
  for (const a of cfg.presenceAutomations) s[a] = st(a, autos);
  return s;
}

const groupStates = () => {
  const s = {};
  s['light.luci_sala'] = st('light.luci_sala', 'on', { entity_id: ['light.divano', 'light.tv', 'light.tavolo'] });
  s['light.divano'] = st('light.divano', 'on', { friendly_name: 'Divano', supported_color_modes: ['xy', 'color_temp'], brightness: 204, rgb_color: [255, 128, 0] });
  s['light.tv'] = st('light.tv', 'on', { friendly_name: 'TV', supported_color_modes: ['rgb'], brightness: 102, rgb_color: [0, 0, 255] });
  s['light.tavolo'] = st('light.tavolo', 'off', { friendly_name: 'Tavolo', supported_color_modes: ['color_temp'], brightness: 255, color_temp_kelvin: 2700 });
  return s;
};
const salaCfg = (extra = {}) => ({ ...sampleConfig(), rooms: [{ name: 'Sala', lights: ['light.luci_sala'], covers: [], temperature: null, humidity: null, ...extra }] });

test('group light expands to members; room aggregates', () => {
  const cfg = salaCfg();
  const v = buildView(cfg, groupStates(), null);
  const r = v.rooms[0];
  assert.deepEqual(r.lights.map((l) => l.entityId), ['light.divano', 'light.tv', 'light.tavolo']);
  assert.deepEqual(r.lights.map((l) => l.name), ['Divano', 'TV', 'Tavolo']);
  assert.equal(r.lights[0].brightness, 80);
  assert.equal(r.lights[1].brightness, 40);
  assert.equal(r.lights[0].colorMode, 'rgb');
  assert.equal(r.lights[2].colorMode, 'ct');
  assert.equal(r.brightness, 60);
  assert.equal(r.adjustable, true);
  assert.equal(r.color, '#FF8000');
  assert.equal(r.color, r.lights[0].color);
  assert.equal(r.onCount, 2);
  assert.equal(r.lightCount, 3);
  assert.equal(r.on, true);
  assert.equal(v.roomsOnCount, 1);
});

test('group with no members: lights [] and available false', () => {
  const s = { 'light.luci_sala': st('light.luci_sala', 'unavailable', { entity_id: [] }) };
  const r = buildView(salaCfg(), s, null).rooms[0];
  assert.deepEqual(r.lights, []);
  assert.equal(r.available, false);
  assert.equal(r.on, false);
});

test('group members missing from states are listed unavailable and off', () => {
  const s = { 'light.luci_sala': st('light.luci_sala', 'on', { entity_id: ['light.a', 'light.b'] }) };
  const r = buildView(salaCfg(), s, null).rooms[0];
  assert.equal(r.lights.length, 2);
  assert.ok(r.lights.every((l) => l.available === false && l.on === false && l.name === l.entityId));
  assert.equal(r.available, false);
});

test('missing/unavailable group without members is a plain unavailable light', () => {
  const r = buildView(salaCfg(), {}, null).rooms[0];
  assert.equal(r.lights.length, 1);
  assert.equal(r.lights[0].entityId, 'light.luci_sala');
  assert.equal(r.lights[0].available, false);
});

test('switch.* light is not dimmable; plain onoff light neither', () => {
  const cfg = salaCfg();
  cfg.rooms[0].lights = ['switch.x', 'light.y'];
  const s = { 'switch.x': st('switch.x', 'on', { supported_color_modes: ['brightness'] }), 'light.y': st('light.y', 'on', { supported_color_modes: ['onoff'] }) };
  const r = buildView(cfg, s, null).rooms[0];
  assert.equal(r.lights[0].dimmable, false);
  assert.equal(r.lights[1].dimmable, false);
  assert.equal(r.dimmable, false);
  assert.equal(r.adjustable, true);
  assert.equal(r.brightness, null);
  assert.equal(r.color, null);
});

test('single dimmable light is adjustable; single onoff light is not', () => {
  const cfg = salaCfg();
  cfg.rooms[0].lights = ['light.y'];
  let r = buildView(cfg, { 'light.y': st('light.y', 'on', { supported_color_modes: ['brightness'], brightness: 255 }) }, null).rooms[0];
  assert.equal(r.adjustable, true);
  assert.equal(r.brightness, 100);
  r = buildView(cfg, { 'light.y': st('light.y', 'on', { supported_color_modes: ['onoff'] }) }, null).rooms[0];
  assert.equal(r.adjustable, false);
});

test('kelvinToHex: 2700 close to #FFD9A8; monotonic warm to cool; garbage null', () => {
  const hex = kelvinToHex(2700);
  const want = [0xff, 0xd9, 0xa8];
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) - want[i]) <= 20, hex);
  assert.match(kelvinToHex(6000), /^#[0-9A-F]{6}$/);
  assert.equal(kelvinToHex('x'), null);
  assert.ok(parseInt(kelvinToHex(6000).slice(5, 7), 16) > parseInt(kelvinToHex(2700).slice(5, 7), 16));
});

test('ct light colour comes from kelvin', () => {
  const cfg = salaCfg();
  cfg.rooms[0].lights = ['light.y'];
  const r = buildView(cfg, { 'light.y': st('light.y', 'on', { supported_color_modes: ['color_temp'], brightness: 128, color_temp_kelvin: 2700 }) }, null).rooms[0];
  assert.equal(r.lights[0].color, kelvinToHex(2700));
  assert.equal(r.lights[0].colorMode, 'ct');
});

test('covers: partial between 5 and 95, counted open', () => {
  const cfg = sampleConfig();
  const s = baseStates(cfg, { covers: 'closed' });
  const id = 'cover.rolling_shutter_switch_4_window_covering';
  s[id] = st(id, 'open', { current_position: 50 });
  s['cover.studio_tapparelle_studio'] = st('cover.studio_tapparelle_studio', 'open', { current_position: 100 });
  s['cover.rolling_shutter_switch_3_window_covering'] = st('cover.rolling_shutter_switch_3_window_covering', 'open', { current_position: 5 });
  s['cover.rolling_shutter_switch_2_window_covering'] = st('cover.rolling_shutter_switch_2_window_covering', 'open', { current_position: 4 });
  const v = buildView(cfg, s, null);
  const byId = Object.fromEntries(v.rooms.flatMap((r) => r.covers).map((c) => [c.entityId, c]));
  assert.deepEqual(byId[id], { entityId: id, state: 'partial', position: 50 });
  assert.equal(byId['cover.studio_tapparelle_studio'].state, 'open');
  assert.equal(byId['cover.rolling_shutter_switch_3_window_covering'].state, 'partial');
  assert.equal(byId['cover.rolling_shutter_switch_2_window_covering'].state, 'open');
  assert.equal(v.coversOpenCount, 4);
});

test('covers: opening counts, unavailable/missing do not, closing/closed do not', () => {
  const cfg = sampleConfig();
  const s = baseStates(cfg, { covers: 'closed' });
  s['cover.studio_tapparelle_studio'].state = 'opening';
  s['cover.rolling_shutter_switch_3_window_covering'].state = 'unavailable';
  delete s['cover.rolling_shutter_switch_2_window_covering'];
  s['cover.rolling_shutter_switch_4_window_covering'].state = 'closing';
  const v = buildView(cfg, s, null);
  const byId = Object.fromEntries(v.rooms.flatMap((r) => r.covers).map((c) => [c.entityId, c.state]));
  assert.equal(byId['cover.studio_tapparelle_studio'], 'opening');
  assert.equal(byId['cover.rolling_shutter_switch_3_window_covering'], 'unavailable');
  assert.equal(byId['cover.rolling_shutter_switch_2_window_covering'], 'unavailable');
  assert.equal(byId['cover.rolling_shutter_switch_4_window_covering'], 'closing');
  assert.equal(v.coversOpenCount, 1);
});

test('presence: 1 home gives residentName from friendly_name, else null', () => {
  const cfg = sampleConfig();
  const s = baseStates(cfg, { persons: ['home', 'not_home'] });
  s['person.p0'].attributes = { friendly_name: 'Marco' };
  let v = buildView(cfg, s, null);
  assert.equal(v.presence, 'leave');
  assert.equal(v.residentName, 'Marco');
  v = buildView(cfg, baseStates(cfg, { persons: ['home', 'home'] }), null);
  assert.equal(v.residentName, null);
});

test('automations off: presence unchanged, automationsOn false', () => {
  const cfg = sampleConfig();
  const s = baseStates(cfg, { persons: ['home', 'not_home'], autos: 'off' });
  const v = buildView(cfg, s, null);
  assert.equal(v.presence, 'leave');
  assert.equal(v.automationsOn, false);
  delete s[cfg.presenceAutomations[0]];
  assert.equal(buildView(cfg, s, null).automationsOn, false);
});

test('automationsConfigured: true with presence automations, false with none', () => {
  const cfg = sampleConfig();
  assert.equal(buildView(cfg, baseStates(cfg, { persons: ['home', 'not_home'] }), null).automationsConfigured, cfg.presenceAutomations.length > 0);
  assert.ok(cfg.presenceAutomations.length > 0, 'default config has presence automations');
  cfg.presenceAutomations = [];
  assert.equal(buildView(cfg, baseStates(cfg, { persons: ['home', 'not_home'] }), null).automationsConfigured, false);
});

test('missing or unavailable presence automations are ignored, never read as guests', () => {
  const cfg = sampleConfig();
  const [a, b] = cfg.presenceAutomations;
  const s = baseStates(cfg, { persons: ['home', 'not_home'] });
  delete s[a]; // renamed in HA
  let v = buildView(cfg, s, null);
  assert.equal(v.automationsOn, true);
  assert.equal(v.automationsConfigured, true);
  s[a] = { entity_id: a, state: 'unavailable', attributes: {} };
  assert.equal(buildView(cfg, s, null).automationsOn, true);
  s[b] = { entity_id: b, state: 'off', attributes: {} };
  assert.equal(buildView(cfg, s, null).automationsOn, false); // the existing one is off: guests
  s[b] = { entity_id: b, state: 'unknown', attributes: {} };
  v = buildView(cfg, s, null);
  assert.equal(v.automationsConfigured, false); // none exists: switch disabled
  assert.equal(v.automationsOn, true);
  delete s[a];
  delete s[b];
  v = buildView(cfg, s, null);
  assert.equal(v.automationsConfigured, false);
  assert.equal(v.automationsOn, true);
});

const energyCfg = () => {
  const cfg = sampleConfig();
  cfg.energy = { ...cfg.energy, totalPower: 'sensor.casa', garagePower: 'sensor.garage', subMeters: ['sensor.a', 'sensor.b'], limitKw: 4.5 };
  return cfg;
};
const eStates = (house, garage = '0') => ({
  'sensor.casa': st('sensor.casa', String(house)),
  'sensor.garage': st('sensor.garage', garage),
  'sensor.a': st('sensor.a', '650', { friendly_name: 'Forno' }),
  'sensor.b': st('sensor.b', '118'),
});

test('energy: null unless totalPower configured', () => {
  assert.equal(buildView(sampleConfig(), {}, null).energy, null);
});

test('energy: tiers and pct against limit', () => {
  const cfg = energyCfg();
  let e = buildView(cfg, eStates(4200), null).energy;
  assert.equal(e.meterW, 4200);
  assert.equal(e.limitW, 4500);
  assert.equal(e.pct, 93);
  assert.equal(e.tier, 'near');
  assert.equal(buildView(cfg, eStates(4700), null).energy.tier, 'over');
  assert.equal(buildView(cfg, eStates(4500), null).energy.tier, 'near');
  assert.equal(buildView(cfg, eStates(3150), null).energy.tier, 'watch');
  assert.equal(buildView(cfg, eStates(3100), null).energy.tier, 'calm');
  e = buildView(cfg, eStates(1000, '500'), null).energy;
  assert.equal(e.meterW, 1500);
  assert.equal(e.garageW, 500);
});

test('energy: sub-meters and altroW', () => {
  const e = buildView(energyCfg(), eStates(1840), null).energy;
  assert.deepEqual(e.subMeters, [
    { entityId: 'sensor.a', name: 'Forno', w: 650, available: true },
    { entityId: 'sensor.b', name: 'sensor.b', w: 118, available: true },
  ]);
  assert.equal(e.altroW, 1072);
  assert.equal(buildView(energyCfg(), eStates(500), null).energy.altroW, 0);
});

test('energy: unavailable or missing sensors count as 0 W', () => {
  const cfg = energyCfg();
  const s = eStates(1840);
  s['sensor.casa'].state = 'unavailable';
  s['sensor.garage'].state = 'abc';
  const e = buildView(cfg, s, null).energy;
  assert.equal(e.houseW, 0);
  assert.equal(e.garageW, 0);
  assert.equal(e.pct, 0);
  assert.equal(e.tier, 'calm');
});

test('room climate: null when unconfigured; parses numbers; garbage gives null', () => {
  assert.equal(buildView(salaCfg(), {}, null).rooms[0].climate, null);
  const cfg = salaCfg({ temperature: 'sensor.t', humidity: 'sensor.h' });
  const s = { 'sensor.t': st('sensor.t', '23.3'), 'sensor.h': st('sensor.h', 'unavailable') };
  assert.deepEqual(buildView(cfg, s, null).rooms[0].climate, { temp: 23.3, humidity: null });
  const only = salaCfg({ temperature: 'sensor.t' });
  assert.deepEqual(buildView(only, s, null).rooms[0].climate, { temp: 23.3, humidity: null });
});

test('outside: null unless a sensor is configured', () => {
  assert.equal(buildView(sampleConfig(), {}, null).outside, null);
  const cfg = sampleConfig();
  cfg.outside = { temperature: 'sensor.ot', humidity: null, label: 'Roma' };
  assert.deepEqual(buildView(cfg, { 'sensor.ot': st('sensor.ot', '7.5') }, null).outside, { temp: 7.5, humidity: null, label: 'Roma' });
});

test('presets and ui passed through', () => {
  const cfg = sampleConfig();
  const v = buildView(cfg, {}, null);
  assert.deepEqual(v.presets, cfg.presets);
  assert.deepEqual(v.ui, cfg.ui);
});

test('garbage states never produce NaN', () => {
  const cfg = energyCfg();
  cfg.outside = { temperature: 'sensor.ot', humidity: 'sensor.oh', label: 'X' };
  cfg.rooms = [{ name: 'Sala', lights: ['light.luci_sala', 'light.z'], covers: ['cover.c'], temperature: 'sensor.t', humidity: 'sensor.h' }];
  const junk = ['abc', '', null, undefined, 'NaN', 'Infinity', '1e999', [1], {}, true, -5, 3.7, 'unknown', 'unavailable'];
  let seed = 7;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const pick = () => junk[Math.floor(rnd() * junk.length)];
  for (let i = 0; i < 200; i++) {
    const s = {};
    for (const id of ['sensor.casa', 'sensor.garage', 'sensor.a', 'sensor.b', 'sensor.ot', 'sensor.oh', 'sensor.t', 'sensor.h']) s[id] = st(id, pick());
    s['light.luci_sala'] = st('light.luci_sala', 'on', { entity_id: ['light.m1', 'light.m2'] });
    for (const id of ['light.m1', 'light.m2', 'light.z']) {
      s[id] = st(id, 'on', { supported_color_modes: ['rgb', 'color_temp'], brightness: pick(), rgb_color: pick(), color_temp_kelvin: pick() });
    }
    s['cover.c'] = st('cover.c', 'open', { current_position: pick() });
    const json = JSON.stringify(buildView(cfg, s, null));
    assert.ok(!/NaN|Infinity/.test(json));
    const walk = (o) => { if (typeof o === 'number') assert.ok(Number.isFinite(o)); else if (o && typeof o === 'object') Object.values(o).forEach(walk); };
    walk(buildView(cfg, s, null));
  }
});

test('presence unknown: group missing, unavailable, or without entity_id', () => {
  const cfg = sampleConfig();
  const check = (s) => {
    const v = buildView(cfg, s, null);
    assert.equal(v.presence, 'unknown');
    assert.equal(v.homeCount, 0);
    assert.equal(v.residentName, null);
  };
  let s = baseStates(cfg);
  delete s[cfg.residentiGroup];
  check(s);
  s = baseStates(cfg);
  s[cfg.residentiGroup].state = 'unavailable';
  check(s);
  s = baseStates(cfg);
  s[cfg.residentiGroup].attributes = {};
  check(s);
});

test('energy: tier from unrounded ratio; negative power floors at 0 for pct/tier', () => {
  const cfg = energyCfg();
  let e = buildView(cfg, eStates(4520), null).energy;
  assert.equal(e.pct, 100);
  assert.equal(e.tier, 'over');
  e = buildView(cfg, eStates(4050), null).energy;
  assert.equal(e.pct, 90);
  assert.equal(e.tier, 'near');
  e = buildView(cfg, eStates(-300), null).energy;
  assert.equal(e.houseW, -300);
  assert.equal(e.pct, 0);
  assert.equal(e.tier, 'calm');
});

test('room lights are de-duplicated (group plus its own member)', () => {
  const cfg = salaCfg();
  cfg.rooms[0].lights = ['light.luci_sala', 'light.divano'];
  const r = buildView(cfg, groupStates(), null).rooms[0];
  assert.deepEqual(r.lights.map((l) => l.entityId), ['light.divano', 'light.tv', 'light.tavolo']);
  assert.equal(r.lightCount, 3);
});

test('unavailable light keeps capability flags but is off with no brightness/color', () => {
  const cfg = salaCfg();
  cfg.rooms[0].lights = ['light.y'];
  const r = buildView(cfg, { 'light.y': st('light.y', 'unavailable', { supported_color_modes: ['rgb'], brightness: 200, rgb_color: [1, 2, 3] }) }, null).rooms[0];
  assert.equal(r.lights[0].available, false);
  assert.equal(r.lights[0].dimmable, true);
  assert.equal(r.lights[0].colorMode, 'rgb');
  assert.equal(r.lights[0].on, false);
  assert.equal(r.lights[0].brightness, null);
  assert.equal(r.lights[0].color, null);
  assert.equal(r.dimmable, true);
  assert.equal(r.adjustable, true);
});

test('brightness and cover position are clamped to 0-100', () => {
  const cfg = salaCfg();
  cfg.rooms[0].lights = ['light.y'];
  cfg.rooms[0].covers = ['cover.c'];
  const s = {
    'light.y': st('light.y', 'on', { supported_color_modes: ['brightness'], brightness: 999 }),
    'cover.c': st('cover.c', 'open', { current_position: 250 }),
  };
  let r = buildView(cfg, s, null).rooms[0];
  assert.equal(r.lights[0].brightness, 100);
  assert.equal(r.covers[0].position, 100);
  s['cover.c'].attributes.current_position = -20;
  s['light.y'].attributes.brightness = -5;
  r = buildView(cfg, s, null).rooms[0];
  assert.equal(r.lights[0].brightness, 1);
  assert.equal(r.covers[0].position, 0);
});

test('colour precedence: color_temp mode uses kelvin even when rgb_color is present', () => {
  const cfg = salaCfg();
  cfg.rooms[0].lights = ['light.y'];
  const s = { 'light.y': st('light.y', 'on', { supported_color_modes: ['xy', 'color_temp'], color_mode: 'color_temp', brightness: 128, rgb_color: [255, 180, 100], color_temp_kelvin: 2700 }) };
  let l = buildView(cfg, s, null).rooms[0].lights[0];
  assert.equal(l.color, kelvinToHex(2700));
  assert.equal(l.kelvin, 2700);
  assert.equal(l.preset, 'calda');
  s['light.y'].attributes.color_temp_kelvin = 2850;
  assert.equal(buildView(cfg, s, null).rooms[0].lights[0].preset, 'calda');
  s['light.y'].attributes.color_temp_kelvin = 3300;
  assert.equal(buildView(cfg, s, null).rooms[0].lights[0].preset, null);
  s['light.y'].attributes.color_mode = 'xy';
  l = buildView(cfg, s, null).rooms[0].lights[0];
  assert.equal(l.color, '#FFB464');
  assert.equal(l.kelvin, null);
});

test('colour preset: nearest rgb within 12 per channel', () => {
  const cfg = salaCfg();
  cfg.rooms[0].lights = ['light.y'];
  const mk = (rgb) => ({ 'light.y': st('light.y', 'on', { supported_color_modes: ['xy', 'color_temp'], color_mode: 'xy', rgb_color: rgb, color_temp_kelvin: 2700 }) });
  assert.equal(buildView(cfg, mk([0xF3, 0xB4 + 10, 0x89 - 12]), null).rooms[0].lights[0].preset, 'pesca');
  assert.equal(buildView(cfg, mk([0xF3, 0xB4 + 13, 0x89]), null).rooms[0].lights[0].preset, null);
});

test('group members filtered by domain', () => {
  const cfg = salaCfg();
  const s = groupStates();
  s['light.luci_sala'].attributes.entity_id = ['light.divano', 'cover.x', 'script.x', 'switch.a'];
  const r = buildView(cfg, s, null).rooms[0];
  assert.deepEqual(r.lights.map((l) => l.entityId), ['light.divano', 'switch.a']);
  assert.equal(r.lightCount, 2);
});

test('energy: dead meter is not available; live 0 W is', () => {
  const cfg = energyCfg();
  const s = eStates(0);
  assert.equal(buildView(cfg, s, null).energy.available, true);
  s['sensor.casa'].state = 'unavailable';
  s['sensor.a'].state = 'unknown';
  const e = buildView(cfg, s, null).energy;
  assert.equal(e.available, false);
  assert.equal(e.houseW, 0);
  assert.deepEqual(e.subMeters.map((m) => m.available), [false, true]);
});

test('energy: kW and MW sensors scaled to W, results rounded', () => {
  const cfg = energyCfg();
  const s = eStates(0);
  s['sensor.casa'] = st('sensor.casa', '1.8404', { unit_of_measurement: 'kW' });
  s['sensor.garage'] = st('sensor.garage', '12.4', { unit_of_measurement: 'W' });
  s['sensor.a'] = st('sensor.a', '0.0006504', { unit_of_measurement: 'MW' });
  const e = buildView(cfg, s, null).energy;
  assert.equal(e.houseW, 1840);
  assert.equal(e.garageW, 12);
  assert.equal(e.meterW, 1852);
  assert.equal(e.subMeters[0].w, 650);
  assert.ok(Number.isInteger(e.altroW));
});

test('lit dimmable light never shows 0 %', () => {
  const cfg = salaCfg();
  cfg.rooms[0].lights = ['light.y'];
  const s = { 'light.y': st('light.y', 'on', { supported_color_modes: ['brightness'], brightness: 1 }) };
  assert.equal(buildView(cfg, s, null).rooms[0].lights[0].brightness, 1);
});

test('power units are case-sensitive: mW and MW', () => {
  const cfg = energyCfg();
  const s = eStates(0);
  s['sensor.casa'] = st('sensor.casa', '2000000', { unit_of_measurement: 'mW' });
  s['sensor.garage'] = st('sensor.garage', '0.001', { unit_of_measurement: 'MW' });
  s['sensor.a'] = st('sensor.a', '5', { unit_of_measurement: 'kw' });
  const e = buildView(cfg, s, null).energy;
  assert.equal(e.houseW, 2000);
  assert.equal(e.garageW, 1000);
  assert.equal(e.subMeters[0].w, 5);
});

test('color_temp mode without valid kelvin falls back to rgb_color; kelvin/preset null', () => {
  const cfg = salaCfg();
  cfg.rooms[0].lights = ['light.y'];
  const mk = (k) => ({ 'light.y': st('light.y', 'on', { supported_color_modes: ['xy', 'color_temp'], color_mode: 'color_temp', rgb_color: [255, 180, 100], color_temp_kelvin: k }) });
  for (const k of [null, 'abc', undefined]) {
    const l = buildView(cfg, mk(k), null).rooms[0].lights[0];
    assert.equal(l.color, '#FFB464');
    assert.equal(l.kelvin, null);
    assert.equal(l.preset, null);
  }
});

test('off light has no color, kelvin or preset', () => {
  const cfg = salaCfg();
  cfg.rooms[0].lights = ['light.y'];
  const s = { 'light.y': st('light.y', 'off', { supported_color_modes: ['xy', 'color_temp'], color_mode: 'color_temp', rgb_color: [255, 180, 100], color_temp_kelvin: 2700 }) };
  const l = buildView(cfg, s, null).rooms[0].lights[0];
  assert.deepEqual([l.color, l.kelvin, l.preset], [null, null, null]);
});

test('preset tie: first in config order wins', () => {
  const cfg = salaCfg();
  cfg.rooms[0].lights = ['light.y'];
  cfg.presets = { whites: [{ id: 'a', name: 'A', kelvin: 2600 }, { id: 'b', name: 'B', kelvin: 2800 }], colors: [] };
  const s = { 'light.y': st('light.y', 'on', { supported_color_modes: ['color_temp'], color_mode: 'color_temp', color_temp_kelvin: 2700 }) };
  assert.equal(buildView(cfg, s, null).rooms[0].lights[0].preset, 'a');
  cfg.presets.whites.reverse();
  assert.equal(buildView(cfg, s, null).rooms[0].lights[0].preset, 'b');
});

test('no negative zero from rounding', () => {
  const cfg = energyCfg();
  cfg.rooms = [{ name: 'S', lights: [], covers: [], temperature: 'sensor.t', humidity: null }];
  const s = eStates(0);
  s['sensor.casa'] = st('sensor.casa', '-0.2');
  s['sensor.t'] = st('sensor.t', '-0');
  const v = buildView(cfg, s, null);
  assert.ok(Object.is(v.energy.houseW, 0));
  assert.ok(Object.is(v.rooms[0].climate.temp, 0));
});

test('room order kept; rooms without lights still present', () => {
  const cfg = { ...sampleConfig(), rooms: [
    { name: 'Z', lights: [], covers: ['cover.z'], temperature: null, humidity: null },
    { name: 'A', lights: ['light.a'], covers: [], temperature: null, humidity: null },
  ] };
  const r = buildView(cfg, {}, null).rooms;
  assert.deepEqual(r.map((x) => x.name), ['Z', 'A']);
  assert.equal(r[0].lightCount, 0);
  assert.equal(r[0].available, false);
});

test('presence: 1 home leave, 2 home others, 0 home arrive', () => {
  const cfg = sampleConfig();
  let v = buildView(cfg, baseStates(cfg, { persons: ['home', 'not_home'] }), null);
  assert.equal(v.presence, 'leave');
  assert.equal(v.homeCount, 1);
  v = buildView(cfg, baseStates(cfg, { persons: ['home', 'home'] }), null);
  assert.equal(v.presence, 'others');
  assert.equal(v.homeCount, 2);
  v = buildView(cfg, baseStates(cfg, { persons: ['not_home', 'unknown'] }), null);
  assert.equal(v.presence, 'arrive');
  assert.equal(v.homeCount, 0);
  assert.equal(v.automationsOn, true);
});

test('presence: person in zone Lavoro is not home', () => {
  const cfg = sampleConfig();
  const v = buildView(cfg, baseStates(cfg, { persons: ['home', 'Lavoro'] }), null);
  assert.equal(v.presence, 'leave');
  assert.equal(v.homeCount, 1);
});

test('presence: missing person entity is not home', () => {
  const cfg = sampleConfig();
  const s = baseStates(cfg, { persons: ['home', 'home'] });
  delete s['person.p1'];
  assert.equal(buildView(cfg, s, null).presence, 'leave');
});

test('weather summary passed through', () => {
  const cfg = sampleConfig();
  const w = { temp: 12, condition: 'sunny' };
  assert.equal(buildView(cfg, baseStates(cfg), w).weather, w);
  assert.equal(buildView(cfg, baseStates(cfg), null).weather, null);
});

test('inputs are not mutated', () => {
  const cfg = sampleConfig();
  const s = baseStates(cfg, { lights: 'on', covers: 'open' });
  const cfgCopy = structuredClone(cfg);
  const sCopy = structuredClone(s);
  buildView(cfg, s, { a: 1 });
  assert.deepEqual(cfg, cfgCopy);
  assert.deepEqual(s, sCopy);
});

test('residents: one entry per group member in order, home only for state "home"', () => {
  const cfg = sampleConfig();
  const s = baseStates(cfg);
  s[cfg.residentiGroup] = st(cfg.residentiGroup, 'home', { entity_id: ['person.a', 'person.b', 'person.c'] });
  s['person.a'] = st('person.a', 'home', { friendly_name: 'Alice' });
  s['person.b'] = st('person.b', 'not_home');
  delete s['person.c'];
  assert.deepEqual(buildView(cfg, s, null).residents, [
    { name: 'Alice', home: true },
    { name: 'person.b', home: false },
    { name: 'person.c', home: false },
  ]);
  s['person.b'] = st('person.b', 'unavailable', { friendly_name: 'Bea' });
  assert.deepEqual(buildView(cfg, s, null).residents[1], { name: 'Bea', home: false });
});

test('residents: [] when the group is missing or unavailable', () => {
  const cfg = sampleConfig();
  const s = baseStates(cfg);
  s[cfg.residentiGroup] = st(cfg.residentiGroup, 'unavailable', { entity_id: ['person.a'] });
  assert.deepEqual(buildView(cfg, s, null).residents, []);
  delete s[cfg.residentiGroup];
  assert.deepEqual(buildView(cfg, s, null).residents, []);
});

test('scenes: each room lists its scenes (first = default) and no lit scene yet', () => {
  const cfg = sampleConfig();
  cfg.rooms[1].scenes = [{ entity: 'script.sala_soft', name: 'Soft' }, { entity: 'scene.sala_cena', name: 'Cena' }];
  const v = buildView(cfg, {}, null);
  assert.deepEqual(v.rooms[1].scenes, [
    { entity: 'script.sala_soft', name: 'Soft', default: true },
    { entity: 'scene.sala_cena', name: 'Cena', default: false },
  ]);
  assert.equal(v.rooms[1].scene, null);
  assert.deepEqual(v.rooms[0].scenes, []);
});

test('offScript: the view carries each room off script (null when none)', () => {
  const cfg = sampleConfig();
  cfg.rooms[1].offScript = 'script.sala_spegni';
  const v = buildView(cfg, {}, null);
  assert.equal(v.rooms[1].offScript, 'script.sala_spegni');
  assert.equal(v.rooms[0].offScript, null);
});

test('languages: the view carries the configured language', () => {
  const cfg = sampleConfig();
  assert.equal(buildView(cfg, {}, null).language, 'it');
  cfg.language = 'en';
  assert.equal(buildView(cfg, {}, null).language, 'en');
});

test('empty install: the view builds, nothing is set up, presence is unset', () => {
  const v = buildView(defaultConfig(), {}, null);
  assert.deepEqual(v.rooms, []);
  assert.equal(v.weather, null);
  assert.equal(v.presence, 'unset');
  assert.deepEqual(v.residents, []);
  assert.deepEqual(v.setup, { energy: false, climate: false });
  assert.deepEqual(v.scripts, { leave: false, arrive: false });
  const s = sampleConfig();
  s.energy.totalPower = 'sensor.p';
  s.rooms[0].temperature = 'sensor.t';
  const w = buildView(s, {}, null);
  assert.deepEqual(w.setup, { energy: true, climate: true });
  assert.deepEqual(w.scripts, { leave: true, arrive: true });
});
