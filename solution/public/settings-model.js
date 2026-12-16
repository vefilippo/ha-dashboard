// Pure helpers for the settings page (no DOM). All functions return new values.
// The form state mirrors Config v2; buildPayload(configToState(cfg)) deep-equals cfg (PUT is full-replace).
// Texts come from the active language (i18n.js); checks return { code, params } (see errorText).

import { t, renderErrors } from './i18n.js';

const E = (code, params = {}) => ({ code, params });

export const MAX_ROOMS = 8;            // ruling R15: Casa grid is 2 x 4
export const MAX_COVERS_PER_ROOM = 1;  // ruling R15: one shutter chip per card
export const MAX_PRESETS = 12;
export const MAX_SUBMETERS = 20;
export const MAX_HOLD_SECONDS = 60; // per-light wait before a new state is shown
export const MAX_SCENES_PER_ROOM = 6;
export const MAX_SCENE_NAME = 14;

// Warning for a saved config.json the server could not use (ruling R23); null when there is none.
export function configErrorText(ce) {
  if (!ce) return null;
  return t('settings.configInvalid', { errors: renderErrors(ce.errors ?? []), backup: ce.backup ?? t('settings.backupFailed') });
}

const PRESET_FIELD = { whites: 'kelvin', colors: 'rgb' };
const NEW_PRESET = { whites: () => ({ name: t('settings.newWhite'), kelvin: 3500 }), colors: () => ({ name: t('settings.newColour'), rgb: '#FFFFFF' }) };

const orNull = (v) => (v === '' || v == null ? null : v);
const trim = (v) => String(v ?? '').trim();

export function moveRoom(rooms, index, delta) {
  const to = index + delta;
  if (index < 0 || index >= rooms.length || to < 0 || to >= rooms.length) return rooms.slice();
  const out = rooms.slice();
  [out[index], out[to]] = [out[to], out[index]];
  return out;
}

export const canAddRoom = (rooms) => rooms.length < MAX_ROOMS;

export const addRoom = (rooms) =>
  (canAddRoom(rooms) ? [...rooms, { name: '', lights: [], covers: [], scenes: [], temperature: null, humidity: null }] : rooms.slice());

export const removeRoom = (rooms, index) => rooms.filter((_, i) => i !== index);

// ---------- scenes (rooms[].scenes, first = the one a tap on the room turns on) ----------

export const canAddScene = (room) => (room.scenes ?? []).length < MAX_SCENES_PER_ROOM;
export const addScene = (room) => (canAddScene(room) ? { ...room, scenes: [...(room.scenes ?? []), { entity: '', name: '' }] } : { ...room });
export const removeScene = (room, index) => ({ ...room, scenes: (room.scenes ?? []).filter((_, i) => i !== index) });
export const moveScene = (room, index, delta) => ({ ...room, scenes: moveRoom(room.scenes ?? [], index, delta) });

// Picker options: blank, then scripts and scenes by name; a configured id HA no longer has is flagged.
export function sceneOptions(scripts, scenes, value) {
  const items = [...scripts, ...scenes].sort((a, b) => a.name.localeCompare(b.name));
  const out = [{ value: '', text: t('settings.choose') }, ...items.map((it) => ({ value: it.entity_id, text: `${it.name} — ${it.entity_id}` }))];
  if (value && !items.some((it) => it.entity_id === value)) out.push({ value, text: t('settings.notFound', { id: value }) });
  return out;
}

export const canAddCover = (room) => room.covers.length < MAX_COVERS_PER_ROOM;

export const toggleEntity = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

// Checked entities first, otherwise keep the incoming (name-sorted) order.
export function sortChecked(items, checked) {
  const set = new Set(checked);
  return [...items.filter((i) => set.has(i.entity_id)), ...items.filter((i) => !set.has(i.entity_id))];
}

// ---------- presets ----------

// Preset id from its name: lowercase, accents stripped, non [a-z0-9] -> "_", collapsed and trimmed;
// "preset" when nothing is left; "_2", "_3"... until it is not in `taken`.
export function slugId(name, taken) {
  const used = taken instanceof Set ? taken : new Set(taken);
  const base = String(name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'preset';
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}_${n}`)) n += 1;
  return `${base}_${n}`;
}

export const presetCount = (p) => p.whites.length + p.colors.length;
export const canAddPreset = (p) => presetCount(p) < MAX_PRESETS;

const allIds = (p, skipGroup, skipIndex) =>
  new Set(['whites', 'colors'].flatMap((g) => p[g].filter((_, i) => !(g === skipGroup && i === skipIndex)).map((x) => x.id)));

export function addPreset(p, group) {
  if (!canAddPreset(p)) return { whites: [...p.whites], colors: [...p.colors] };
  const d = NEW_PRESET[group]();
  const item = { id: slugId(d.name, allIds(p)), ...d, orig: null };
  return { ...p, [group]: [...p[group], item] };
}

export const removePreset = (p, group, index) => ({ ...p, [group]: p[group].filter((_, i) => i !== index) });

// Saved presets keep their stored id while the name is unchanged (or changed back); a rename re-slugs it.
export function renamePreset(p, group, index, name) {
  const taken = allIds(p, group, index);
  const list = p[group].map((it, i) => {
    if (i !== index) return it;
    const keep = it.orig && trim(name) === it.orig.name && !taken.has(it.orig.id);
    return { ...it, name, id: keep ? it.orig.id : slugId(name, taken) };
  });
  return { ...p, [group]: list };
}

export const setPresetValue = (p, group, index, value) =>
  ({ ...p, [group]: p[group].map((it, i) => (i === index ? { ...it, [PRESET_FIELD[group]]: value } : it)) });

// ---------- energy ----------

export function setPowerSensor(energy, key, id) {
  const v = orNull(id);
  return { ...energy, [key]: v, subMeters: energy.subMeters.filter((x) => x !== v) };
}

export const subMeterCandidates = (items, energy) =>
  items.filter((i) => i.entity_id !== energy.totalPower && i.entity_id !== energy.garagePower);

// Options for a sensor <select>: "— nessuno —" (null), the HA sensors, and a configured id HA no longer has.
export function sensorOptions(items, selected) {
  const out = [{ value: '', text: t('settings.none') }, ...items.map((i) => ({ value: i.entity_id, text: `${i.name} — ${i.entity_id}` }))];
  if (selected && !items.some((i) => i.entity_id === selected)) out.push({ value: selected, text: t('settings.notFound', { id: selected }) });
  return out;
}

// ---------- state <-> payload ----------

export function configToState(c) {
  return {
    language: c.language,
    tabletIp: c.tabletIp ?? '',
    weather: c.weather, leaveScript: c.leaveScript, arriveScript: c.arriveScript, residentiGroup: c.residentiGroup,
    presenceAutomations: [...(c.presenceAutomations ?? [])],
    rooms: c.rooms.map((r) => ({
      name: r.name, lights: [...(r.lights ?? [])], covers: [...(r.covers ?? [])],
      scenes: (r.scenes ?? []).map((sc) => ({ entity: sc.entity, name: sc.name })),
      offScript: r.offScript ?? null,
      temperature: r.temperature ?? null, humidity: r.humidity ?? null,
    })),
    outside: { temperature: c.outside.temperature ?? null, humidity: c.outside.humidity ?? null, label: c.outside.label ?? '' },
    energy: { ...c.energy, subMeters: [...c.energy.subMeters] },
    presets: {
      whites: c.presets.whites.map((w) => ({ id: w.id, name: w.name, kelvin: w.kelvin, orig: { id: w.id, name: w.name } })),
      colors: c.presets.colors.map((w) => ({ id: w.id, name: w.name, rgb: w.rgb, orig: { id: w.id, name: w.name } })),
    },
    ui: { ...c.ui },
    lightHold: { ...(c.lightHold ?? {}) },
  };
}

// The lights of every room, each once, in room order: one "Attesa" row per light.
export function holdLights(state) {
  return [...new Set(state.rooms.flatMap((r) => r.lights))];
}

export function buildPayload(state) {
  const ip = trim(state.tabletIp);
  const e = state.energy;
  return {
    language: state.language,
    tabletIp: ip === '' ? null : ip,
    weather: state.weather,
    residentiGroup: state.residentiGroup,
    leaveScript: state.leaveScript,
    arriveScript: state.arriveScript,
    presenceAutomations: [...state.presenceAutomations],
    rooms: state.rooms.map((r) => ({
      name: r.name.trim(), lights: [...r.lights], covers: [...r.covers],
      scenes: (r.scenes ?? []).map((sc) => ({ entity: sc.entity, name: trim(sc.name) })),
      ...(r.offScript ? { offScript: r.offScript } : {}), // absent when none: older configs stay unchanged
      temperature: orNull(r.temperature), humidity: orNull(r.humidity),
    })),
    outside: { temperature: orNull(state.outside.temperature), humidity: orNull(state.outside.humidity), label: trim(state.outside.label) },
    energy: {
      totalPower: orNull(e.totalPower), totalEnergy: orNull(e.totalEnergy),
      garagePower: orNull(e.garagePower), garageEnergy: orNull(e.garageEnergy),
      subMeters: [...e.subMeters], limitKw: e.limitKw, avgWeekdays: e.avgWeekdays,
    },
    presets: {
      whites: state.presets.whites.map((w) => ({ id: w.id, name: trim(w.name), kelvin: w.kelvin })),
      colors: state.presets.colors.map((w) => ({ id: w.id, name: trim(w.name), rgb: String(w.rgb).toUpperCase() })),
    },
    ui: { undoSeconds: state.ui.undoSeconds, homeAfterSeconds: state.ui.homeAfterSeconds, showRain: state.ui.showRain },
    // Only lights still in a room, and only a real wait: 0 is the same as no entry.
    lightHold: Object.fromEntries(holdLights(state).filter((id) => id in state.lightHold && state.lightHold[id] !== 0).map((id) => [id, state.lightHold[id]])),
  };
}

// ---------- client-side checks (mirror validateConfig) ----------

// A check's text in the active language. Room and preset errors carry the room/preset name and number;
// the label ("Stanza \"Sala\"", or "Stanza 2" without a name) is worded here.
export function errorText(e) {
  const p = { ...(e?.params ?? {}) };
  if (p.room !== undefined) p.label = p.name ? t('settings.label.room', { name: p.name }) : t('settings.label.roomN', { n: p.room + 1 });
  else if (p.group !== undefined) {
    const kind = p.group === 'whites' ? 'white' : 'colour';
    p.label = p.name ? t(`settings.label.${kind}`, { name: p.name }) : t(`settings.label.${kind}N`, { n: p.index + 1 });
  }
  return t(`errors.${e?.code}`, p);
}

const intIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const oneDecimal = (v) => Math.abs(v * 10 - Math.round(v * 10)) < 1e-9;

export function validateState(s) {
  const err = [];
  if (s.rooms.length > MAX_ROOMS) err.push(E('client.roomsTooMany', { max: MAX_ROOMS }));
  const seen = new Set();
  s.rooms.forEach((r, i) => {
    const n = trim(r.name);
    const at = { room: i, name: n };
    if (!n) err.push(E('client.roomName', at));
    else if (seen.has(n.toLowerCase())) err.push(E('client.roomRepeated', at));
    seen.add(n.toLowerCase());
    if (r.covers.length > MAX_COVERS_PER_ROOM) err.push(E('client.roomCovers', at));
    const sc = r.scenes ?? [];
    if (sc.length > MAX_SCENES_PER_ROOM) err.push(E('client.scenesTooMany', { ...at, max: MAX_SCENES_PER_ROOM }));
    else {
      const seenSc = new Set();
      sc.forEach((x, k) => {
        if (!/^(script|scene)\.[a-z0-9_]+$/.test(x.entity || '')) { err.push(E('client.sceneEntity', { ...at, k: k + 1 })); return; }
        if (seenSc.has(x.entity)) err.push(E('client.sceneRepeated', { ...at, value: x.entity }));
        seenSc.add(x.entity);
        const sn = trim(x.name);
        if (!sn || sn.length > MAX_SCENE_NAME) err.push(E('client.sceneName', { ...at, value: x.entity, max: MAX_SCENE_NAME }));
      });
    }
  });
  const o = s.outside;
  const label = trim(o.label);
  if ((orNull(o.temperature) || orNull(o.humidity)) && !label) err.push(E('client.cityRequired'));
  if (label.length > 40) err.push(E('client.cityTooLong', { max: 40 }));
  const e = s.energy;
  if (e.subMeters.length > MAX_SUBMETERS) err.push(E('client.subMetersTooMany', { max: MAX_SUBMETERS }));
  if (!(typeof e.limitKw === 'number' && e.limitKw >= 0.5 && e.limitKw <= 30 && oneDecimal(e.limitKw))) {
    err.push(E('client.limitKw'));
  }
  if (!intIn(e.avgWeekdays, 1, 20)) err.push(E('client.avgWeekdays'));
  if (!intIn(s.ui.undoSeconds, 3, 30)) err.push(E('client.undoSeconds'));
  if (!intIn(s.ui.homeAfterSeconds, 15, 300)) err.push(E('client.homeAfterSeconds'));
  for (const id of holdLights(s)) {
    if (id in s.lightHold && !intIn(s.lightHold[id], 0, MAX_HOLD_SECONDS)) err.push(E('client.hold', { value: id, max: MAX_HOLD_SECONDS }));
  }
  if (presetCount(s.presets) > MAX_PRESETS) err.push(E('client.presetsTooMany', { max: MAX_PRESETS }));
  for (const group of ['whites', 'colors']) {
    s.presets[group].forEach((p, i) => {
      const n = trim(p.name);
      const l = { group, index: i, name: n };
      if (!n) err.push(E('client.presetName', l));
      else if (n.length > 24) err.push(E('client.presetNameLong', { ...l, max: 24 }));
      if (group === 'whites' && !intIn(p.kelvin, 1500, 6500)) err.push(E('client.presetKelvin', l));
      if (group === 'colors' && !/^#[0-9a-fA-F]{6}$/.test(String(p.rgb))) err.push(E('client.presetRgb', l));
    });
  }
  return err;
}

// ---------- page sections and rooms (one at a time) ----------

export const SECTIONS = ['stanze', 'luci', 'energia', 'casa', 'pannello'];

// '#stanze/3' -> room index 2. No hash: wide screens open the first room, narrow ones the list.
export function parseRoute(hash, roomCount, wide) {
  const raw = String(hash ?? '').replace(/^#/, '');
  if (raw === '') return { section: 'stanze', room: wide && roomCount > 0 ? 0 : null };
  const [sec, n] = raw.split('/');
  if (!SECTIONS.includes(sec)) return { section: 'stanze', room: null };
  if (sec !== 'stanze' || n === undefined) return { section: sec, room: null };
  const i = /^\d+$/.test(n) ? Number(n) - 1 : -1;
  return { section: 'stanze', room: i >= 0 && i < roomCount ? i : null };
}

export const routeHash = ({ section, room }) => (section === 'stanze' && room !== null && room !== undefined ? `#stanze/${room + 1}` : `#${section}`);

export function roomSummary(room) {
  const parts = [room.lights.length ? t('settings.summary.lights', { count: room.lights.length }) : t('settings.summary.noLights')];
  if (room.covers.length) parts.push(t('settings.summary.cover'));
  const sc = (room.scenes ?? []).length;
  if (sc) parts.push(t('settings.summary.scenes', { count: sc }));
  return parts.join(' · ');
}

// Entities that can still be added: not chosen, name or id contains the query.
export function pickerMatches(items, chosen, query) {
  const q = String(query ?? '').trim().toLowerCase();
  return items
    .filter((it) => !chosen.includes(it.entity_id) && (q === '' || `${it.name} ${it.entity_id}`.toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// What the add search shows: the first `limit` matches and how many more there are.
export function pickerView(items, chosen, query, limit) {
  const m = pickerMatches(items, chosen, query);
  return { shown: m.slice(0, limit), more: Math.max(0, m.length - limit) };
}

export const setCover = (room, id) => ({ ...room, covers: id ? [id] : [] });

// Rooms whose own checks fail (their errors carry params.room), or with a bad wait.
export function roomsWithErrors(state) {
  const errs = validateState(state);
  const out = new Set();
  state.rooms.forEach((r, i) => {
    const badHold = r.lights.some((id) => id in state.lightHold && !intIn(state.lightHold[id], 0, MAX_HOLD_SECONDS));
    if (badHold || errs.some((e) => e.params.room === i)) out.add(i);
  });
  return out;
}
