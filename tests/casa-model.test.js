import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  PENDING_MS,
  SCENE_PENDING_MS,
  roomTapEntry,
  MOVE_MS,
  roomKey,
  coverKey,
  GUESTS_KEY,
  addPending,
  reconcile,
  dropForIntent,
  nextDeadline,
  cardModel,
  coverChip,
  guestsModel,
  guestsIntent,
  presenceModel,
  sceneArt,
  residentsModel,
  bulkOffLabel,
  findCover,
  presenceIntent,
  casaEmptyModel,
} from '../solution/public/casa-model.js';
import { useLanguage } from './helpers/lang.js';

useLanguage('it'); // these tests pin the Italian texts (tests/panel-english.test.js covers English)

const cover = (state, position = null, entityId = 'cover.sala') => ({ entityId, state, position });
const room = (over = {}) => ({
  name: 'Sala',
  on: false,
  available: true,
  onCount: 0,
  lightCount: 1,
  brightness: null,
  dimmable: false,
  adjustable: false,
  color: null,
  lights: [],
  covers: [],
  climate: null,
  ...over,
});
const view = (over = {}) => ({
  rooms: [room()],
  roomsOnCount: 0,
  coversOpenCount: 0,
  presence: 'leave',
  homeCount: 1,
  residentName: 'Marco',
  automationsOn: true,
  energy: null,
  ...over,
});

// ---------- pending reducer ----------

test('addPending returns a new map and keeps the input untouched', () => {
  const p0 = {};
  const p1 = addPending(p0, roomKey('Sala'), { intent: 'toggle_room', room: 'Sala', expected: true, since: 0 });
  assert.deepEqual(p0, {});
  assert.equal(p1['room:Sala'].expected, true);
});

test('room pending is confirmed only when that room reaches the expected state', () => {
  let p = addPending({}, roomKey('Sala'), { intent: 'toggle_room', room: 'Sala', expected: true, since: 0 });
  // A view arrives (energy tick) but Sala is still off: stays pending.
  let r = reconcile(p, view(), 500);
  assert.ok(r.pending['room:Sala']);
  assert.equal(r.timedOut, false);
  // Another room turning on does not confirm Sala.
  r = reconcile(p, view({ rooms: [room(), room({ name: 'Cucina', on: true })] }), 600);
  assert.ok(r.pending['room:Sala']);
  // Sala on: confirmed, dropped, no toast.
  r = reconcile(p, view({ rooms: [room({ on: true, onCount: 1 })] }), 700);
  assert.equal(r.pending['room:Sala'], undefined);
  assert.equal(r.timedOut, false);
  p = r.pending;
  assert.deepEqual(p, {});
});

test('room pending times out after PENDING_MS without confirmation', () => {
  const p = addPending({}, roomKey('Sala'), { intent: 'toggle_room', room: 'Sala', expected: true, since: 1000 });
  assert.ok(reconcile(p, view(), 1000 + PENDING_MS - 1).pending['room:Sala']);
  const r = reconcile(p, view(), 1000 + PENDING_MS);
  assert.equal(r.pending['room:Sala'], undefined);
  assert.equal(r.timedOut, true);
});

test('room pending for a room no longer in the view is dropped silently', () => {
  const p = addPending({}, roomKey('Garage'), { intent: 'toggle_room', room: 'Garage', expected: true, since: 0 });
  const r = reconcile(p, view(), 10);
  assert.deepEqual(r.pending, {});
  assert.equal(r.timedOut, false);
});

test('reconcile without a view keeps entries until their deadline', () => {
  const p = addPending({}, roomKey('Sala'), { intent: 'toggle_room', room: 'Sala', expected: true, since: 0 });
  assert.ok(reconcile(p, null, 100).pending['room:Sala']);
  assert.equal(reconcile(p, null, PENDING_MS).timedOut, true);
});

test('guests pending confirms on automationsOn and times out', () => {
  const p = addPending({}, GUESTS_KEY, { intent: 'presence_automations', expected: false, since: 0 });
  assert.ok(reconcile(p, view({ automationsOn: true }), 100).pending.guests);
  assert.deepEqual(reconcile(p, view({ automationsOn: false }), 100).pending, {});
  assert.equal(reconcile(p, view({ automationsOn: true }), PENDING_MS).timedOut, true);
});

test('reconcile names the intent types that timed out (once each)', () => {
  let p = addPending({}, GUESTS_KEY, { intent: 'presence_automations', expected: false, since: 0 });
  p = addPending(p, roomKey('Sala'), { intent: 'toggle_room', room: 'Sala', expected: true, since: 0 });
  p = addPending(p, roomKey('Cucina'), { intent: 'toggle_room', room: 'Cucina', expected: true, since: 0 });
  const r = reconcile(p, null, PENDING_MS);
  assert.equal(r.timedOut, true);
  assert.deepEqual([...r.timedOutIntents].sort(), ['presence_automations', 'toggle_room']);
  const none = reconcile(p, null, 10);
  assert.equal(none.timedOut, false);
  assert.deepEqual(none.timedOutIntents, []);
});

test('presenceIntent sends the kind of the label on screen', () => {
  assert.deepEqual(presenceIntent({ label: 'Esco di casa', kind: 'leave' }), { type: 'presence_button', kind: 'leave' });
  assert.deepEqual(presenceIntent({ label: 'Sono a casa', kind: 'arrive' }), { type: 'presence_button', kind: 'arrive' });
  assert.deepEqual(presenceIntent(null), { type: 'presence_button' });
  assert.deepEqual(presenceIntent({ kind: 'x' }), { type: 'presence_button' });
});

test('cover move shows until the cover state or position changes, max MOVE_MS, never toasts', () => {
  const v = (c) => view({ rooms: [room({ covers: [c] })] });
  const p = addPending({}, coverKey('cover.sala'), {
    intent: 'cover', entityId: 'cover.sala', action: 'open', baseState: 'closed', basePos: 0, since: 0,
  });
  // A cover that reports only open/closed: same state for a long time, beyond the 3 s pending window.
  let r = reconcile(p, v(cover('closed', 0)), PENDING_MS + 5000);
  assert.ok(r.pending['cover:cover.sala']);
  assert.equal(r.timedOut, false);
  // Position change confirms.
  assert.deepEqual(reconcile(p, v(cover('closed', 10)), 100).pending, {});
  // State change confirms (opening, or the final open).
  assert.deepEqual(reconcile(p, v(cover('opening', 0)), 100).pending, {});
  assert.deepEqual(reconcile(p, v(cover('open', 100)), 100).pending, {});
  // After MOVE_MS the real state shows again, silently.
  r = reconcile(p, v(cover('closed', 0)), MOVE_MS);
  assert.deepEqual(r.pending, {});
  assert.equal(r.timedOut, false);
});

test('cover stop is confirmed when the cover is no longer moving, else times out with a toast', () => {
  const v = (c) => view({ rooms: [room({ covers: [c] })] });
  const p = addPending({}, coverKey('cover.sala'), { intent: 'cover', entityId: 'cover.sala', action: 'stop', since: 0 });
  assert.ok(reconcile(p, v(cover('opening', 40)), 100).pending['cover:cover.sala']);
  assert.deepEqual(reconcile(p, v(cover('partial', 40)), 100).pending, {});
  const r = reconcile(p, v(cover('opening', 60)), PENDING_MS);
  assert.deepEqual(r.pending, {});
  assert.equal(r.timedOut, true);
});

test('dropForIntent reverts only entries of the failed intent type', () => {
  let p = addPending({}, roomKey('Sala'), { intent: 'toggle_room', room: 'Sala', expected: true, since: 0 });
  p = addPending(p, GUESTS_KEY, { intent: 'presence_automations', expected: false, since: 0 });
  p = addPending(p, coverKey('cover.sala'), { intent: 'cover', entityId: 'cover.sala', action: 'open', baseState: 'closed', basePos: 0, since: 0 });
  const q = dropForIntent(p, 'toggle_room');
  assert.deepEqual(Object.keys(q).sort(), ['cover:cover.sala', 'guests']);
  assert.equal(dropForIntent(p, null), p);
  assert.equal(Object.keys(dropForIntent(p, 'cover')).length, 2);
});

test('dropForIntent reverts only the room or cover named by the error message', () => {
  let p = addPending({}, roomKey('Sala'), { intent: 'toggle_room', room: 'Sala', expected: true, since: 0 });
  p = addPending(p, roomKey('Cucina'), { intent: 'toggle_room', room: 'Cucina', expected: true, since: 0 });
  p = addPending(p, coverKey('cover.a'), { intent: 'cover', entityId: 'cover.a', action: 'open', baseState: 'closed', basePos: 0, since: 0 });
  p = addPending(p, coverKey('cover.b'), { intent: 'cover', entityId: 'cover.b', action: 'open', baseState: 'closed', basePos: 0, since: 0 });
  assert.deepEqual(Object.keys(dropForIntent(p, 'toggle_room', 'unknown room: Sala')).sort(), ['cover:cover.a', 'cover:cover.b', 'room:Cucina']);
  assert.deepEqual(Object.keys(dropForIntent(p, 'cover', 'cover not configured: cover.b')).sort(), ['cover:cover.a', 'room:Cucina', 'room:Sala']);
  assert.deepEqual(Object.keys(dropForIntent(p, 'toggle_room', 'no_response')).sort(), ['cover:cover.a', 'cover:cover.b']);
});

test('nextDeadline is the earliest expiry among entries', () => {
  assert.equal(nextDeadline({}), null);
  let p = addPending({}, roomKey('Sala'), { intent: 'toggle_room', room: 'Sala', expected: true, since: 100 });
  p = addPending(p, coverKey('c'), { intent: 'cover', entityId: 'c', action: 'open', baseState: 'closed', basePos: 0, since: 0 });
  assert.equal(nextDeadline(p), 100 + PENDING_MS);
  p = addPending({}, coverKey('c'), { intent: 'cover', entityId: 'c', action: 'open', baseState: 'closed', basePos: 0, since: 0 });
  assert.equal(nextDeadline(p), MOVE_MS);
});

// ---------- cover chip ----------

test('coverChip maps HA states to word, icon and tap action', () => {
  assert.deepEqual(coverChip(cover('open', 100)), { entityId: 'cover.sala', icon: 'open', dir: null, word: 'aperta', action: 'close', tone: 'open', pending: false });
  assert.equal(coverChip(cover('partial', 50)).word, 'a metà');
  assert.equal(coverChip(cover('partial', 50)).icon, 'half');
  assert.equal(coverChip(cover('partial', 50)).action, 'close');
  assert.equal(coverChip(cover('closed', 0)).action, 'open');
  assert.equal(coverChip(cover('closed', 0)).tone, 'closed');
  const op = coverChip(cover('opening', 30));
  assert.deepEqual([op.icon, op.dir, op.word, op.action, op.tone], ['moving', 'up', 'si apre…', 'stop', 'moving']);
  const cl = coverChip(cover('closing', 30));
  assert.deepEqual([cl.dir, cl.word, cl.action], ['down', 'si chiude…', 'stop']);
  const un = coverChip(cover('unavailable'));
  assert.equal(un.word, '—');
  assert.equal(un.action, null);
});

test('coverChip shows a panel-sent move until confirmed, and a stop as pending', () => {
  const move = { intent: 'cover', entityId: 'cover.sala', action: 'close', baseState: 'open', basePos: 100, since: 0 };
  const c = coverChip(cover('open', 100), move);
  assert.deepEqual([c.icon, c.dir, c.word, c.action], ['moving', 'down', 'si chiude…', 'stop']);
  const up = coverChip(cover('closed', 0), { ...move, action: 'open' });
  assert.equal(up.word, 'si apre…');
  // HA reporting its own movement wins over the local guess.
  assert.equal(coverChip(cover('opening', 10), move).word, 'si apre…');
  const s = coverChip(cover('closing', 50), { intent: 'cover', entityId: 'cover.sala', action: 'stop', since: 0 });
  assert.equal(s.pending, true);
  assert.equal(s.action, null);
});

// ---------- card ----------

test('cardModel: off room, lit dimmable room with bar, climate badge, regola, cover', () => {
  const off = cardModel(room());
  assert.deepEqual(
    [off.on, off.state, off.color, off.bar, off.badge, off.regola, off.cover, off.pending],
    [false, 'Spenta', null, null, null, false, null, false],
  );
  const lit = cardModel(room({
    on: true, onCount: 2, lightCount: 2, brightness: 60, dimmable: true, adjustable: true, color: '#F6A3C0',
    climate: { temp: 23.25, humidity: 28 }, covers: [cover('open', 100)],
  }));
  assert.equal(lit.state, 'Accesa · 60%');
  assert.equal(lit.color, '#F6A3C0');
  assert.equal(lit.bar, 60);
  assert.deepEqual(lit.badge, { temp: '23,3°', hum: '28%' });
  assert.equal(lit.regola, true);
  assert.equal(lit.cover.word, 'aperta');
});

test('cardModel: partial rooms, missing climate values, no bar without brightness', () => {
  const m = cardModel(room({ on: true, onCount: 1, lightCount: 2, dimmable: false, climate: { temp: null, humidity: null } }));
  assert.equal(m.state, '1 di 2 accese');
  assert.equal(m.bar, null);
  assert.deepEqual(m.badge, { temp: '—', hum: null });
  // Dimmable but the lit lights report no brightness: no bar.
  assert.equal(cardModel(room({ on: true, onCount: 1, dimmable: true, brightness: null })).bar, null);
  // Unavailable room renders as off without throwing.
  assert.equal(cardModel(room({ available: false, lights: [] })).state, 'Spenta');
});

test('cardModel: pending toggle shows the expected state with no brightness bar', () => {
  const pend = { [roomKey('Sala')]: { intent: 'toggle_room', room: 'Sala', expected: true, since: 0 } };
  const m = cardModel(room({ dimmable: true }), pend);
  assert.deepEqual([m.on, m.state, m.pending, m.bar], [true, 'Accesa', true, null]);
  const off = cardModel(room({ on: true, onCount: 1, brightness: 50, dimmable: true }), {
    [roomKey('Sala')]: { intent: 'toggle_room', room: 'Sala', expected: false, since: 0 },
  });
  assert.deepEqual([off.on, off.state, off.bar, off.color], [false, 'Spenta', null, null]);
});

test('cardModel picks up the pending cover entry for its first cover', () => {
  const pend = { [coverKey('cover.sala')]: { intent: 'cover', entityId: 'cover.sala', action: 'open', baseState: 'closed', basePos: 0, since: 0 } };
  assert.equal(cardModel(room({ covers: [cover('closed', 0)] }), pend).cover.word, 'si apre…');
});

test('findCover finds a cover in any room', () => {
  const v = view({ rooms: [room(), room({ name: 'Camera', covers: [cover('closed', 0, 'cover.camera')] })] });
  assert.equal(findCover(v, 'cover.camera').state, 'closed');
  assert.equal(findCover(v, 'cover.nope'), null);
  assert.equal(findCover(null, 'cover.camera'), null);
});

// ---------- guests, presence, bulk ----------

test('guests control: on = automations off, toggling asks for the opposite of the new value', () => {
  const g = guestsModel(view({ automationsOn: true }), {});
  assert.deepEqual(g, { on: false, pending: false, hidden: false });
  assert.deepEqual(guestsIntent(g), { type: 'presence_automations', on: false });
  const on = guestsModel(view({ automationsOn: false }), {});
  assert.deepEqual(guestsIntent(on), { type: 'presence_automations', on: true });
  const pend = guestsModel(view({ automationsOn: true }), { guests: { intent: 'presence_automations', expected: false, since: 0 } });
  assert.deepEqual(pend, { on: true, pending: true, hidden: false });
  assert.deepEqual(guestsModel(null, {}), { on: false, pending: false, hidden: false });
});

test('guests control is hidden when the view has no presence automations configured', () => {
  assert.equal(guestsModel(view({ automationsConfigured: false }), {}).hidden, true);
  assert.equal(guestsModel(view({ automationsConfigured: true }), {}).hidden, false);
  assert.equal(guestsModel(view(), {}).hidden, false, 'older views without the flag show it');
});

test('sceneArt: playing dead offline, the lit house with guests (optimistic), else the casetta', () => {
  const g = (over = {}) => ({ on: false, pending: false, hidden: false, ...over });
  assert.equal(sceneArt({ art: 'dead' }, g({ on: true })), 'dead');
  assert.equal(sceneArt({ art: 'casa' }, g({ on: true })), 'ospiti');
  assert.equal(sceneArt({ art: 'casa' }, g({ on: true, pending: true })), 'ospiti');
  assert.equal(sceneArt({ art: 'casa' }, g({ on: true, hidden: true })), 'casa', 'no automations: never the guests scene');
  assert.equal(sceneArt({ art: 'casa' }, g()), 'casa');
});

test('residentsModel: only with two or more residents, never offline', () => {
  const two = [{ name: 'Marco', home: true }, { name: 'Anna', home: false }];
  assert.deepEqual(residentsModel(view({ residents: two }), false), [
    { name: 'Marco', home: true, text: 'a casa', label: 'Marco, a casa' },
    { name: 'Anna', home: false, text: 'fuori', label: 'Anna, fuori' },
  ]);
  assert.equal(residentsModel(view({ residents: two }), true), null);
  assert.equal(residentsModel(view({ residents: [two[0]] }), false), null);
  assert.equal(residentsModel(view({ residents: [] }), false), null);
  assert.equal(residentsModel(view(), false), null, 'older views without residents');
  assert.equal(residentsModel(null, false), null);
});

test('presenceModel: live copy and button kinds; offline = playing dead with last data time', () => {
  const leave = presenceModel(view(), false, null);
  assert.deepEqual([leave.line, leave.art, leave.button.kind, leave.button.label], ['Sei a casa, Marco.', 'casa', 'leave', 'Esco di casa']);
  assert.equal(presenceModel(view({ presence: 'arrive' }), false).button.label, 'Sono a casa');
  assert.equal(presenceModel(view({ presence: 'others', homeCount: 3 }), false).button, null);
  assert.equal(presenceModel(view({ presence: 'unknown' }), false).button, null);
  const guests = presenceModel(view({ automationsOn: false }), false);
  assert.equal(guests.line, 'Ci sono ospiti.');
  assert.equal(guests.button.label, 'Esco di casa');
  const at = new Date(2026, 11, 15, 8, 42).getTime();
  const dead = presenceModel(view(), true, at);
  assert.deepEqual(dead, { line: 'Faccio il morto.', sub: 'Ultimo dato: 08:42', button: null, art: 'dead' });
  assert.equal(presenceModel(null, true, null).sub, 'Ultimo dato: —');
  assert.deepEqual(presenceModel(null, false, null), { line: '', sub: '', button: null, art: 'casa' });
});

test('bulkOffLabel counts rooms, plain label when nothing is on', () => {
  assert.equal(bulkOffLabel(view({ roomsOnCount: 4 })), 'Spegni tutte · 4');
  assert.equal(bulkOffLabel(view({ roomsOnCount: 0 })), 'Spegni tutte');
  assert.equal(bulkOffLabel(null), 'Spegni tutte');
});

test('casa scripts avoid APIs newer than Chromium 90', () => {
  for (const f of ['casa.js', 'casa-model.js']) {
    const src = fs.readFileSync(new URL(`../solution/public/${f}`, import.meta.url), 'utf8');
    for (const re of [/Object\.hasOwn\b/, /\.at\(/, /structuredClone/, /\.findLast/, /\.toSorted/, /\?\?=|\|\|=|&&=/, /\binert\b/]) {
      assert.doesNotMatch(src, re, `${f} uses ${re}`);
    }
  }
});

test('a stop ending a panel-only move stays pending on the moving word until HA reports a change', () => {
  const v = (c) => view({ rooms: [room({ covers: [c] })] });
  const stop = { intent: 'cover', entityId: 'cover.sala', action: 'stop', dir: 'open', baseState: 'closed', basePos: 0, since: 0 };
  const p = addPending({}, coverKey('cover.sala'), stop);
  // HA still shows the old state: not confirmed yet, chip keeps "si apre…" at half opacity.
  assert.ok(reconcile(p, v(cover('closed', 0)), 100).pending['cover:cover.sala']);
  const chip = coverChip(cover('closed', 0), stop);
  assert.deepEqual([chip.word, chip.pending, chip.action], ['si apre…', true, null]);
  // The stopped position arrives: confirmed.
  assert.deepEqual(reconcile(p, v(cover('partial', 37)), 200).pending, {});
  // Nothing ever changes (it had already arrived): real state again, silently.
  const r = reconcile(p, v(cover('closed', 0)), PENDING_MS);
  assert.deepEqual(r.pending, {});
  assert.equal(r.timedOut, false);
});

test('cardModel: a lit scene shows its tag and the short count', () => {
  const scenes = [{ entity: 'script.sala_soft', name: 'Soft', default: true }, { entity: 'scene.sala_film', name: 'Film', default: false }];
  const lit = cardModel(room({ on: true, onCount: 3, lightCount: 4, brightness: 75, dimmable: true, scenes, scene: 'scene.sala_film' }));
  assert.equal(lit.tag, 'Film');
  assert.equal(lit.state, '3 di 4');
  const all = cardModel(room({ on: true, onCount: 4, lightCount: 4, brightness: 75, dimmable: true, scenes, scene: 'script.sala_soft' }));
  assert.deepEqual([all.tag, all.state], ['Soft', '4 di 4']);
});

test('cardModel: no tag when off, pending, unknown scene or no scenes', () => {
  const scenes = [{ entity: 'script.sala_soft', name: 'Soft', default: true }];
  assert.equal(cardModel(room({ scenes, scene: 'script.sala_soft' })).tag, null);
  const pend = { 'room:Sala': { intent: 'toggle_room', room: 'Sala', expected: false, since: 0 } };
  assert.equal(cardModel(room({ on: true, onCount: 1, lightCount: 1, scenes, scene: 'script.sala_soft' }), pend).tag, null);
  const odd = cardModel(room({ on: true, onCount: 1, lightCount: 2, scenes, scene: 'script.other' }));
  assert.deepEqual([odd.tag, odd.state], [null, '1 di 2 accese']);
  assert.equal(cardModel(room({ on: true, onCount: 1, lightCount: 2 })).tag, null);
});

test('cardModel: a room with scenes always has the sheet button (the chips live there)', () => {
  const scenes = [{ entity: 'script.sala_soft', name: 'Soft', default: true }];
  assert.equal(cardModel(room({ adjustable: false, scenes })).regola, true);
  assert.equal(cardModel(room({ adjustable: false, scenes: [] })).regola, false);
});

test('room tap entry: turning on a room with scenes waits SCENE_PENDING_MS (the script may wait for bulbs)', () => {
  const scenes = [{ entity: 'script.sala_soft', name: 'Soft', default: true }];
  const e = roomTapEntry(room({ scenes }), false, 0);
  assert.deepEqual(e, { intent: 'toggle_room', room: 'Sala', expected: true, since: 0, scene: true });
  assert.equal(roomTapEntry(room({ scenes, on: true, onCount: 1 }), true, 0).scene, false, 'turning off is a plain light call');
  assert.equal(roomTapEntry(room(), false, 0).scene, false, 'no scenes');
  const offView = { rooms: [room({ scenes })] };
  const p = { 'room:Sala': e };
  assert.deepEqual(reconcile(p, offView, 5000).pending, p, 'still waiting at 5 s');
  assert.deepEqual(reconcile(p, offView, SCENE_PENDING_MS).timedOut, true);
  assert.equal(nextDeadline(p), SCENE_PENDING_MS);
  const plain = { 'room:Sala': roomTapEntry(room(), false, 0) };
  assert.equal(reconcile(plain, { rooms: [room()] }, PENDING_MS).timedOut, true, 'plain rooms keep 3 s');
});

test('room tap entry: turning off a room with an off script waits SCENE_PENDING_MS too', () => {
  assert.equal(roomTapEntry(room({ on: true, onCount: 1, offScript: 'script.sala_spegni' }), true, 0).scene, true);
  assert.equal(roomTapEntry(room({ offScript: 'script.sala_spegni' }), false, 0).scene, false, 'turning on without scenes is a plain light call');
});

test('empty install: Casa says there are no rooms and where to add them', () => {
  assert.equal(casaEmptyModel({ rooms: [{ name: 'A' }] }, 'http://192.168.1.10:8125'), null);
  const e = casaEmptyModel({ rooms: [] }, 'http://192.168.1.10:8125');
  assert.deepEqual(e, { title: 'Nessuna stanza, per ora.', line: 'Aggiungile nelle impostazioni, da un PC o da un telefono: http://192.168.1.10:8125/settings', art: 'waiting' });
});

test('presence unset (no Residenti group): neutral line, no button; a missing script hides its button', () => {
  const m = presenceModel({ presence: 'unset', roomsOnCount: 0, coversOpenCount: 0 }, false, null);
  assert.equal(m.line, 'Ciao.');
  assert.equal(m.button, null);
  const noLeave = presenceModel({ presence: 'leave', residentName: 'Marco', roomsOnCount: 0, coversOpenCount: 0, scripts: { leave: false, arrive: true } }, false, null);
  assert.equal(noLeave.button, null);
  assert.equal(noLeave.line, 'Sei a casa, Marco.');
  const ok = presenceModel({ presence: 'leave', roomsOnCount: 0, coversOpenCount: 0, scripts: { leave: true, arrive: true } }, false, null);
  assert.equal(ok.button.kind, 'leave');
});
