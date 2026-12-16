import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  moveRoom, addRoom, removeRoom, toggleEntity, buildPayload, sortChecked,
  slugId, configToState, addPreset, removePreset, renamePreset, presetCount, canAddPreset, MAX_PRESETS,
  canAddRoom, MAX_ROOMS, canAddCover, MAX_COVERS_PER_ROOM, MAX_SUBMETERS, setPowerSensor, subMeterCandidates, sensorOptions, validateState, holdLights, MAX_HOLD_SECONDS,
  configErrorText, MAX_SCENES_PER_ROOM, MAX_SCENE_NAME, canAddScene, addScene, removeScene, moveScene, sceneOptions,
  SECTIONS, parseRoute, routeHash, roomSummary, pickerMatches, pickerView, setCover, roomsWithErrors, errorText,
} from '../solution/public/settings-model.js';
import { sampleConfig } from '../tools/sample-config.js';
import { defaultConfig } from '../solution/src/default-config.js';
import * as server from '../solution/src/config.js';
import { useLanguage } from './helpers/lang.js';

useLanguage('it'); // these tests pin the Italian texts (tests/settings-english.test.js covers English)

// validateState returns { code, params }; vs() words them as the page shows them (Italian here).
const vs = (state) => validateState(state).map(errorText);
const { withDefaults, validateConfig } = server;

const rooms = () => [{ name: 'A', lights: [], covers: [] }, { name: 'B', lights: [], covers: [] }, { name: 'C', lights: [], covers: [] }];
const names = (r) => r.map((x) => x.name);

test('moveRoom swaps, clamps at edges, does not mutate', () => {
  const r = rooms();
  assert.deepEqual(names(moveRoom(r, 1, -1)), ['B', 'A', 'C']);
  assert.deepEqual(names(moveRoom(r, 1, 1)), ['A', 'C', 'B']);
  assert.deepEqual(names(moveRoom(r, 0, -1)), ['A', 'B', 'C']);
  assert.deepEqual(names(moveRoom(r, 2, 1)), ['A', 'B', 'C']);
  assert.deepEqual(names(r), ['A', 'B', 'C']);
});

test('addRoom appends an empty room; removeRoom drops by index', () => {
  const r = rooms();
  const a = addRoom(r);
  assert.equal(a.length, 4);
  assert.deepEqual(a[3], { name: '', lights: [], covers: [], scenes: [], temperature: null, humidity: null });
  assert.equal(r.length, 3);
  assert.deepEqual(names(removeRoom(r, 1)), ['A', 'C']);
  assert.equal(r.length, 3);
  assert.deepEqual(names(removeRoom(r, 9)), ['A', 'B', 'C']);
});

test('toggleEntity adds when absent, removes when present, no mutation', () => {
  const l = ['light.a'];
  assert.deepEqual(toggleEntity(l, 'light.b'), ['light.a', 'light.b']);
  assert.deepEqual(toggleEntity(l, 'light.a'), []);
  assert.deepEqual(l, ['light.a']);
});

test('sortChecked puts checked first then by name', () => {
  const items = [{ entity_id: 'light.c', name: 'C' }, { entity_id: 'light.a', name: 'A' }, { entity_id: 'light.b', name: 'B' }];
  assert.deepEqual(sortChecked(items, ['light.c']).map((i) => i.entity_id), ['light.c', 'light.a', 'light.b']);
});

test('buildPayload trims names, empty tabletIp -> null, keeps order', () => {
  const state = configToState(sampleConfig());
  Object.assign(state, {
    tabletIp: '  ', weather: 'weather.x', leaveScript: 'script.a', arriveScript: 'script.b', residentiGroup: 'group.r',
    presenceAutomations: ['automation.z'], rooms: [{ name: ' Sala ', lights: ['light.a'], covers: [], temperature: null, humidity: null }],
  });
  const p = buildPayload(state);
  assert.equal(p.tabletIp, null);
  assert.equal(p.rooms[0].name, 'Sala');
  assert.deepEqual(p.presenceAutomations, ['automation.z']);
  assert.equal(buildPayload({ ...state, tabletIp: ' 1.2.3.4 ' }).tabletIp, '1.2.3.4');
  state.rooms[0].lights.push('light.mut');
  assert.deepEqual(p.rooms[0].lights, ['light.a']);
});

test('slugId: lowercase, accents stripped, [a-z0-9_] only, collapsed, unique with _2, _3', () => {
  assert.equal(slugId('Pesca', []), 'pesca');
  assert.equal(slugId('Rosso tenue', []), 'rosso_tenue');
  assert.equal(slugId('  Città  Blu! ', []), 'citta_blu');
  assert.equal(slugId('Umidità—più', []), 'umidita_piu');
  assert.equal(slugId('__a--b__', []), 'a_b');
  assert.equal(slugId('', []), 'preset');
  assert.equal(slugId('!!!', []), 'preset');
  assert.equal(slugId('Pesca', ['pesca']), 'pesca_2');
  assert.equal(slugId('Pesca', new Set(['pesca', 'pesca_2'])), 'pesca_3');
  assert.equal(slugId('', ['preset']), 'preset_2');
  for (const n of ['Ä Ö Ü', 'Ñandú 7', 'x'.repeat(24)]) assert.match(slugId(n, []), /^[a-z0-9_]+$/);
});

test('presets: add (default name, unique id) up to 12 total, remove, count', () => {
  let p = configToState(sampleConfig()).presets;
  assert.equal(presetCount(p), 9);
  p = addPreset(p, 'whites');
  assert.equal(p.whites.length, 4);
  assert.deepEqual({ ...p.whites[3], orig: undefined }, { id: 'nuovo_bianco', name: 'Nuovo bianco', kelvin: 3500, orig: undefined });
  p = addPreset(p, 'colors');
  assert.equal(p.colors[6].id, 'nuovo_colore');
  assert.match(p.colors[6].rgb, /^#[0-9A-F]{6}$/);
  p = addPreset(p, 'colors');
  assert.equal(p.colors[7].id, 'nuovo_colore_2');
  p = addPreset(addPreset(p, 'whites'), 'colors');
  assert.equal(presetCount(p), 12);
  assert.equal(canAddPreset(p), false);
  assert.equal(MAX_PRESETS, 12);
  const same = addPreset(p, 'colors');
  assert.equal(presetCount(same), 12);
  const r = removePreset(p, 'colors', 0);
  assert.equal(presetCount(r), 11);
  assert.equal(r.colors[0].id, 'rosa');
  assert.equal(p.colors[0].id, 'pesca', 'no mutation');
  assert.equal(canAddPreset(r), true);
});

test('renamePreset: id kept while the name is unchanged, re-slugged on rename, restored on rename back', () => {
  let p = configToState(sampleConfig()).presets;
  p = renamePreset(p, 'colors', 5, 'Rosso tenue ');
  assert.equal(p.colors[5].id, 'rosso', 'same name (trimmed) keeps the stored id');
  p = renamePreset(p, 'colors', 5, 'Corallo');
  assert.equal(p.colors[5].id, 'corallo');
  assert.equal(p.colors[5].name, 'Corallo');
  p = renamePreset(p, 'colors', 5, 'Rosso tenue');
  assert.equal(p.colors[5].id, 'rosso');
  p = renamePreset(p, 'colors', 0, 'Rosa');
  assert.equal(p.colors[0].id, 'rosa_2', 'unique against every other preset');
  p = renamePreset(p, 'whites', 0, 'Rosa');
  assert.equal(p.whites[0].id, 'rosa_3');
  const ids = [...p.whites, ...p.colors].map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('rooms: at most 8 (R15); addRoom refuses a 9th; one cover per room', () => {
  const rooms = configToState(sampleConfig()).rooms;
  assert.equal(MAX_ROOMS, 8);
  assert.equal(canAddRoom(rooms), false);
  assert.equal(addRoom(rooms).length, 8);
  assert.equal(canAddRoom(rooms.slice(0, 7)), true);
  assert.equal(canAddCover({ covers: [] }), true);
  assert.equal(canAddCover({ covers: ['cover.a'] }), false);
});

test('setPowerSensor drops the chosen sensor from sub-meters; candidates exclude total/garage power', () => {
  const e = { totalPower: null, garagePower: 'sensor.g', subMeters: ['sensor.a', 'sensor.b'] };
  const n = setPowerSensor(e, 'totalPower', 'sensor.a');
  assert.equal(n.totalPower, 'sensor.a');
  assert.deepEqual(n.subMeters, ['sensor.b']);
  assert.deepEqual(e.subMeters, ['sensor.a', 'sensor.b']);
  assert.equal(setPowerSensor(e, 'garagePower', '').garagePower, null);
  const items = ['sensor.a', 'sensor.b', 'sensor.g'].map((id) => ({ entity_id: id, name: id }));
  assert.deepEqual(subMeterCandidates(items, n).map((i) => i.entity_id), ['sensor.b']);
});

test('sensorOptions: "— nessuno —" first, HA sensors, a configured missing id marked (non trovato)', () => {
  const items = [{ entity_id: 'sensor.t1', name: 'Sala <b>' }];
  const o = sensorOptions(items, null);
  assert.deepEqual(o[0], { value: '', text: '— nessuno —' });
  assert.deepEqual(o[1], { value: 'sensor.t1', text: 'Sala <b> — sensor.t1' });
  assert.equal(o.length, 2);
  const m = sensorOptions(items, 'sensor.gone');
  assert.deepEqual(m[2], { value: 'sensor.gone', text: 'sensor.gone (non trovato)' });
});

const filledConfig = () => {
  const c = sampleConfig();
  c.tabletIp = '192.168.1.50';
  c.rooms = c.rooms.slice(0, 6);
  c.rooms[0].temperature = 'sensor.t0';
  c.rooms[2].humidity = 'sensor.h2';
  c.outside = { temperature: 'sensor.ot', humidity: 'sensor.oh', label: 'Bergamo' };
  c.energy = { totalPower: 'sensor.tp', totalEnergy: 'sensor.te', garagePower: 'sensor.gp', garageEnergy: 'sensor.ge', subMeters: ['sensor.s1', 'sensor.s2'], limitKw: 6.5, avgWeekdays: 3 };
  c.presets.whites = [{ id: 'calda', name: 'Calda', kelvin: 2200 }];
  c.presets.colors.push({ id: 'oro', name: 'Oro', rgb: '#FFD700' });
  c.ui = { undoSeconds: 5, homeAfterSeconds: 120, showRain: true };
  c.lightHold = { 'light.switch_2_lightbulb': 10 };
  return c;
};

test('payload round-trip: default and filled config -> state -> payload deep-equals withDefaults(input)', () => {
  for (const cfg of [sampleConfig(), filledConfig()]) {
    const input = withDefaults(cfg);
    assert.deepEqual(validateConfig(input), []);
    const payload = buildPayload(configToState(input));
    assert.deepEqual(payload, input);
    assert.deepEqual(withDefaults(payload), input);
  }
});

test('payload round-trip: legacy config without v2 sections gets the defaults', () => {
  const legacy = sampleConfig();
  for (const k of ['outside', 'energy', 'presets', 'ui', 'lightHold']) delete legacy[k];
  for (const r of legacy.rooms) { delete r.temperature; delete r.humidity; }
  const d = defaultConfig();
  assert.deepEqual(buildPayload(configToState(withDefaults(legacy))), { ...sampleConfig(), outside: d.outside, energy: d.energy, presets: d.presets, ui: d.ui, lightHold: d.lightHold });
});

test('buildPayload: trims label and preset names, empty select -> null, uppercase rgb, no helper fields', () => {
  const s = configToState(filledConfig());
  s.outside.label = '  Roma ';
  s.outside.temperature = '';
  s.energy.totalPower = '';
  s.presets.colors[0].name = ' Pesca ';
  s.presets.colors[0].rgb = '#abcdef';
  s.rooms[0].temperature = '';
  const p = buildPayload(s);
  assert.equal(p.outside.label, 'Roma');
  assert.equal(p.outside.temperature, null);
  assert.equal(p.energy.totalPower, null);
  assert.equal(p.rooms[0].temperature, null);
  assert.equal(p.presets.colors[0].name, 'Pesca');
  assert.equal(p.presets.colors[0].rgb, '#ABCDEF');
  assert.deepEqual(Object.keys(p.presets.colors[0]), ['id', 'name', 'rgb']);
  assert.deepEqual(Object.keys(p.presets.whites[0]), ['id', 'name', 'kelvin']);
});

test('validateState mirrors the server in Italian', () => {
  const ok = configToState(filledConfig());
  assert.deepEqual(vs(ok), []);
  const bad = (fn) => { const s = configToState(filledConfig()); fn(s); return vs(s); };
  assert.ok(bad((s) => { s.outside.label = ' '; }).some((e) => /Fuori: scrivi il nome della città/.test(e)));
  assert.deepEqual(bad((s) => { s.outside = { temperature: '', humidity: null, label: '' }; }), []);
  assert.ok(bad((s) => { s.outside.label = 'x'.repeat(41); }).some((e) => /40/.test(e)));
  for (const v of [2, 31, 4.5, NaN]) assert.ok(bad((s) => { s.ui.undoSeconds = v; }).some((e) => /Tempo per annullare/.test(e)), `undo ${v}`);
  for (const v of [14, 301, NaN]) assert.ok(bad((s) => { s.ui.homeAfterSeconds = v; }).some((e) => /Ritorno a Casa dopo/.test(e)), `home ${v}`);
  for (const v of [0, 0.4, 30.1, 4.55, NaN]) assert.ok(bad((s) => { s.energy.limitKw = v; }).some((e) => /Limite contratto/.test(e)), `limit ${v}`);
  for (const v of [0.5, 30, 4.5, 12.3]) assert.deepEqual(bad((s) => { s.energy.limitKw = v; }), [], `limit ${v}`);
  for (const v of [0, 21, 1.5, NaN]) assert.ok(bad((s) => { s.energy.avgWeekdays = v; }).some((e) => /Giorni per la media/.test(e)), `avg ${v}`);
  for (const k of [1499, 6501, 3000.5, NaN]) assert.ok(bad((s) => { s.presets.whites[0].kelvin = k; }).some((e) => /kelvin/.test(e)), `k ${k}`);
  assert.ok(bad((s) => { s.presets.colors[0].name = ' '; }).some((e) => /nome/.test(e)));
  assert.ok(bad((s) => { s.presets.colors[0].name = 'x'.repeat(25); }).some((e) => /24/.test(e)));
  assert.ok(bad((s) => { s.rooms[1].name = ''; }).some((e) => /nome/.test(e)));
  assert.ok(bad((s) => { s.rooms[1].name = ' INGRESSO'; }).some((e) => /stessa stanza|ripetuto/.test(e)));
  assert.ok(bad((s) => { s.rooms[1].covers = ['cover.a', 'cover.b']; }).some((e) => /una tapparella/.test(e)));
  assert.ok(bad((s) => { while (s.rooms.length < 9) s.rooms.push({ name: `R${s.rooms.length}`, lights: [], covers: [], temperature: null, humidity: null }); }).some((e) => /8 stanze/.test(e)));
  assert.ok(bad((s) => { s.energy.subMeters = Array.from({ length: 21 }, (_, i) => `sensor.s${i}`); }).some((e) => /20/.test(e)));
});

test('limits match the server (config.js)', () => {
  assert.equal(MAX_ROOMS, server.MAX_ROOMS);
  assert.equal(MAX_COVERS_PER_ROOM, server.MAX_COVERS_PER_ROOM);
  assert.equal(MAX_PRESETS, server.MAX_PRESETS);
  assert.equal(MAX_SUBMETERS, server.MAX_SUBMETERS);
  assert.equal(MAX_SCENES_PER_ROOM, server.MAX_SCENES_PER_ROOM);
  assert.equal(MAX_SCENE_NAME, server.MAX_SCENE_NAME);
});

test('limitKw: client and server agree', () => {
  for (const v of [0, 0.4, 0.5, 4.5, 4.55, 12.3, 30, 30.1, NaN]) {
    const s = configToState(sampleConfig());
    s.energy.limitKw = v;
    const client = vs(s).length === 0;
    const serverOk = validateConfig(buildPayload(s)).length === 0;
    assert.equal(client, serverOk, `limit ${v}`);
  }
});

test('configErrorText: null without an error; names message and backup (or a failed copy)', () => {
  assert.equal(configErrorText(null), null);
  assert.equal(configErrorText(undefined), null);
  const t = configErrorText({ errors: [{ code: 'room.list', params: {} }], backup: '/data/config.json.invalid-20261215-090507' });
  assert.match(t, /non è valida: rooms: deve essere un elenco\./);
  assert.match(t, /Copia di sicurezza: \/data\/config\.json\.invalid-20261215-090507\./);
  assert.match(configErrorText({ errors: [], backup: null }), /Copia di sicurezza: non riuscita\./);
});

test('settings page: the config warning has its own element, separate from the save-errors box', () => {
  const pub = new URL('../solution/public/', import.meta.url);
  const html = fs.readFileSync(new URL('settings.html', pub), 'utf8');
  const js = fs.readFileSync(new URL('settings.js', pub), 'utf8').replace(/\r\n/g, '\n');
  assert.match(html, /id="config-notice"[^>]*hidden/);
  assert.match(html, /id="config-notice-text"/);
  assert.match(html, /id="errors"/);
  const showErrors = js.slice(js.indexOf('function showErrors'), js.indexOf('\n}\n', js.indexOf('function showErrors')));
  assert.doesNotMatch(showErrors, /config-notice/, 'save errors never touch the config notice');
  assert.match(js, /showConfigNotice\(settings\.configError\)/);
  assert.doesNotMatch(js, /showErrors\([^)]*configError/);
});

test('lightHold: one row per room light, 0 and lights no longer in a room are not saved', () => {
  const s = configToState(filledConfig());
  assert.deepEqual(holdLights(s).slice(0, 2), ['light.switch_2_lightbulb', 'light.switch_1_lightbulb']);
  assert.equal(new Set(holdLights(s)).size, holdLights(s).length, 'a light in two rooms is listed once');
  s.lightHold['light.switch_1_lightbulb'] = 0;
  s.lightHold['light.gone'] = 15;
  assert.deepEqual(buildPayload(s).lightHold, { 'light.switch_2_lightbulb': 10 });
  assert.equal(MAX_HOLD_SECONDS, server.MAX_HOLD_SECONDS);
  for (const v of [-1, 61, 2.5, NaN]) {
    const bad = configToState(filledConfig());
    bad.lightHold['light.switch_2_lightbulb'] = v;
    assert.ok(vs(bad).some((e) => /^Attesa "light\.switch_2_lightbulb": un numero intero da 0 a 60\.$/.test(e)), `value ${v}`);
  }
});

const scRoom = (n) => ({ name: 'Sala', lights: [], covers: [], scenes: Array.from({ length: n }, (_, i) => ({ entity: `script.s${i}`, name: `S${i}` })) });

test('scenes: add up to 6, remove and move without mutating', () => {
  const r = scRoom(1);
  const a = addScene(r);
  assert.deepEqual(a.scenes.at(-1), { entity: '', name: '' });
  assert.equal(r.scenes.length, 1);
  assert.equal(canAddScene(scRoom(5)), true);
  assert.equal(canAddScene(scRoom(6)), false);
  assert.equal(addScene(scRoom(6)).scenes.length, 6);
  assert.deepEqual(removeScene(scRoom(3), 1).scenes.map((x) => x.name), ['S0', 'S2']);
  const m = moveScene(scRoom(3), 2, -1);
  assert.deepEqual(m.scenes.map((x) => x.name), ['S0', 'S2', 'S1']);
  assert.deepEqual(moveScene(scRoom(3), 0, -1).scenes.map((x) => x.name), ['S0', 'S1', 'S2']);
});

test('scenes: picker options are scripts and scenes, a blank first, an unknown id flagged', () => {
  const scripts = [{ entity_id: 'script.b', name: 'B' }];
  const scenes = [{ entity_id: 'scene.a', name: 'A' }];
  assert.deepEqual(sceneOptions(scripts, scenes, ''), [
    { value: '', text: '— scegli —' },
    { value: 'scene.a', text: 'A — scene.a' },
    { value: 'script.b', text: 'B — script.b' },
  ]);
  assert.deepEqual(sceneOptions(scripts, scenes, 'script.gone').at(-1), { value: 'script.gone', text: 'script.gone (non trovato)' });
});

test('scenes: payload trims names and round-trips; validateState checks entity, name, repeats, count', () => {
  const c = sampleConfig();
  c.rooms[1].scenes = [{ entity: 'script.sala_soft', name: 'Soft' }];
  const st = configToState(c);
  st.rooms[1].scenes[0].name = '  Soft  ';
  assert.deepEqual(buildPayload(st).rooms[1].scenes, [{ entity: 'script.sala_soft', name: 'Soft' }]);
  assert.deepEqual(validateConfig(withDefaults(buildPayload(st))), []);
  const errs = (scenes) => { const s = configToState(sampleConfig()); s.rooms[1].scenes = scenes; return vs(s); };
  assert.deepEqual(errs([{ entity: '', name: 'X' }]), ['Stanza "Sala": scena n. 1, scegli uno script o una scena.']);
  assert.deepEqual(errs([{ entity: 'script.a', name: ' ' }]), ['Stanza "Sala": scena "script.a", un nome da 1 a 14 caratteri.']);
  assert.deepEqual(errs([{ entity: 'script.a', name: 'x'.repeat(15) }]), ['Stanza "Sala": scena "script.a", un nome da 1 a 14 caratteri.']);
  assert.deepEqual(errs([{ entity: 'script.a', name: 'A' }, { entity: 'script.a', name: 'B' }]), ['Stanza "Sala": scena "script.a" ripetuta.']);
  assert.deepEqual(errs(scRoom(7).scenes), ['Stanza "Sala": al massimo 6 scene per stanza.']);
});

test('SECTIONS in order', () => {
  assert.deepEqual(SECTIONS, ['stanze', 'luci', 'energia', 'casa', 'pannello']);
});

test('parseRoute: sections, rooms from 1, fallbacks', () => {
  assert.deepEqual(parseRoute('#luci', 3, true), { section: 'luci', room: null });
  assert.deepEqual(parseRoute('#stanze/2', 3, false), { section: 'stanze', room: 1 });
  assert.deepEqual(parseRoute('#stanze/9', 3, false), { section: 'stanze', room: null });
  assert.deepEqual(parseRoute('#nope', 3, false), { section: 'stanze', room: null });
  assert.deepEqual(parseRoute('', 3, true), { section: 'stanze', room: 0 });
  assert.deepEqual(parseRoute('', 0, true), { section: 'stanze', room: null });
  assert.deepEqual(parseRoute('', 3, false), { section: 'stanze', room: null });
  assert.deepEqual(parseRoute('#stanze/0', 3, true), { section: 'stanze', room: null });
});

test('routeHash round-trips', () => {
  assert.equal(routeHash({ section: 'stanze', room: 2 }), '#stanze/3');
  assert.equal(routeHash({ section: 'stanze', room: null }), '#stanze');
  assert.equal(routeHash({ section: 'casa', room: 4 }), '#casa');
  assert.deepEqual(parseRoute(routeHash({ section: 'stanze', room: 1 }), 2, false), { section: 'stanze', room: 1 });
});

test('roomSummary counts lights, shutter, scenes', () => {
  assert.equal(roomSummary({ lights: ['a', 'b'], covers: ['c'], scenes: [{}, {}, {}] }), '2 luci · tapparella · 3 scene');
  assert.equal(roomSummary({ lights: ['a'], covers: [], scenes: [] }), '1 luce');
  assert.equal(roomSummary({ lights: [], covers: [] }), 'nessuna luce');
  assert.equal(roomSummary({ lights: [], covers: ['c'], scenes: [{}] }), 'nessuna luce · tapparella · 1 scena');
});

test('pickerMatches hides chosen, filters name and id, sorts', () => {
  const items = [{ entity_id: 'light.b', name: 'Zeta' }, { entity_id: 'light.cam', name: 'Camera' }, { entity_id: 'light.a', name: 'Alfa' }];
  assert.deepEqual(pickerMatches(items, ['light.a'], '').map((i) => i.name), ['Camera', 'Zeta']);
  assert.deepEqual(pickerMatches(items, [], ' CAM ').map((i) => i.name), ['Camera']);
  assert.deepEqual(pickerMatches(items, [], 'light.b').map((i) => i.name), ['Zeta']);
  assert.deepEqual(pickerMatches(items, [], 'xyz'), []);
});

test('setCover sets one or none, does not mutate', () => {
  const r = { name: 'A', lights: [], covers: ['cover.x'] };
  assert.deepEqual(setCover(r, 'cover.y').covers, ['cover.y']);
  assert.deepEqual(setCover(r, null).covers, []);
  assert.deepEqual(r.covers, ['cover.x']);
});

test('roomsWithErrors marks rooms with their own errors and bad waits', () => {
  const s = configToState(filledConfig());
  assert.deepEqual([...roomsWithErrors(s)], []);
  assert.ok(s.rooms[0].lights.length > 0);
  s.rooms[1].name = '';
  s.lightHold[s.rooms[0].lights[0]] = 99;
  assert.deepEqual([...roomsWithErrors(s)].sort(), [0, 1]);
});

test('pickerView shows at most the limit and counts the rest', () => {
  const items = Array.from({ length: 60 }, (_, k) => ({ entity_id: `light.l${String(k).padStart(2, '0')}`, name: `Luce ${String(k).padStart(2, '0')}` }));
  const v = pickerView(items, ['light.l00'], '', 50);
  assert.equal(v.shown.length, 50);
  assert.equal(v.more, 9);
  assert.equal(v.shown[0].name, 'Luce 01');
  const f = pickerView(items, [], 'luce 5', 50);
  assert.equal(f.shown.length, 10);
  assert.equal(f.more, 0);
});

test('offScript: round-trips through state and payload; blank is left out', () => {
  const c = sampleConfig();
  c.rooms[1].offScript = 'script.sala_spegni';
  const s = configToState(c);
  assert.equal(s.rooms[1].offScript, 'script.sala_spegni');
  assert.equal(s.rooms[0].offScript, null);
  assert.equal(buildPayload(s).rooms[1].offScript, 'script.sala_spegni');
  s.rooms[1].offScript = '';
  assert.ok(!('offScript' in buildPayload(s).rooms[1]));
});

test('validateState returns codes; room errors carry the room index and name', () => {
  const st = configToState(sampleConfig());
  st.rooms[1].name = '';
  st.rooms[2].covers = ['cover.a', 'cover.b'];
  assert.deepEqual(validateState(st), [
    { code: 'client.roomName', params: { room: 1, name: '' } },
    { code: 'client.roomCovers', params: { room: 2, name: 'Cucina' } },
  ]);
  assert.deepEqual(vs(st), ['Stanza 2: scrivi un nome.', 'Stanza "Cucina": al massimo una tapparella per stanza.']);
});
