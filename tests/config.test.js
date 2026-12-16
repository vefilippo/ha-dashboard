import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, loadConfigWithStatus, saveConfig, validateConfig, withDefaults } from '../solution/src/config.js';
import { defaultConfig } from '../solution/src/default-config.js';
import { sampleConfig } from '../tools/sample-config.js';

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
  assert.deepEqual(cfg, sampleConfig());
  assert.equal(warns.length, 1);
  assert.equal(fs.existsSync(p), false);
});

test('corrupt JSON returns defaults', () => {
  const p = path.join(tmpDir(), 'config.json');
  fs.writeFileSync(p, '{not json');
  const [cfg, warns] = quiet(() => loadConfig(p));
  assert.deepEqual(cfg, sampleConfig());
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
  assert.throws(() => saveConfig(p, cfg), /Configurazione non valida: .*nome/);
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
  assert.match(errs[0], /il nome è obbligatorio/);
  assert.match(errs[1], /sensor\.x/);
  assert.match(errs[2], /light\.nope/);
  for (const k of ['weather', 'leaveScript', 'arriveScript', 'residentiGroup']) {
    const c = sampleConfig();
    delete c[k];
    assert.ok(validateConfig(c).some((e) => e.includes(k)), k);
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
    assert.deepEqual(cfg, sampleConfig(), txt);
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
    assert.ok(validateConfig(c).some((e) => e.includes(k)), `${k}=${v}`);
  }
  let c = sampleConfig();
  c.presenceAutomations = ['script.x'];
  assert.ok(validateConfig(c).some((e) => e.includes('presenceAutomations')));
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
    assert.ok(ok(bad).some((e) => /tabletIp/.test(e)), `should reject ${JSON.stringify(bad)}`);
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
  assert.deepEqual(cfg, sampleConfig());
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
  assert.equal(out.outside.label, 'Roma');
});

test('validate v2: numeric ranges', () => {
  const bad = (fn) => { const c = sampleConfig(); fn(c); return validateConfig(c); };
  for (const v of [0, -1, 0.4, 4.55, 30.1, 'x', NaN, Infinity]) assert.ok(bad((c) => { c.energy.limitKw = v; }).some((e) => /limitKw/.test(e)), `limitKw ${v}`);
  for (const v of [2, 31, 'x']) assert.ok(bad((c) => { c.ui.undoSeconds = v; }).some((e) => /undoSeconds/.test(e)), `undo ${v}`);
  for (const v of [14, 301]) assert.ok(bad((c) => { c.ui.homeAfterSeconds = v; }).some((e) => /homeAfterSeconds/.test(e)), `home ${v}`);
  for (const v of [0, 21, 1.5]) assert.ok(bad((c) => { c.energy.avgWeekdays = v; }).some((e) => /avgWeekdays/.test(e)), `avg ${v}`);
  assert.ok(bad((c) => { c.ui.showRain = 'no'; }).some((e) => /showRain/.test(e)));
  assert.deepEqual(bad((c) => { c.energy.limitKw = 30; c.ui.undoSeconds = 3; c.ui.homeAfterSeconds = 300; c.energy.avgWeekdays = 1; }), []);
});

test('validate v2: sensors and label', () => {
  const bad = (fn) => { const c = sampleConfig(); fn(c); return validateConfig(c); };
  assert.ok(bad((c) => { c.rooms[0].temperature = 'light.x'; }).some((e) => /temperature/.test(e)));
  assert.ok(bad((c) => { c.rooms[0].humidity = 5; }).some((e) => /humidity/.test(e)));
  assert.ok(bad((c) => { c.outside.temperature = 'switch.x'; }).some((e) => /outside/.test(e)));
  assert.ok(bad((c) => { c.energy.totalPower = 'weather.x'; }).some((e) => /totalPower/.test(e)));
  assert.ok(bad((c) => { c.energy.garageEnergy = 'x'; }).some((e) => /garageEnergy/.test(e)));
  assert.ok(bad((c) => { c.energy.subMeters = ['sensor.ok', 'light.no']; }).some((e) => /subMeters/.test(e)));
  assert.ok(bad((c) => { c.energy.subMeters = 'sensor.a'; }).some((e) => /subMeters/.test(e)));
  assert.ok(bad((c) => { c.outside.temperature = 'sensor.ot'; c.outside.label = ''; }).some((e) => /label/.test(e)));
  assert.deepEqual(bad((c) => { c.outside.label = ''; }), []);
  assert.ok(bad((c) => { c.outside.label = 'x'.repeat(41); }).some((e) => /label/.test(e)));
  assert.deepEqual(bad((c) => {
    c.rooms[0].temperature = 'sensor.t'; c.rooms[0].humidity = 'sensor.h';
    c.outside.temperature = 'sensor.ot'; c.energy.totalPower = 'sensor.p'; c.energy.subMeters = ['sensor.a'];
  }), []);
});

test('validate v2: presets', () => {
  const bad = (fn) => { const c = sampleConfig(); fn(c); return validateConfig(c); };
  for (const k of [1499, 6501, 'x']) assert.ok(bad((c) => { c.presets.whites[0].kelvin = k; }).some((e) => /kelvin/.test(e)), `k ${k}`);
  for (const rgb of ['#FFF', 'F3B489', '#GGGGGG', '#F3B4890']) assert.ok(bad((c) => { c.presets.colors[0].rgb = rgb; }).some((e) => /rgb/.test(e)), rgb);
  assert.ok(bad((c) => { c.presets.colors[0].id = 'calda'; }).some((e) => /id ripetuto/.test(e)));
  for (const id of ['Bad', 'a-b', '', 'a b']) assert.ok(bad((c) => { c.presets.colors[0].id = id; }).some((e) => /id/.test(e)), id);
  assert.ok(bad((c) => { c.presets.whites[0].name = ''; }).some((e) => /nome/.test(e)));
  assert.ok(bad((c) => { c.presets.whites[0].name = 'x'.repeat(25); }).some((e) => /nome/.test(e)));
  assert.ok(bad((c) => { for (let i = 0; i < 4; i++) c.presets.colors.push({ id: `extra${i}`, name: 'E', rgb: '#112233' }); }).some((e) => /12/.test(e)));
  assert.ok(bad((c) => { c.presets.whites = 'x'; }).some((e) => /whites/.test(e)));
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
  assert.ok(validateConfig(c).some((e) => /nome stanza ripetuto/.test(e)));
});

test('validate: sub-meters no duplicates, not total/garage, max 20', () => {
  const bad = (fn) => { const c = sampleConfig(); fn(c); return validateConfig(c); };
  assert.ok(bad((c) => { c.energy.subMeters = ['sensor.a', 'sensor.a']; }).some((e) => /ripetuto/.test(e)));
  assert.ok(bad((c) => { c.energy.totalPower = 'sensor.t'; c.energy.subMeters = ['sensor.t']; }).some((e) => /totalPower/.test(e)));
  assert.ok(bad((c) => { c.energy.garagePower = 'sensor.g'; c.energy.subMeters = ['sensor.g']; }).some((e) => /garagePower/.test(e)));
  assert.ok(bad((c) => { c.energy.subMeters = Array.from({ length: 21 }, (_, i) => `sensor.s${i}`); }).some((e) => /al massimo 20/.test(e)));
  assert.deepEqual(bad((c) => { c.energy.subMeters = Array.from({ length: 20 }, (_, i) => `sensor.s${i}`); }), []);
});

test('withDefaults uppercases preset rgb; lowercase accepted by validation', () => {
  const c = sampleConfig();
  c.presets.colors[0].rgb = '#f3b489';
  assert.deepEqual(validateConfig(c), []);
  assert.equal(withDefaults(c).presets.colors[0].rgb, '#F3B489');
});

test('validate R15: at most 8 rooms and at most 1 cover per room (Italian messages)', () => {
  const c = sampleConfig();
  assert.equal(c.rooms.length, 8);
  assert.deepEqual(validateConfig(c), []);
  c.rooms.push({ name: 'Nona', lights: [], covers: [], temperature: null, humidity: null });
  const errs = validateConfig(c);
  assert.equal(errs.length, 1);
  assert.match(errs[0], /al massimo 8 stanze/);
  const d = sampleConfig();
  d.rooms[1].covers.push('cover.seconda');
  const e2 = validateConfig(d);
  assert.equal(e2.length, 1);
  assert.match(e2[0], /stanza "Sala"/);
  assert.match(e2[0], /al massimo una tapparella/);
});

test('validate: limitKw 0.5-30 with at most one decimal (same as the settings page)', () => {
  for (const v of [0.5, 4.5, 12.3, 30]) {
    const c = sampleConfig();
    c.energy.limitKw = v;
    assert.deepEqual(validateConfig(c), [], `limit ${v}`);
  }
});

test('validateConfig messages are Italian', () => {
  const c = sampleConfig();
  c.tabletIp = 'x'; c.rooms[0].lights = ['sensor.x']; c.ui.undoSeconds = 99; c.presets.whites[0].kelvin = 1;
  for (const e of validateConfig(c)) assert.doesNotMatch(e, /\b(must|required|at most|duplicate)\b/, e);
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
  assert.match(r.error.message, /JSON non valido/);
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
  assert.match(r.error.message, /undoSeconds/);
  assert.deepEqual(r.config, { ...sampleConfig(), tabletIp: '192.168.1.50' });
  fs.writeFileSync(p, JSON.stringify({ ...sampleConfig(), tabletIp: '999.1.1.1' }));
  assert.equal(loadConfigWithStatus(p, { now: at, warn() {} }).config.tabletIp, null);
});

test('R23 (b): tabletIp is salvaged by regex from a file that is not valid JSON, only when it is IPv4', () => {
  const p = path.join(tmpDir(), 'config.json');
  fs.writeFileSync(p, '{\n  "tabletIp" : "192.168.1.50",\n  "rooms": [ oops\n');
  const r = loadConfigWithStatus(p, { now: at, warn() {} });
  assert.match(r.error.message, /JSON non valido/);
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

test('lightHold: defaults to {}, seconds 0-60 per light/switch entity (Italian messages)', () => {
  assert.deepEqual(sampleConfig().lightHold, {});
  assert.deepEqual(withDefaults({ ...sampleConfig(), lightHold: undefined }).lightHold, undefined, 'present key kept as is');
  const legacy = sampleConfig();
  delete legacy.lightHold;
  assert.deepEqual(withDefaults(legacy).lightHold, {}, 'an older file gets the empty default');
  const ok = { ...sampleConfig(), lightHold: { 'light.switch_8_lightbulb': 10, 'switch.presa': 0, 'light.x': 60 } };
  assert.deepEqual(validateConfig(ok), []);
  const errs = (lightHold) => validateConfig({ ...sampleConfig(), lightHold });
  assert.ok(errs([]).some((e) => /^lightHold: deve essere un oggetto/.test(e)));
  assert.ok(errs({ 'cover.x': 5 }).some((e) => /"cover\.x" deve iniziare con light\. o switch\./.test(e)));
  for (const v of [-1, 61, 2.5, '5', null]) {
    assert.ok(errs({ 'light.x': v }).some((e) => /un numero intero di secondi da 0 a 60/.test(e)), `value ${v}`);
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

test('scenes: each bad value gives one Italian error naming the room', () => {
  const errs = (scenes) => {
    const c = sampleConfig();
    c.rooms[1].scenes = scenes;
    return validateConfig(c);
  };
  const a = (name) => ({ entity: 'script.a', name });
  const cases = [
    ['x', 'scenes deve essere un elenco'],
    [[{ entity: 'light.x', name: 'A' }], 'la scena "light.x" deve iniziare con script. o scene.'],
    [[a('  ')], 'scena "script.a": scrivi un nome'],
    [[a('Quindici caratt')], 'scena "script.a": nome lungo al massimo 14 caratteri'],
    [[a('A'), a('B')], 'scena "script.a" ripetuta'],
    [Array.from({ length: 7 }, (_, i) => ({ entity: `script.s${i}`, name: `S${i}` })), 'al massimo 6 scene per stanza (sono 7)'],
  ];
  for (const [scenes, msg] of cases) {
    const e = errs(scenes);
    assert.equal(e.length, 1, `${msg}: ${JSON.stringify(e)}`);
    assert.equal(e[0], `stanza "Sala": ${msg}`);
  }
});

test('offScript: null, missing or a script passes; anything else is one Italian error', () => {
  const errs = (v) => { const c = sampleConfig(); c.rooms[1].offScript = v; return validateConfig(c); };
  assert.deepEqual(errs('script.sala_spegni'), []);
  assert.deepEqual(errs(null), []);
  assert.deepEqual(errs(undefined), []);
  for (const bad of ['scene.x', 'light.a', 42, '']) {
    const e = errs(bad);
    assert.equal(e.length, 1);
    assert.match(e[0], /stanza "Sala": "Spegni con" deve essere uno script/);
  }
});
