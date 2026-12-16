import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, loadConfigWithStatus, saveConfig, validateConfig, withDefaults } from '../solution/src/config.js';
import { defaultConfig } from '../solution/src/default-config.js';
import { sampleConfig } from '../tools/sample-config.js';
import { renderErrors } from '../solution/public/i18n.js';
import { useLanguage } from './helpers/lang.js';

// Errors are { code, params }; S() flattens one so a test can look for a field name or value in it.
const S = (e) => JSON.stringify(e);
const codes = (errs) => errs.map((e) => e.code);
// What an unusable existing file falls back to: the empty defaults, in its language (else Italian).
const fallback = (language = 'it') => ({ ...defaultConfig(), language });

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ingresso-cfg-'));
}

function quiet(fn) {
  const orig = console.warn;
  const calls = [];
  console.warn = (...a) => calls.push(a);
  try { return [fn(), calls]; } finally { console.warn = orig; }
}

test('missing file returns defaults and does not write', () => {
  const p = path.join(tmpDir(), 'config.json');
  const [cfg, warns] = quiet(() => loadConfig(p));
  assert.deepEqual(cfg, defaultConfig());
  assert.equal(warns.length, 1);
  assert.equal(fs.existsSync(p), false);
});

test('corrupt JSON returns defaults', () => {
  const p = path.join(tmpDir(), 'config.json');
  fs.writeFileSync(p, '{not json');
  const [cfg, warns] = quiet(() => loadConfig(p));
  assert.deepEqual(cfg, fallback());
  assert.equal(warns.length, 1);
});

test('defaults are a deep copy and valid', () => {
  const a = sampleConfig();
  a.rooms[0].name = 'X';
  assert.notEqual(sampleConfig().rooms[0].name, 'X');
  assert.deepEqual(validateConfig(sampleConfig()), []);
  assert.equal(sampleConfig().tabletIp, null);
  assert.equal(sampleConfig().weather, 'weather.forecast_home');
  const studio = sampleConfig().rooms.find((r) => r.name === 'Studio');
  assert.deepEqual(studio.lights, ['light.scrivania']);
  assert.equal(sampleConfig().rooms.length, 8);
});

test('save then load round-trips and creates parent dir', () => {
  const p = path.join(tmpDir(), 'sub', 'dir', 'config.json');
  const cfg = sampleConfig();
  cfg.tabletIp = '192.168.1.50';
  saveConfig(p, cfg);
  assert.deepEqual(loadConfig(p), cfg);
  assert.deepEqual(fs.readdirSync(path.dirname(p)), ['config.json']);
});

test('saveConfig rejects invalid config with error list', () => {
  const p = path.join(tmpDir(), 'config.json');
  const cfg = sampleConfig();
  cfg.rooms[0].name = '';
  assert.throws(() => saveConfig(p, cfg), (e) => /^Invalid configuration: /.test(e.message) && codes(e.errors).includes('room.nameRequired'));
  assert.equal(fs.existsSync(p), false);
});

test('validateConfig flags bad rooms, lights, covers, missing fields', () => {
  const cfg = sampleConfig();
  cfg.rooms = [
    { name: '  ', lights: [], covers: [] },
    { name: 'A', lights: ['sensor.x'], covers: [] },
    { name: 'B', lights: ['light.ok', 'switch.ok'], covers: ['light.nope'] },
  ];
  const errs = validateConfig(cfg);
  assert.equal(errs.length, 3);
  assert.deepEqual(errs[0], { code: 'room.nameRequired', params: { room: 0, n: 1 } });
  assert.match(S(errs[1]), /sensor\.x/);
  assert.match(S(errs[2]), /light\.nope/);
  // Optional since an empty install has none of them.
  for (const k of ['weather', 'leaveScript', 'arriveScript', 'residentiGroup']) {
    const c = sampleConfig();
    delete c[k];
    assert.deepEqual(validateConfig(c), [], k);
    c[k] = null;
    assert.deepEqual(validateConfig(c), [], `${k} null`);
  }
});

test('valid JSON with invalid shape falls back to defaults with one warn', () => {
  const bad = [
    'null', '[]', '{}',
    JSON.stringify((() => { const c = sampleConfig(); delete c.rooms; return c; })()),
    JSON.stringify((() => { const c = sampleConfig(); c.rooms[0].lights = 'light.x'; return c; })()),
    JSON.stringify((() => { const c = sampleConfig(); c.rooms[0].covers = {}; return c; })()),
  ];
  for (const txt of bad) {
    const p = path.join(tmpDir(), 'config.json');
    fs.writeFileSync(p, txt);
    const [cfg, warns] = quiet(() => loadConfig(p));
    assert.deepEqual(cfg, fallback(), txt);
    assert.equal(warns.length, 1, txt);
  }
  for (const v of [null, [], {}, 'x']) assert.ok(validateConfig(v).length > 0);
});

test('validate: entity domains are restricted and ids well-formed', () => {
  const cases = [
    ['leaveScript', 'light.x'], ['arriveScript', 'automation.x'], ['weather', 'script.x'],
    ['residentiGroup', 'person.x'], ['weather', 'weather.Bad-Id'],
  ];
  for (const [k, v] of cases) {
    const c = sampleConfig();
    c[k] = v;
    assert.ok(validateConfig(c).some((e) => S(e).includes(k)), `${k}=${v}`);
  }
  let c = sampleConfig();
  c.presenceAutomations = ['script.x'];
  assert.ok(validateConfig(c).some((e) => S(e).includes('presenceAutomations')));
  c = sampleConfig();
  c.rooms[0].lights = ['light.a b'];
  assert.ok(validateConfig(c).length > 0);
  c = sampleConfig();
  c.rooms[0].covers = ['cover.x/../y'];
  assert.ok(validateConfig(c).length > 0);
  assert.deepEqual(validateConfig(sampleConfig()), []);
});

test('validateConfig checks tabletIp is null or an IPv4 dotted quad', () => {
  const ok = (ip) => { const c = sampleConfig(); c.tabletIp = ip; return validateConfig(c); };
  assert.deepEqual(ok(null), []);
  assert.deepEqual(ok('192.168.1.50'), []);
  assert.deepEqual(ok('10.0.0.0'), []);
  for (const bad of ['', 'abc', '192.168.1', '256.1.1.1', '1.2.3.4.5', '::1', ' 1.2.3.4', '192.168.1.050', '01.2.3.4', '1.2.3.00', '1.2.3.256']) {
    assert.ok(ok(bad).some((e) => /tabletIp/.test(S(e))), `should reject ${JSON.stringify(bad)}`);
  }
});

test('defaults carry config v2 sections', () => {
  const d = sampleConfig();
  assert.equal(d.rooms[0].temperature, null);
  assert.equal(d.rooms[0].humidity, null);
  assert.deepEqual(d.outside, { temperature: null, humidity: null, label: 'Roma' });
  assert.equal(d.energy.limitKw, 4.5);
  assert.equal(d.energy.avgWeekdays, 8);
  assert.deepEqual(d.energy.subMeters, []);
  assert.deepEqual(d.ui, { undoSeconds: 10, homeAfterSeconds: 60, showRain: false });
  assert.deepEqual(d.presets.whites.map((w) => w.kelvin), [2700, 4000, 6000]);
  assert.equal(d.presets.colors.length, 6);
  assert.deepEqual(validateConfig(d), []);
});

test('old-shape config loads with new sections defaulted', () => {
  const old = sampleConfig();
  delete old.outside; delete old.energy; delete old.presets; delete old.ui;
  for (const r of old.rooms) { delete r.temperature; delete r.humidity; }
  const p = path.join(tmpDir(), 'config.json');
  fs.writeFileSync(p, JSON.stringify(old));
  const [cfg, warns] = quiet(() => loadConfig(p));
  assert.equal(warns.length, 0);
  const d = defaultConfig();
  const want = { ...sampleConfig(), outside: d.outside, energy: d.energy, presets: d.presets, ui: d.ui };
  assert.deepEqual(cfg, want);
});

test('withDefaults is pure, never overwrites present values, merges objects', () => {
  const src = { ...sampleConfig(), tabletIp: '10.0.0.5', energy: { limitKw: 6 }, ui: { undoSeconds: 5 } };
  src.rooms = [{ name: 'A' }];
  src.presets = { whites: [{ id: 'x', name: 'X', kelvin: 3000 }] };
  delete src.outside;
  const copy = structuredClone(src);
  const out = withDefaults(src);
  assert.deepEqual(src, copy);
  assert.notEqual(out, src);
  assert.equal(out.tabletIp, '10.0.0.5');
  assert.equal(out.energy.limitKw, 6);
  assert.equal(out.energy.avgWeekdays, 8);
  assert.equal(out.ui.undoSeconds, 5);
  assert.equal(out.ui.homeAfterSeconds, 60);
  assert.deepEqual(out.presets.whites, src.presets.whites);
  assert.equal(out.presets.colors.length, 6);
  assert.deepEqual(out.rooms[0], { name: 'A', lights: [], covers: [], scenes: [], temperature: null, humidity: null });
  assert.equal(out.outside.label, '', 'a missing section comes from the (empty) defaults');
});

test('validate v2: numeric ranges', () => {
  const bad = (fn) => { const c = sampleConfig(); fn(c); return validateConfig(c); };
  for (const v of [0, -1, 0.4, 4.55, 30.1, 'x', NaN, Infinity]) assert.ok(bad((c) => { c.energy.limitKw = v; }).some((e) => /limitKw/.test(S(e))), `limitKw ${v}`);
  for (const v of [2, 31, 'x']) assert.ok(bad((c) => { c.ui.undoSeconds = v; }).some((e) => /undoSeconds/.test(S(e))), `undo ${v}`);
  for (const v of [14, 301]) assert.ok(bad((c) => { c.ui.homeAfterSeconds = v; }).some((e) => /homeAfterSeconds/.test(S(e))), `home ${v}`);
  for (const v of [0, 21, 1.5]) assert.ok(bad((c) => { c.energy.avgWeekdays = v; }).some((e) => /avgWeekdays/.test(S(e))), `avg ${v}`);
  assert.ok(bad((c) => { c.ui.showRain = 'no'; }).some((e) => /showRain/.test(S(e))));
  assert.deepEqual(bad((c) => { c.energy.limitKw = 30; c.ui.undoSeconds = 3; c.ui.homeAfterSeconds = 300; c.energy.avgWeekdays = 1; }), []);
});

test('validate v2: sensors and label', () => {
  const bad = (fn) => { const c = sampleConfig(); fn(c); return validateConfig(c); };
  assert.ok(bad((c) => { c.rooms[0].temperature = 'light.x'; }).some((e) => /temperature/.test(S(e))));
  assert.ok(bad((c) => { c.rooms[0].humidity = 5; }).some((e) => /humidity/.test(S(e))));
  assert.ok(bad((c) => { c.outside.temperature = 'switch.x'; }).some((e) => /outside/.test(S(e))));
  assert.ok(bad((c) => { c.energy.totalPower = 'weather.x'; }).some((e) => /totalPower/.test(S(e))));
  assert.ok(bad((c) => { c.energy.garageEnergy = 'x'; }).some((e) => /garageEnergy/.test(S(e))));
  assert.ok(bad((c) => { c.energy.subMeters = ['sensor.ok', 'light.no']; }).some((e) => /subMeters/.test(S(e))));
  assert.ok(bad((c) => { c.energy.subMeters = 'sensor.a'; }).some((e) => /subMeters/.test(S(e))));
  assert.ok(bad((c) => { c.outside.temperature = 'sensor.ot'; c.outside.label = ''; }).some((e) => /label/.test(S(e))));
  assert.deepEqual(bad((c) => { c.outside.label = ''; }), []);
  assert.ok(bad((c) => { c.outside.label = 'x'.repeat(41); }).some((e) => /label/.test(S(e))));
  assert.deepEqual(bad((c) => {
    c.rooms[0].temperature = 'sensor.t'; c.rooms[0].humidity = 'sensor.h';
    c.outside.temperature = 'sensor.ot'; c.energy.totalPower = 'sensor.p'; c.energy.subMeters = ['sensor.a'];
  }), []);
});

test('validate v2: presets', () => {
  const bad = (fn) => { const c = sampleConfig(); fn(c); return validateConfig(c); };
  for (const k of [1499, 6501, 'x']) assert.ok(bad((c) => { c.presets.whites[0].kelvin = k; }).some((e) => /kelvin/.test(S(e))), `k ${k}`);
  for (const rgb of ['#FFF', 'F3B489', '#GGGGGG', '#F3B4890']) assert.ok(bad((c) => { c.presets.colors[0].rgb = rgb; }).some((e) => /rgb/.test(S(e))), rgb);
  assert.ok(bad((c) => { c.presets.colors[0].id = 'calda'; }).some((e) => e.code === 'preset.idRepeated'));
  for (const id of ['Bad', 'a-b', '', 'a b']) assert.ok(bad((c) => { c.presets.colors[0].id = id; }).some((e) => /id/.test(S(e))), id);
  assert.ok(bad((c) => { c.presets.whites[0].name = ''; }).some((e) => e.code === 'preset.name'));
  assert.ok(bad((c) => { c.presets.whites[0].name = 'x'.repeat(25); }).some((e) => e.code === 'preset.name'));
  assert.ok(bad((c) => { for (let i = 0; i < 4; i++) c.presets.colors.push({ id: `extra${i}`, name: 'E', rgb: '#112233' }); }).some((e) => /12/.test(S(e))));
  assert.ok(bad((c) => { c.presets.whites = 'x'; }).some((e) => /whites/.test(S(e))));
});

test('withDefaults fills a legacy room missing temperature/humidity and keeps present ones', () => {
  const c = sampleConfig();
  c.rooms = [{ name: 'A', lights: ['light.a'], covers: [] }, { name: 'B', lights: [], covers: [], temperature: 'sensor.t' }];
  const out = withDefaults(c);
  assert.equal(out.rooms[0].temperature, null);
  assert.equal(out.rooms[0].humidity, null);
  assert.equal(out.rooms[1].temperature, 'sensor.t');
  assert.equal(out.rooms[1].humidity, null);
});

test('validate: duplicate room names (case-insensitive) rejected', () => {
  const c = sampleConfig();
  c.rooms[1].name = ' ingresso';
  assert.ok(validateConfig(c).some((e) => e.code === 'room.nameRepeated'));
});

test('validate: sub-meters no duplicates, not total/garage, max 20', () => {
  const bad = (fn) => { const c = sampleConfig(); fn(c); return validateConfig(c); };
  assert.ok(bad((c) => { c.energy.subMeters = ['sensor.a', 'sensor.a']; }).some((e) => e.code === 'energy.subMetersRepeated'));
  assert.ok(bad((c) => { c.energy.totalPower = 'sensor.t'; c.energy.subMeters = ['sensor.t']; }).some((e) => /totalPower/.test(S(e))));
  assert.ok(bad((c) => { c.energy.garagePower = 'sensor.g'; c.energy.subMeters = ['sensor.g']; }).some((e) => /garagePower/.test(S(e))));
  assert.ok(bad((c) => { c.energy.subMeters = Array.from({ length: 21 }, (_, i) => `sensor.s${i}`); }).some((e) => e.code === 'energy.subMetersTooMany' && e.params.max === 20));
  assert.deepEqual(bad((c) => { c.energy.subMeters = Array.from({ length: 20 }, (_, i) => `sensor.s${i}`); }), []);
});

test('withDefaults uppercases preset rgb; lowercase accepted by validation', () => {
  const c = sampleConfig();
  c.presets.colors[0].rgb = '#f3b489';
  assert.deepEqual(validateConfig(c), []);
  assert.equal(withDefaults(c).presets.colors[0].rgb, '#F3B489');
});

test('validate R15: at most 8 rooms and at most 1 cover per room', () => {
  const c = sampleConfig();
  assert.equal(c.rooms.length, 8);
  assert.deepEqual(validateConfig(c), []);
  c.rooms.push({ name: 'Nona', lights: [], covers: [], temperature: null, humidity: null });
  const errs = validateConfig(c);
  assert.equal(errs.length, 1);
  assert.deepEqual(errs[0], { code: 'room.tooMany', params: { max: 8, count: 9 } });
  const d = sampleConfig();
  d.rooms[1].covers.push('cover.seconda');
  const e2 = validateConfig(d);
  assert.equal(e2.length, 1);
  assert.equal(e2[0].code, 'room.coversTooMany');
  assert.equal(e2[0].params.name, 'Sala');
});

test('validate: limitKw 0.5-30 with at most one decimal (same as the settings page)', () => {
  for (const v of [0.5, 4.5, 12.3, 30]) {
    const c = sampleConfig();
    c.energy.limitKw = v;
    assert.deepEqual(validateConfig(c), [], `limit ${v}`);
  }
});

test('validateConfig errors read in the active language', () => {
  const c = sampleConfig();
  c.tabletIp = 'x'; c.rooms[0].lights = ['sensor.x']; c.ui.undoSeconds = 99; c.presets.whites[0].kelvin = 1;
  const errs = validateConfig(c);
  assert.equal(errs.length, 4);
  const it = renderErrors(errs, useLanguage('it'));
  assert.doesNotMatch(it, /\b(must|required|at most|duplicate)\b/, it);
  assert.match(it, /Stanza "Ingresso": la luce "sensor\.x" deve iniziare con light\. o switch\./);
  assert.match(renderErrors(errs, useLanguage('en')), /Room "Ingresso": the light "sensor\.x" must start with light\. or switch\./);
  assert.equal(renderErrors([{ code: 'nope', params: {} }], useLanguage('en')), 'Invalid setting (nope).');
});

const at = new Date(2026, 11, 15, 9, 5, 7);

test('R23 (a): an invalid existing file is copied to config.json.invalid-YYYYMMDD-HHMMSS once and the path is logged', () => {
  const d = tmpDir();
  const p = path.join(d, 'config.json');
  const bad = JSON.stringify({ ...sampleConfig(), rooms: 'x' });
  fs.writeFileSync(p, bad);
  const warns = [];
  const r = loadConfigWithStatus(p, { now: at, warn: (m) => warns.push(m) });
  const backup = path.join(d, 'config.json.invalid-20261215-090507');
  assert.equal(r.error.backup, backup);
  assert.equal(fs.readFileSync(backup, 'utf8'), bad);
  assert.equal(fs.readFileSync(p, 'utf8'), bad, 'original untouched');
  assert.equal(warns.length, 1);
  assert.ok(warns[0].includes(backup));
  // A second load in the same second never overwrites the first copy (different bytes -> new copy).
  const bad2 = JSON.stringify({ ...sampleConfig(), rooms: 'y' });
  fs.writeFileSync(p, bad2);
  const r2 = loadConfigWithStatus(p, { now: at, warn() {} });
  assert.equal(r2.error.backup, `${backup}-2`);
  assert.equal(fs.readFileSync(`${backup}-2`, 'utf8'), bad2);
  assert.equal(fs.readFileSync(backup, 'utf8'), bad, 'first copy untouched');
  assert.equal(fs.readdirSync(d).length, 3);
});

test('R23 (a): restarting on an unchanged invalid file reuses the existing identical backup', () => {
  const d = tmpDir();
  const p = path.join(d, 'config.json');
  const bad = JSON.stringify({ ...sampleConfig(), rooms: 'x' });
  fs.writeFileSync(p, bad);
  const first = loadConfigWithStatus(p, { now: at, warn() {} }).error.backup;
  const later = new Date(2026, 11, 16, 10, 0, 0);
  const warns = [];
  const r = loadConfigWithStatus(p, { now: later, warn: (m) => warns.push(m) });
  assert.equal(r.error.backup, first, 'existing path reported as backup');
  assert.ok(warns[0].includes(first));
  assert.deepEqual(fs.readdirSync(d).sort(), ['config.json', path.basename(first)]);
  // Same bytes again after a different invalid version: still the first copy, no new file.
  fs.writeFileSync(p, '{not json');
  const other = loadConfigWithStatus(p, { now: later, warn() {} }).error.backup;
  assert.notEqual(other, first);
  fs.writeFileSync(p, bad);
  assert.equal(loadConfigWithStatus(p, { now: later, warn() {} }).error.backup, first);
  assert.equal(fs.readdirSync(d).length, 3);
});

test('R23 (a): corrupt JSON is backed up too; a missing or valid file is not', () => {
  const d = tmpDir();
  const p = path.join(d, 'config.json');
  assert.deepEqual(loadConfigWithStatus(p, { now: at, warn() {} }).error, null);
  fs.writeFileSync(p, '{not json');
  const r = loadConfigWithStatus(p, { now: at, warn() {} });
  assert.deepEqual(codes(r.error.errors), ['config.invalidJson']);
  assert.equal(fs.readFileSync(r.error.backup, 'utf8'), '{not json');
  const d2 = tmpDir();
  const p2 = path.join(d2, 'config.json');
  saveConfig(p2, sampleConfig());
  assert.equal(loadConfigWithStatus(p2, { now: at, warn() {} }).error, null);
  assert.deepEqual(fs.readdirSync(d2), ['config.json']);
});

test('R23 (b): defaults keep a valid tabletIp from the raw file; an invalid one is dropped', () => {
  const p = path.join(tmpDir(), 'config.json');
  fs.writeFileSync(p, JSON.stringify({ ...sampleConfig(), tabletIp: '192.168.1.50', ui: { undoSeconds: 99 } }));
  const r = loadConfigWithStatus(p, { now: at, warn() {} });
  assert.deepEqual(codes(r.error.errors), ['ui.undoSeconds']);
  assert.deepEqual(r.config, { ...fallback(), tabletIp: '192.168.1.50' });
  fs.writeFileSync(p, JSON.stringify({ ...sampleConfig(), tabletIp: '999.1.1.1' }));
  assert.equal(loadConfigWithStatus(p, { now: at, warn() {} }).config.tabletIp, null);
});

test('R23 (b): tabletIp is salvaged by regex from a file that is not valid JSON, only when it is IPv4', () => {
  const p = path.join(tmpDir(), 'config.json');
  fs.writeFileSync(p, '{\n  "tabletIp" : "192.168.1.50",\n  "rooms": [ oops\n');
  const r = loadConfigWithStatus(p, { now: at, warn() {} });
  assert.deepEqual(codes(r.error.errors), ['config.invalidJson']);
  assert.equal(r.config.tabletIp, '192.168.1.50');
  for (const bad of ['{"tabletIp": "999.1.1.1", oops', '{"tabletIp": "tablet.local", oops', '{"tabletIp": "1.2.3.4 ", oops', '{oops']) {
    fs.writeFileSync(p, bad);
    assert.equal(loadConfigWithStatus(p, { now: at, warn() {} }).config.tabletIp, null, bad);
  }
});

test('R23 (b): parseable JSON never falls back to the regex (tabletIp of a non-object is ignored)', () => {
  const p = path.join(tmpDir(), 'config.json');
  fs.writeFileSync(p, JSON.stringify(['"tabletIp": "192.168.1.50"']));
  assert.equal(loadConfigWithStatus(p, { now: at, warn() {} }).config.tabletIp, null);
});

test('lightHold: defaults to {}, seconds 0-60 per light/switch entity', () => {
  assert.deepEqual(sampleConfig().lightHold, {});
  assert.deepEqual(withDefaults({ ...sampleConfig(), lightHold: undefined }).lightHold, undefined, 'present key kept as is');
  const legacy = sampleConfig();
  delete legacy.lightHold;
  assert.deepEqual(withDefaults(legacy).lightHold, {}, 'an older file gets the empty default');
  const ok = { ...sampleConfig(), lightHold: { 'light.switch_8_lightbulb': 10, 'switch.presa': 0, 'light.x': 60 } };
  assert.deepEqual(validateConfig(ok), []);
  const errs = (lightHold) => validateConfig({ ...sampleConfig(), lightHold });
  assert.ok(errs([]).some((e) => e.code === 'config.notObject' && e.params.field === 'lightHold'));
  assert.ok(errs({ 'cover.x': 5 }).some((e) => e.code === 'lightHold.entity' && e.params.value === 'cover.x'));
  for (const v of [-1, 61, 2.5, '5', null]) {
    assert.ok(errs({ 'light.x': v }).some((e) => e.code === 'lightHold.seconds' && e.params.max === 60), `value ${v}`);
  }
});

test('scenes: withDefaults fills scenes: [] on rooms', () => {
  const c = sampleConfig();
  delete c.rooms[1].scenes;
  assert.deepEqual(withDefaults(c).rooms[1].scenes, []);
});

test('scenes: a valid list passes', () => {
  const c = sampleConfig();
  c.rooms[1].scenes = [{ entity: 'script.sala_soft', name: 'Soft' }, { entity: 'scene.sala_cena', name: 'Cena' }];
  assert.deepEqual(validateConfig(c), []);
});

test('scenes: each bad value gives one error naming the room', () => {
  const errs = (scenes) => {
    const c = sampleConfig();
    c.rooms[1].scenes = scenes;
    return validateConfig(c);
  };
  const a = (name) => ({ entity: 'script.a', name });
  const cases = [
    ['x', 'scene.list', {}],
    [[{ entity: 'light.x', name: 'A' }], 'scene.invalid', { value: 'light.x' }],
    [[a('  ')], 'scene.nameRequired', { value: 'script.a' }],
    [[a('Quindici caratt')], 'scene.nameTooLong', { value: 'script.a', max: 14 }],
    [[a('A'), a('B')], 'scene.repeated', { value: 'script.a' }],
    [Array.from({ length: 7 }, (_, i) => ({ entity: `script.s${i}`, name: `S${i}` })), 'scene.tooMany', { max: 6, count: 7 }],
  ];
  const sala = { room: 1, n: 2, name: 'Sala' };
  for (const [scenes, code, params] of cases) {
    const e = errs(scenes);
    assert.equal(e.length, 1, `${code}: ${JSON.stringify(e)}`);
    assert.deepEqual(e[0], { code, params: { ...sala, ...params } });
  }
  useLanguage('it');
  assert.equal(renderErrors(errs([a('A'), a('B')])), 'Stanza "Sala": scena "script.a" ripetuta');
});

test('offScript: null, missing or a script passes; anything else is one error', () => {
  const errs = (v) => { const c = sampleConfig(); c.rooms[1].offScript = v; return validateConfig(c); };
  assert.deepEqual(errs('script.sala_spegni'), []);
  assert.deepEqual(errs(null), []);
  assert.deepEqual(errs(undefined), []);
  for (const bad of ['scene.x', 'light.a', 42, '']) {
    const e = errs(bad);
    assert.equal(e.length, 1);
    assert.deepEqual(e[0], { code: 'room.offScriptInvalid', params: { room: 1, n: 2, name: 'Sala' } });
  }
});

// ---------- languages and the empty first install ----------

test('new install: defaultConfig is empty and English', () => {
  const d = defaultConfig();
  assert.equal(d.language, 'en');
  assert.deepEqual(d.rooms, []);
  assert.deepEqual(d.presenceAutomations, []);
  for (const k of ['weather', 'leaveScript', 'arriveScript', 'residentiGroup', 'tabletIp']) assert.equal(d[k], null);
  assert.deepEqual(d.outside, { temperature: null, humidity: null, label: '' });
  assert.equal(d.energy.limitKw, 3);
  assert.deepEqual(d.presets.whites.map((w) => [w.id, w.name, w.kelvin]), [['calda', 'Warm', 2700], ['naturale', 'Neutral', 4000], ['fredda', 'Cool', 6000]]);
  assert.deepEqual(d.presets.colors.map((c) => c.name), ['Peach', 'Pink', 'Violet', 'Blue', 'Green', 'Soft red']);
  assert.deepEqual(validateConfig(d), []);
});

test('legacy file: a complete pre-change file loads as itself plus language it', () => {
  const old = sampleConfig();
  delete old.language;
  const p = path.join(tmpDir(), 'config.json');
  fs.writeFileSync(p, JSON.stringify(old, null, 2));
  const r = loadConfigWithStatus(p, { now: at, warn() {}, languages: ['en', 'it'] });
  assert.equal(r.error, null);
  assert.deepEqual(r.config, { ...old, language: 'it' });
});

test('invalid file keeps a valid language from the raw file, else it; no file -> en', () => {
  const load = (text) => { const p = path.join(tmpDir(), 'config.json'); fs.writeFileSync(p, text); return loadConfigWithStatus(p, { now: at, warn() {}, languages: ['en', 'it'] }); };
  assert.equal(load(JSON.stringify({ ...sampleConfig(), language: 'en', rooms: 'x' })).config.language, 'en');
  assert.equal(load('{ "language": "en", "rooms": [ oops').config.language, 'en');
  assert.equal(load('{ "language": "xx", oops').config.language, 'it');
  assert.equal(load('{}').config.language, 'it');
  assert.deepEqual(load('{}').config, fallback());
  const none = loadConfigWithStatus(path.join(tmpDir(), 'config.json'), { warn() {} });
  assert.equal(none.config.language, 'en');
});

test('language must be one of the available codes', () => {
  const c = defaultConfig();
  c.language = 'xx';
  assert.deepEqual(validateConfig(c, { languages: ['en', 'it'] }), [{ code: 'language.unknown', params: { value: 'xx' } }]);
  c.language = 'en';
  assert.deepEqual(validateConfig(c, { languages: ['en', 'it'] }), []);
  c.language = 'EN';
  assert.equal(validateConfig(c)[0].code, 'language.unknown');
});

test('weather, scripts and group are optional but must be the right domain when set', () => {
  const c = defaultConfig();
  c.leaveScript = 'light.x';
  assert.deepEqual(validateConfig(c), [{ code: 'entity.domain', params: { field: 'leaveScript', domain: 'script' } }]);
});

test('a settings save without language is Italian (legacy rule); with one it is kept', () => {
  const { language, ...noLang } = sampleConfig();
  assert.equal(withDefaults(noLang).language, 'it');
  assert.equal(withDefaults({ ...noLang, language: 'en' }).language, 'en');
});

test('a saved language no longer available falls back to English at load and keeps the rest of the config', () => {
  const p = path.join(tmpDir(), 'config.json');
  fs.writeFileSync(p, JSON.stringify({ ...sampleConfig(), language: 'de' }));
  const warns = [];
  const r = loadConfigWithStatus(p, { now: at, warn: (m) => warns.push(m), languages: ['en', 'it'] });
  assert.equal(r.error, null, 'not an invalid file: no backup, no empty house');
  assert.deepEqual(r.config, { ...sampleConfig(), language: 'en' });
  assert.equal(warns.length, 1);
  assert.deepEqual(fs.readdirSync(path.dirname(p)), ['config.json']);
  // A save still refuses an unknown language.
  assert.equal(validateConfig({ ...sampleConfig(), language: 'de' }, { languages: ['en', 'it'] })[0].code, 'language.unknown');
});
