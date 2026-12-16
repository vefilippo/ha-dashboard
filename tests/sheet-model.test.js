import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sceneChips,
  sceneKey,
  SCENE_PENDING_MS,
  THROTTLE_MS,
  PENDING_MS,
  IDLE_MS,
  IDLE_PRESET_MS,
  ALL_ON_DEFAULT_PCT,
  ALL_KEY,
  briKey,
  togKey,
  colKey,
  endsDrag,
  pctFromX,
  newThrottle,
  throttleInput,
  throttleWake,
  throttleRelease,
  kelvinToHex,
  safeHex,
  presetsForLight,
  presetsForAll,
  sheetModel,
  reconcileSheet,
  dropOnError,
  nextSheetDeadline,
  allOnPct,
  autoClose,
  throttleForget,
  addSheetPending,
  colourBase,
  labelOnFill,
  labelInsetOnFill,
} from '../solution/public/sheet-model.js';
import { useLanguage } from './helpers/lang.js';

useLanguage('it'); // these tests pin the Italian texts (tests/panel-english.test.js covers English)

const PRESETS = {
  whites: [{ id: 'calda', name: 'Calda', kelvin: 2700 }, { id: 'naturale', name: 'Naturale', kelvin: 4000 }, { id: 'fredda', name: 'Fredda', kelvin: 6000 }],
  colors: [{ id: 'pesca', name: 'Pesca', rgb: '#F3B489' }, { id: 'rosa', name: 'Rosa', rgb: '#F6A3C0' }],
};
const light = (over = {}) => ({
  entityId: 'light.a', name: 'A', on: true, available: true, brightness: 50, dimmable: true,
  colorMode: null, color: null, kelvin: null, preset: null, ...over,
});
const sala = (lights) => ({ name: 'Sala', lights });
const rgb = light({ entityId: 'light.rgb', name: 'rgb', colorMode: 'rgb', color: '#F3B489', preset: 'pesca', brightness: 78 });
const ct = light({ entityId: 'light.ct', name: 'ct', colorMode: 'ct', color: '#FFD3AB', preset: 'calda', brightness: 71 });

// ---------- slider maths ----------

test('pctFromX maps the track to integers 0-100 and clamps outside it', () => {
  assert.equal(pctFromX(100, 100, 400), 0);
  assert.equal(pctFromX(300, 100, 400), 50);
  assert.equal(pctFromX(500, 100, 400), 100);
  assert.equal(pctFromX(50, 100, 400), 0);
  assert.equal(pctFromX(900, 100, 400), 100);
  assert.equal(pctFromX(103, 100, 400), 1);
  assert.ok(Number.isInteger(pctFromX(217.3, 100, 400)));
  assert.equal(pctFromX(10, 0, 0), 0); // degenerate track
});

// ---------- throttle ----------

test('throttle sends the first value at once, then at most one per THROTTLE_MS', () => {
  let t = newThrottle();
  let r = throttleInput(t, 10, 1000);
  assert.equal(r.send, 10);
  assert.equal(r.wakeAt, null);
  t = r.t;
  r = throttleInput(t, 20, 1100);
  assert.equal(r.send, null);
  assert.equal(r.wakeAt, 1000 + THROTTLE_MS);
  t = r.t;
  r = throttleInput(t, 30, 1200); // replaces the queued value
  assert.equal(r.send, null);
  t = r.t;
  r = throttleWake(t, 1200);
  assert.equal(r.send, null, 'too early');
  t = r.t;
  r = throttleWake(t, 1250);
  assert.equal(r.send, 30);
  t = r.t;
  r = throttleWake(t, 1600);
  assert.equal(r.send, null, 'nothing queued');
});

test('throttle never sends the same value twice in a row', () => {
  let t = throttleInput(newThrottle(), 40, 0).t;
  const r = throttleInput(t, 40, 500);
  assert.equal(r.send, null);
  assert.equal(r.wakeAt, null);
});

test('throttle release sends the final value at once and drops the queued one', () => {
  let t = throttleInput(newThrottle(), 10, 0).t;
  t = throttleInput(t, 20, 100).t;
  let r = throttleRelease(t, 25, 120);
  assert.equal(r.send, 25);
  assert.equal(r.t.queued, null);
  r = throttleRelease(r.t, 25, 130);
  assert.equal(r.send, null, 'final equal to the last sent value');
});

test('a drag at 60 Hz for 2 s sends at most 4 msgs/s plus the final value', () => {
  let t = newThrottle();
  let sent = 0;
  for (let ms = 0; ms <= 2000; ms += 16) {
    let r = throttleWake(t, ms);
    t = r.t;
    if (r.send !== null) sent += 1;
    r = throttleInput(t, Math.round(ms / 20), ms);
    t = r.t;
    if (r.send !== null) sent += 1;
  }
  const r = throttleRelease(t, 100, 2001);
  if (r.send !== null) sent += 1;
  assert.ok(sent <= 2 * 4 + 1 + 1, `sent ${sent}`);
});

// ---------- presets ----------

test('kelvinToHex matches the backend tint and safeHex validates colours', () => {
  assert.equal(kelvinToHex(2700), '#FFD3AB');
  assert.equal(kelvinToHex('x'), null);
  assert.equal(safeHex('#aabbcc'), '#aabbcc');
  assert.equal(safeHex('red'), null);
  assert.equal(safeHex('#aabbcc;background:url(x)'), null);
});

test('presetsForLight: whites only for ct, everything for rgb, nothing without colour', () => {
  assert.deepEqual(presetsForLight(ct, PRESETS).map((p) => p.id), ['calda', 'naturale', 'fredda']);
  assert.deepEqual(presetsForLight(rgb, PRESETS).map((p) => p.id), ['calda', 'naturale', 'fredda', 'pesca', 'rosa']);
  assert.deepEqual(presetsForLight(light(), PRESETS), []);
  const p = presetsForLight(rgb, PRESETS);
  assert.equal(p[0].color, '#FFD3AB');
  assert.equal(p[3].color, '#F3B489');
  assert.equal(p[0].white, true);
  assert.equal(p[3].white, false);
});

test('presetsForLight skips malformed presets and survives missing presets', () => {
  const bad = { whites: [{ id: 'x', name: 'X', kelvin: 'hot' }], colors: [{ id: 'y', name: 'Y', rgb: 'blue' }, null] };
  assert.deepEqual(presetsForLight(rgb, bad), []);
  assert.deepEqual(presetsForLight(rgb, undefined), []);
});

test('presetsForAll: whites if any ct/rgb light, colours only if some light is rgb', () => {
  assert.deepEqual(presetsForAll([ct, light()], PRESETS).map((p) => p.id), ['calda', 'naturale', 'fredda']);
  assert.deepEqual(presetsForAll([ct, rgb], PRESETS).map((p) => p.id), ['calda', 'naturale', 'fredda', 'pesca', 'rosa']);
  assert.deepEqual(presetsForAll([light(), light({ entityId: 'light.b' })], PRESETS), []);
});

// ---------- sheet model ----------

test('sheetModel: one row per light, "Tutte" only with at least two dimmable lights', () => {
  const m = sheetModel(sala([rgb, ct]), PRESETS, {});
  assert.equal(m.lights.length, 2);
  assert.ok(m.all);
  assert.equal(m.all.value, 75); // average of the lit dimmable lights (78, 71 -> 74.5 -> 75)
  assert.equal(m.all.on, true);
  const one = sheetModel(sala([rgb, light({ entityId: 'light.sw', dimmable: false, brightness: null })]), PRESETS, {});
  assert.equal(one.all, null);
});

test('sheetModel: non-dimmable lights are on/off only, off lights show 0', () => {
  const m = sheetModel(sala([light({ entityId: 'light.x', dimmable: false, brightness: null }), light({ entityId: 'light.y', on: false, brightness: null })]), PRESETS, {});
  assert.equal(m.lights[0].dimmable, false);
  assert.equal(m.lights[0].on, true);
  assert.equal(m.lights[1].value, 0);
  assert.equal(m.lights[1].on, false);
});

test('sheetModel: swatch is the validated light colour, selected preset from the view', () => {
  const m = sheetModel(sala([rgb, light({ entityId: 'light.z', colorMode: 'rgb', color: 'url(evil)', preset: null })]), PRESETS, {});
  assert.equal(m.lights[0].swatch, '#F3B489');
  assert.equal(m.lights[0].preset, 'pesca');
  assert.equal(m.lights[1].swatch, null);
  assert.equal(m.lights[0].presets.length, 5);
});

test('"Tutte" swatch: the shared colour, neutral (null) when lit colour lights differ', () => {
  assert.equal(sheetModel(sala([rgb, ct]), PRESETS, {}).all.swatch, null);
  assert.equal(sheetModel(sala([rgb, ct]), PRESETS, {}).all.preset, null);
  const ct2 = { ...ct, entityId: 'light.ct2' };
  const same = sheetModel(sala([ct, ct2]), PRESETS, {});
  assert.equal(same.all.swatch, '#FFD3AB');
  assert.equal(same.all.preset, 'calda');
  assert.equal(same.all.colorMode, 'ct');
  assert.deepEqual(same.all.presets.map((p) => p.id), ['calda', 'naturale', 'fredda']);
  const mixed = sheetModel(sala([rgb, ct]), PRESETS, {});
  assert.equal(mixed.all.colorMode, 'rgb');
  const plain = sheetModel(sala([light(), light({ entityId: 'light.b' })]), PRESETS, {});
  assert.equal(plain.all.colorMode, null);
});

test('pending brightness overrides the light value until confirmed within 2 %', () => {
  const p = { [briKey('light.rgb')]: { intent: 'light_brightness', target: 'light.rgb', value: 40, since: 0 } };
  const m = sheetModel(sala([rgb, ct]), PRESETS, p);
  assert.equal(m.lights[0].value, 40);
  assert.equal(m.lights[0].pending, true);
  let r = reconcileSheet(p, sala([rgb, ct]), 100);
  assert.ok(r.pending[briKey('light.rgb')], 'still 78 in the view');
  r = reconcileSheet(p, sala([{ ...rgb, brightness: 42 }, ct]), 100);
  assert.deepEqual(r.pending, {});
  assert.equal(r.timedOut, false);
  assert.deepEqual(r.timedOutIntents, []);
  r = reconcileSheet(p, sala([rgb, ct]), PENDING_MS);
  assert.equal(r.timedOut, true);
  assert.deepEqual(r.timedOutIntents, ['light_brightness']); // the shell skips the server's later no_response for it
});

test('pending brightness 0 means off, and is confirmed when the light is off', () => {
  const p = { [briKey('light.rgb')]: { intent: 'light_brightness', target: 'light.rgb', value: 0, since: 0 } };
  const m = sheetModel(sala([rgb, ct]), PRESETS, p);
  assert.equal(m.lights[0].on, false);
  assert.equal(m.lights[0].value, 0);
  assert.deepEqual(reconcileSheet(p, sala([{ ...rgb, on: false, brightness: null }, ct]), 10).pending, {});
});

test('pending entries time out after PENDING_MS (toast) unless held by a drag', () => {
  const p = { [briKey('light.rgb')]: { intent: 'light_brightness', target: 'light.rgb', value: 40, since: 0 } };
  let r = reconcileSheet(p, sala([rgb]), PENDING_MS);
  assert.deepEqual(r.pending, {});
  assert.equal(r.timedOut, true);
  r = reconcileSheet(p, sala([rgb]), PENDING_MS, [briKey('light.rgb')]);
  assert.ok(r.pending[briKey('light.rgb')]);
  assert.equal(r.timedOut, false);
  assert.equal(nextSheetDeadline(p), PENDING_MS);
  assert.equal(nextSheetDeadline({}), null);
});

test('a pending entry whose light disappeared is dropped silently', () => {
  const p = { [togKey('light.gone')]: { intent: 'light_toggle', target: 'light.gone', expected: true, since: 0 } };
  const r = reconcileSheet(p, sala([rgb]), 10);
  assert.deepEqual(r.pending, {});
  assert.equal(r.timedOut, false);
});

test('"Tutte" brightness pending shows on every dimmable light and needs all of them to confirm', () => {
  const sw = light({ entityId: 'light.sw', dimmable: false, brightness: null, on: false });
  const p = { [ALL_KEY]: { intent: 'room_brightness', target: 'Sala', value: 30, since: 0 } };
  const m = sheetModel(sala([rgb, ct, sw]), PRESETS, p);
  assert.equal(m.all.value, 30);
  assert.equal(m.lights[0].value, 30);
  assert.equal(m.lights[1].value, 30);
  assert.equal(m.lights[2].on, false, 'non-dimmable untouched');
  assert.ok(reconcileSheet(p, sala([{ ...rgb, brightness: 30 }, ct, sw]), 10).pending[ALL_KEY]);
  assert.deepEqual(reconcileSheet(p, sala([{ ...rgb, brightness: 30 }, { ...ct, brightness: 31 }, sw]), 10).pending, {});
});

test('a newer per-light pending wins over an older "Tutte" pending', () => {
  const p = {
    [ALL_KEY]: { intent: 'room_brightness', target: 'Sala', value: 30, since: 0 },
    [briKey('light.rgb')]: { intent: 'light_brightness', target: 'light.rgb', value: 90, since: 5 },
  };
  const m = sheetModel(sala([rgb, ct]), PRESETS, p);
  assert.equal(m.lights[0].value, 90);
  assert.equal(m.lights[1].value, 30);
});

test('toggle pending flips the light until the view agrees', () => {
  const p = { [togKey('light.rgb')]: { intent: 'light_toggle', target: 'light.rgb', expected: false, since: 0 } };
  assert.equal(sheetModel(sala([rgb]), PRESETS, p).lights[0].on, false);
  assert.equal(sheetModel(sala([rgb]), PRESETS, p).lights[0].pending, true);
  assert.deepEqual(reconcileSheet(p, sala([{ ...rgb, on: false }]), 10).pending, {});
});

test('colour pending selects the preset and confirms when the view reports it', () => {
  const p = { [colKey('light.rgb')]: { intent: 'light_color', target: 'light.rgb', preset: 'rosa', white: false, since: 0 } };
  const m = sheetModel(sala([rgb]), PRESETS, p);
  assert.equal(m.lights[0].preset, 'rosa');
  assert.equal(m.lights[0].swatch, '#F6A3C0');
  assert.equal(m.lights[0].on, true);
  assert.ok(reconcileSheet(p, sala([rgb]), 10).pending[colKey('light.rgb')]);
  assert.deepEqual(reconcileSheet(p, sala([{ ...rgb, preset: 'rosa' }]), 10).pending, {});
});

test('"Tutte" colour pending applies to the lights that accept the preset', () => {
  const white = { [colKey(ALL_KEY)]: { intent: 'light_color', target: 'Sala', preset: 'fredda', white: true, since: 0 } };
  const m = sheetModel(sala([rgb, ct]), PRESETS, white);
  assert.equal(m.lights[0].preset, 'fredda');
  assert.equal(m.lights[1].preset, 'fredda');
  assert.equal(m.all.preset, 'fredda');
  const colour = { [colKey(ALL_KEY)]: { intent: 'light_color', target: 'Sala', preset: 'rosa', white: false, since: 0 } };
  const m2 = sheetModel(sala([rgb, ct]), PRESETS, colour);
  assert.equal(m2.lights[0].preset, 'rosa');
  assert.equal(m2.lights[1].preset, 'calda', 'ct light does not take colours');
  assert.ok(reconcileSheet(colour, sala([{ ...rgb, preset: 'rosa' }, ct]), 10).pending[colKey(ALL_KEY)] === undefined);
  assert.ok(reconcileSheet(white, sala([{ ...rgb, preset: 'fredda' }, ct]), 10).pending[colKey(ALL_KEY)]);
});

// ---------- server errors ----------

test('dropOnError reverts only the target named by the error message when it can', () => {
  const p = {
    [briKey('light.a')]: { intent: 'light_brightness', target: 'light.a', value: 10, since: 0 },
    [briKey('light.a2')]: { intent: 'light_brightness', target: 'light.a2', value: 10, since: 0 },
    [togKey('light.a')]: { intent: 'light_toggle', target: 'light.a', expected: true, since: 0 },
  };
  const r = dropOnError(p, { intentType: 'light_brightness', message: 'light not dimmable: light.a' });
  assert.deepEqual(Object.keys(r).sort(), [briKey('light.a2'), togKey('light.a')].sort());
});

test('dropOnError falls back to every entry of that intent type without a target', () => {
  const p = {
    [briKey('light.a')]: { intent: 'light_brightness', target: 'light.a', value: 10, since: 0 },
    [briKey('light.b')]: { intent: 'light_brightness', target: 'light.b', value: 10, since: 0 },
    [togKey('light.a')]: { intent: 'light_toggle', target: 'light.a', expected: true, since: 0 },
  };
  assert.deepEqual(Object.keys(dropOnError(p, { intentType: 'light_brightness', message: 'no_response' })), [togKey('light.a')]);
  assert.equal(dropOnError(p, { intentType: null, message: 'x' }), p);
  assert.equal(dropOnError(p, null), p);
});

// ---------- "Tutte" on/off ----------

test('allOnPct reuses the last room brightness seen, else the default', () => {
  assert.equal(allOnPct(null), ALL_ON_DEFAULT_PCT);
  assert.equal(allOnPct(0), ALL_ON_DEFAULT_PCT);
  assert.equal(allOnPct(37), 37);
  assert.equal(allOnPct(120), 100);
});

// ---------- auto-close ----------

test('autoClose: 10 s idle, 20 s with a preset row open', () => {
  const a = autoClose(1000, false);
  assert.deepEqual(a, { deadline: 1000 + IDLE_MS, total: IDLE_MS });
  const b = autoClose(1000, true);
  assert.deepEqual(b, { deadline: 1000 + IDLE_PRESET_MS, total: IDLE_PRESET_MS });
});

// ---------- static guards ----------

test('sheet scripts avoid APIs newer than Chromium 90', async () => {
  const fs = await import('node:fs');
  for (const f of ['sheet.js', 'sheet-model.js']) {
    const src = fs.readFileSync(new URL(`../solution/public/${f}`, import.meta.url), 'utf8');
    for (const re of [/Object\.hasOwn\b/, /\.at\(/, /structuredClone/, /\.findLast/, /\.toSorted/, /\?\?=|\|\|=|&&=/, /\binert\b/, /:has\(/]) {
      assert.doesNotMatch(src, re, `${f} uses ${re}`);
    }
  }
});

test('panel.css uses tokens: no raw hex or rgba outside the :root block', async () => {
  const fs = await import('node:fs');
  const css = fs.readFileSync(new URL('../solution/public/panel.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rest = css.replace(/:root\s*\{[^}]*\}/, '');
  assert.doesNotMatch(rest, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(rest, /rgba?\(/);
});

// ---------- fix round 1 ----------

test('throttleForget: a new drag ending on the value sent last time sends it again', () => {
  let t = throttleInput(newThrottle(), 40, 0).t;
  t = throttleRelease(t, 40, 10).t;
  t = throttleForget(t);
  assert.equal(t.lastAt, 0, 'the 250 ms window is kept');
  const r = throttleInput(t, 40, 1000);
  assert.equal(r.send, 40);
});

test('0 -> bulb on -> 0: the second drag to 0 is sent', () => {
  let t = throttleInput(newThrottle(), 0, 0).t; // drag to 0: light off
  t = throttleRelease(t, 0, 5).t;
  // light_toggle turns it back on; the pending entry is confirmed, the throttle forgets
  t = throttleForget(t);
  let r = throttleInput(t, 0, 2000); // new drag straight to 0
  assert.equal(r.send, 0);
  r = throttleRelease(r.t, 0, 2010);
  assert.equal(r.send, null, 'no duplicate on release');
});

test('nextSheetDeadline skips keys held by a drag', () => {
  const p = {
    [briKey('light.a')]: { intent: 'light_brightness', target: 'light.a', value: 4, since: 0 },
    [togKey('light.b')]: { intent: 'light_toggle', target: 'light.b', expected: true, since: 500 },
  };
  assert.equal(nextSheetDeadline(p, [briKey('light.a')]), 500 + PENDING_MS);
  assert.equal(nextSheetDeadline(p, [briKey('light.a'), togKey('light.b')]), null);
});

test('colour pending confirms on the exact preset or on any colour/kelvin change from the send', () => {
  const base = colourBase([rgb]);
  assert.deepEqual(base, { 'light.rgb': { color: '#F3B489', kelvin: null } });
  const p = { [colKey('light.rgb')]: { intent: 'light_color', target: 'light.rgb', preset: 'rosa', white: false, base, since: 0 } };
  assert.ok(reconcileSheet(p, sala([rgb]), 10).pending[colKey('light.rgb')], 'unchanged: keep');
  // the lamp lands near, not on, the preset colour: preset null in the view but the colour moved
  assert.deepEqual(reconcileSheet(p, sala([{ ...rgb, color: '#F5A5BE', preset: null }]), 10).pending, {});
  const ctp = { [colKey('light.ct')]: { intent: 'light_color', target: 'light.ct', preset: 'fredda', white: true, base: colourBase([ct]), since: 0 } };
  assert.deepEqual(reconcileSheet(ctp, sala([{ ...ct, kelvin: 5800, preset: null }]), 10).pending, {});
  // an off light turned on by the preset counts as a change
  const off = { ...rgb, on: false, color: null, preset: null };
  const op = { [colKey('light.rgb')]: { intent: 'light_color', target: 'light.rgb', preset: 'rosa', white: false, base: colourBase([off]), since: 0 } };
  assert.deepEqual(reconcileSheet(op, sala([{ ...rgb, color: '#F5A5BE', preset: null }]), 10).pending, {});
});

test('"Tutte" colour pending confirms when every accepting light reached or moved', () => {
  const base = colourBase([rgb, ct]);
  const p = { [colKey(ALL_KEY)]: { intent: 'light_color', target: 'Sala', preset: 'fredda', white: true, base, since: 0 } };
  assert.ok(reconcileSheet(p, sala([{ ...rgb, preset: 'fredda' }, ct]), 10).pending[colKey(ALL_KEY)]);
  assert.deepEqual(reconcileSheet(p, sala([{ ...rgb, preset: 'fredda' }, { ...ct, kelvin: 5900, color: '#EEEEFF' }]), 10).pending, {});
});

test('addSheetPending: a "Tutte" brightness drops the per-light ones and the reverse', () => {
  let p = addSheetPending({}, briKey('light.a'), { intent: 'light_brightness', target: 'light.a', value: 5, since: 0 });
  p = addSheetPending(p, togKey('light.a'), { intent: 'light_toggle', target: 'light.a', expected: true, since: 0 });
  p = addSheetPending(p, briKey('light.b'), { intent: 'light_brightness', target: 'light.b', value: 6, since: 0 });
  const all = addSheetPending(p, ALL_KEY, { intent: 'room_brightness', target: 'Sala', value: 30, since: 1 });
  assert.deepEqual(Object.keys(all).sort(), [ALL_KEY, togKey('light.a')].sort());
  const back = addSheetPending(all, briKey('light.b'), { intent: 'light_brightness', target: 'light.b', value: 9, since: 2 });
  assert.deepEqual(Object.keys(back).sort(), [briKey('light.b'), togKey('light.a')].sort());
  assert.ok(p[briKey('light.a')], 'input untouched');
});

test('labelOnFill: the value label sits over the fill only when the fill reaches it', () => {
  // track 290 px, label 44 px wide, 18 px from the right edge: the label starts at 228 px
  assert.equal(labelOnFill(80, 290, 44), true); // fill 232 px
  assert.equal(labelOnFill(75, 290, 44), false); // fill 217.5 px
  assert.equal(labelOnFill(80, 600, 44), false); // fill 480 px, label starts at 538 px
  assert.equal(labelOnFill(0, 0, 44), false);
});

test('labelInsetOnFill keeps a label over the fill wholly inside it, 12 px from the fill end', () => {
  assert.equal(labelInsetOnFill(80, 290), 70); // fill ends 58 px from the right edge
  assert.equal(labelInsetOnFill(100, 290), 12);
  assert.equal(labelInsetOnFill(99.9, 290), 12);
});

test('a "Tutte" drag is held under the key its pending entry uses', () => {
  assert.equal(briKey(ALL_KEY), ALL_KEY);
  const p = addSheetPending({}, briKey(ALL_KEY), { intent: 'room_brightness', target: 'Sala', value: 40, since: 0 });
  assert.deepEqual(Object.keys(p), [ALL_KEY]);
  const r = reconcileSheet(p, sala([rgb, ct]), PENDING_MS + 1, [briKey(ALL_KEY)]);
  assert.ok(r.pending[ALL_KEY], 'held: never expires mid-drag');
  assert.equal(r.timedOut, false);
  assert.equal(nextSheetDeadline(p, [briKey(ALL_KEY)]), null);
});

test('endsDrag: same pointer on the track or a child of it; other pointers or outside targets are ignored', () => {
  const child = {};
  const outside = {};
  const el = { contains: (n) => n === el || n === child };
  const drag = { pointerId: 7, el };
  assert.equal(endsDrag(drag, { pointerId: 7, target: el }), true);
  assert.equal(endsDrag(drag, { pointerId: 7, target: child }), true);
  assert.equal(endsDrag(drag, { pointerId: 7, target: outside }), false);
  assert.equal(endsDrag(drag, { pointerId: 8, target: el }), false);
  assert.equal(endsDrag(null, { pointerId: 7, target: el }), false);
});

const scRoom = (over = {}) => ({
  name: 'Sala', lights: [], scene: null,
  scenes: [{ entity: 'script.sala_soft', name: 'Soft', default: true }, { entity: 'script.sala_cena', name: 'Cena', default: false }],
  ...over,
});

test('sceneChips: default, lit and pending flags; none without scenes', () => {
  assert.deepEqual(sceneChips(scRoom({ scene: 'script.sala_soft' }), {}), [
    { entity: 'script.sala_soft', name: 'Soft', default: true, lit: true, pending: false },
    { entity: 'script.sala_cena', name: 'Cena', default: false, lit: false, pending: false },
  ]);
  const pend = { [sceneKey('Sala')]: { intent: 'run_scene', target: 'script.sala_cena', since: 0 } };
  const chips = sceneChips(scRoom({ scene: 'script.sala_soft' }), pend);
  assert.deepEqual(chips.map((c) => [c.lit, c.pending]), [[false, false], [false, true]], 'while a run is pending nothing is lit');
  assert.deepEqual(sceneChips(scRoom({ scenes: [] }), {}), []);
  assert.deepEqual(sceneChips({ name: 'X', lights: [] }, {}), []);
});

test('run_scene pending: confirmed when the room shows that scene, waits SCENE_PENDING_MS, then times out', () => {
  const key = sceneKey('Sala');
  const pending = { [key]: { intent: 'run_scene', target: 'script.sala_cena', since: 0 } };
  assert.equal(SCENE_PENDING_MS, 10000);
  assert.deepEqual(reconcileSheet(pending, scRoom({ scene: 'script.sala_soft' }), PENDING_MS + 1).pending, pending, 'kept past the light timeout');
  assert.deepEqual(reconcileSheet(pending, scRoom({ scene: 'script.sala_cena' }), 500).pending, {});
  const out = reconcileSheet(pending, scRoom(), SCENE_PENDING_MS);
  assert.deepEqual([out.pending, out.timedOut, out.timedOutIntents], [{}, true, ['run_scene']]);
  assert.equal(nextSheetDeadline(pending), SCENE_PENDING_MS);
});
