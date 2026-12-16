import {
  moveRoom, addRoom, removeRoom, canAddRoom, sortChecked, buildPayload, configToState, validateState,
  addPreset, removePreset, renamePreset, setPresetValue, presetCount, canAddPreset, MAX_PRESETS,
  MAX_SUBMETERS, MAX_HOLD_SECONDS, setPowerSensor, subMeterCandidates, sensorOptions, configErrorText,
  MAX_SCENE_NAME, canAddScene, addScene, removeScene, moveScene, sceneOptions,
  SECTIONS, parseRoute, routeHash, roomSummary, pickerView, setCover, roomsWithErrors, errorText,
} from './settings-model.js';
import { t, applyTexts, loadLanguage, renderErrors, activeTranslator } from './i18n.js';

const $ = (id) => document.getElementById(id);
const DOMAINS = ['light', 'switch', 'cover', 'weather', 'script', 'scene', 'automation', 'group'];
const SENSOR_CLASSES = ['temperature', 'humidity', 'power', 'energy'];
const ENERGY_SELECTS = [['totalPower', 'power'], ['totalEnergy', 'energy'], ['garagePower', 'power'], ['garageEnergy', 'energy']];
const UI_NUMBERS = [['ui', 'undoSeconds'], ['ui', 'homeAfterSeconds'], ['energy', 'limitKw'], ['energy', 'avgWeekdays']];
const WIDE = matchMedia('(min-width: 900px)');
const PICKER_LIMIT = 50;

let entities = {};   // domain -> [{entity_id, name}]
let sensors = {};    // device_class -> [{entity_id, name}]
let state = null;    // editable form state
let saved = null;    // JSON of last saved payload
let residenti = [];
let current = { section: 'stanze', room: null };
let languages = []; // [{ code, name, locale }] from the server
let loadedLanguage = null; // the language this page shows

// Text from HA (names, ids) only ever goes through textContent / option.text.
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k.startsWith('aria-') || k.startsWith('data-')) e.setAttribute(k, v);
    else e[k] = v;
  }
  for (const kid of kids) if (kid) e.append(kid);
  return e;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function binIcon() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({ width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', 'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14');
  svg.append(p);
  return svg;
}

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

// Items for a select: the base entities plus configured-but-unknown ids flagged missing.
function itemsFor(base, selected) {
  const sorted = [...base].sort((a, b) => a.name.localeCompare(b.name));
  const have = new Set(sorted.map((i) => i.entity_id));
  const extra = selected.filter((id) => id && !have.has(id)).map((id) => ({ entity_id: id, name: id, missing: true }));
  return sortChecked([...sorted, ...extra], selected);
}
const ofDomains = (domains) => domains.flatMap((d) => entities[d] ?? []);

// Redraws destroy the focused control: put focus back on the control with the same key
// (data-fk or aria-label), else on `fallback`, else on the first usable control in `box`.
const focusKey = (e) => e.dataset.fk || e.getAttribute('aria-label') || '';
function keepFocus(box, fn, fallback) {
  const a = document.activeElement;
  const key = a && a !== document.body && box.contains(a) ? focusKey(a) : null;
  fn();
  if (key === null) return;
  const usable = [...box.querySelectorAll('button, input, select')].filter((e) => !e.disabled && e.offsetParent !== null);
  const target = usable.find((e) => focusKey(e) === key) ?? (fallback ? usable.find((e) => e.matches(fallback)) : null) ?? usable[0];
  target?.focus();
}

// The chosen entities as rows (name, id, optional extra control, ×) plus "+ Add…" that opens a search.
function chosenPicker({ title, help, addLabel = t('settings.add'), base, get, add, remove, max = Infinity, extra }) {
  const box = el('fieldset', { class: 'picker' });
  let open = false;
  let query = '';
  const focusAdd = () => { const b = box.querySelector('.add'); (b && !b.disabled ? b : box.querySelector('button:not(:disabled)'))?.focus(); };
  const draw = (focusSearch = false) => keepFocus(box, () => {
    const names = new Map(base().map((it) => [it.entity_id, it.name]));
    const rows = get().map((id) => {
      const missing = !names.has(id);
      return el('div', { class: 'prow' },
        el('div', { class: 'nm' }, el('b', { text: missing ? id : names.get(id) }),
          el('small', { text: missing ? t('settings.notFound', { id }) : id, class: missing ? 'missing' : '' })),
        extra ? extra(id) : null,
        el('button', { type: 'button', class: 'icon ghost', text: '×', 'aria-label': t('settings.remove', { name: names.get(id) ?? id }), onclick: () => { remove(id); draw(); refresh(); } }));
    });
    const full = get().length >= max;
    const addBtn = el('button', { type: 'button', class: 'add', text: addLabel, disabled: full, 'aria-expanded': String(open && !full), onclick: () => { open = !open; query = ''; draw(open); } });
    const kids = [el('legend', { text: title }), help ? el('p', { class: 'help', text: help }) : null, ...rows, addBtn];
    if (open && !full) {
      const search = el('input', { type: 'text', value: query, placeholder: t('settings.search'), 'aria-label': t('settings.searchIn', { title }), autocomplete: 'off' });
      const list = el('div', { class: 'pop-list' });
      const fill = () => {
        const { shown, more } = pickerView(base(), get(), query, PICKER_LIMIT);
        const items = shown.map((it) => el('button', {
          type: 'button', class: 'pop-item', onclick: () => { add(it.entity_id); open = false; draw(); refresh(); focusAdd(); },
        }, el('span', { text: it.name }), el('small', { text: it.entity_id })));
        if (more) items.push(el('p', { class: 'help', text: t('settings.more', { count: more }) }));
        list.replaceChildren(...(items.length ? items : [el('p', { class: 'help', text: t('settings.noMatch') })]));
      };
      const close = () => { open = false; draw(); focusAdd(); };
      search.addEventListener('input', () => { query = search.value; fill(); });
      search.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
      fill();
      kids.push(el('div', { class: 'pop' }, el('div', { class: 'pop-head' }, search, el('button', { type: 'button', text: t('settings.close'), onclick: close })), list));
      if (focusSearch) queueMicrotask(() => search.focus());
    }
    box.replaceChildren(...kids.filter(Boolean));
  }, '.add');
  draw();
  return box;
}

// Optional (an empty install has none): "— none —" maps to null.
function fillSelect(sel, domain, value, onChange) {
  sel.replaceChildren(el('option', { value: '', text: t('settings.none') }));
  for (const it of itemsFor(entities[domain] ?? [], value ? [value] : [])) {
    sel.append(el('option', { value: it.entity_id, text: it.missing ? t('settings.notFound', { id: it.entity_id }) : `${it.name} — ${it.entity_id}` }));
  }
  sel.value = value ?? '';
  sel.onchange = () => { onChange(sel.value || null); refresh(); };
}

// Optional sensor: "— nessuno —" maps to null.
function sensorSelect(sel, cls, value, onChange) {
  sel.replaceChildren(...sensorOptions(sensors[cls] ?? [], value).map((o) => el('option', { value: o.value, text: o.text })));
  sel.value = value ?? '';
  sel.onchange = () => { onChange(sel.value === '' ? null : sel.value); refresh(); };
  return sel;
}

// ---------- sections and routing ----------

const roomCount = () => (state ? state.rooms.length : 0);
const routeFromHash = () => parseRoute(location.hash, roomCount(), WIDE.matches);

function go(route, { replace = false } = {}) {
  const hash = routeHash(route);
  if (location.hash !== hash) history[replace ? 'replaceState' : 'pushState'](null, '', hash);
  applyRoute(route);
}

function applyRoute(route) {
  let r = route;
  // Wide screens always show a room next to the list when there is one.
  if (WIDE.matches && r.section === 'stanze' && r.room === null && roomCount() > 0) {
    r = { section: 'stanze', room: 0 };
  }
  if (location.hash !== routeHash(r)) history.replaceState(null, '', routeHash(r));
  const changed = r.room !== current.room || r.section !== current.section;
  const prevRoom = current.room;
  current = r;
  for (const s of document.querySelectorAll('section[data-sec]')) s.hidden = s.dataset.sec !== r.section;
  for (const b of document.querySelectorAll('#secnav [data-sec]')) {
    if (b.dataset.sec === r.section) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  const narrow = !WIDE.matches;
  $('room-pane-list').hidden = narrow && r.room !== null;
  $('room-pane-edit').hidden = narrow && r.room === null;
  $('room-back').hidden = !narrow;
  renderRoomList();
  if (changed) {
    renderRoomEditor();
    if (narrow) window.scrollTo(0, 0);
    // Narrow: the pane that had focus is now hidden; move focus to the one shown.
    const a = document.activeElement;
    const lost = !a || a === document.body || a.offsetParent === null;
    if (narrow && r.section === 'stanze' && lost) {
      if (r.room !== null) $('room-back').focus();
      else document.querySelector(`#room-list [data-fk="room-${prevRoom}"]`)?.focus();
    }
  }
}

// ---------- rooms ----------

function renderRoomList() {
  if (!state) return;
  const bad = roomsWithErrors(state);
  keepFocus($('room-list'), () => $('room-list').replaceChildren(...state.rooms.map((room, i) => {
    const err = bad.has(i);
    return el('button', {
      type: 'button', class: `room-row${err ? ' err' : ''}`, 'data-fk': `room-${i}`, 'aria-current': String(current.room === i),
      onclick: () => go({ section: 'stanze', room: i }),
    }, el('span', { class: 'ord', text: String(i + 1) }),
    el('span', { class: 'rr' }, el('b', { text: room.name.trim() || t('settings.label.roomN', { n: i + 1 }) }), el('small', { text: roomSummary(room) })),
    err ? el('span', { class: 'bang', text: '!', title: t('settings.fix') }) : el('span', { class: 'chev', text: '›', 'aria-hidden': 'true' }));
  })));
  $('add-room').disabled = !canAddRoom(state.rooms);
}

// Scenes of room i: picker (scripts + scenes), short name, order (the first runs on a tap), delete.
function scenesBlock(i) {
  const room = state.rooms[i];
  room.scenes = room.scenes ?? [];
  const redo = (fn) => () => { state.rooms[i] = fn(state.rooms[i]); renderRoomEditor(); refresh(); };
  const rows = room.scenes.map((sc, k) => {
    const sel = el('select', { 'aria-label': t('settings.sceneN', { n: k + 1 }) });
    sel.replaceChildren(...sceneOptions(entities.script ?? [], entities.scene ?? [], sc.entity).map((o) => el('option', { value: o.value, text: o.text })));
    sel.value = sc.entity;
    sel.onchange = () => { sc.entity = sel.value; refresh(); };
    const name = el('input', { type: 'text', value: sc.name, maxLength: MAX_SCENE_NAME, placeholder: t('settings.name'), 'aria-label': t('settings.sceneNameN', { n: k + 1 }) });
    name.addEventListener('input', () => { sc.name = name.value; refresh(); });
    return el('div', { class: 'scene-row' }, sel, name,
      el('button', { type: 'button', class: 'icon', text: '▲', 'aria-label': t('settings.moveUp'), disabled: k === 0, onclick: redo((r) => moveScene(r, k, -1)) }),
      el('button', { type: 'button', class: 'icon', text: '▼', 'aria-label': t('settings.moveDown'), disabled: k === room.scenes.length - 1, onclick: redo((r) => moveScene(r, k, 1)) }),
      el('button', { type: 'button', class: 'icon ghost', text: '×', 'aria-label': t('settings.deleteSceneN', { n: k + 1 }), onclick: redo((r) => removeScene(r, k)) }));
  });
  return el('fieldset', { class: 'picker scenes' }, el('legend', { text: t('settings.scenes') }),
    el('p', { class: 'help', text: t('settings.scenesHelp') }),
    ...rows,
    el('button', { type: 'button', class: 'add', text: t('settings.addScene'), disabled: !canAddScene(room), onclick: redo(addScene) }));
}

function holdInput(id) {
  const input = el('input', {
    type: 'number', min: 0, max: MAX_HOLD_SECONDS, step: 1, inputMode: 'numeric',
    value: String(state.lightHold[id] ?? 0), 'aria-label': t('settings.waitFor', { id }),
  });
  input.addEventListener('input', () => {
    if (input.value.trim() === '') delete state.lightHold[id];
    else state.lightHold[id] = Number(input.value);
    refresh();
  });
  return el('label', { class: 'wait' }, `${t('settings.wait')} `, input, ' s');
}

function renderRoomEditor() {
  keepFocus($('room-edit'), drawRoomEditor);
}

function drawRoomEditor() {
  const box = $('room-edit');
  const i = current.room;
  if (i === null || !state.rooms[i]) {
    box.replaceChildren(el('p', { class: 'help', text: state.rooms.length ? t('settings.pickRoom') : t('settings.noRooms') }));
    return;
  }
  const room = state.rooms[i];
  const name = el('input', { type: 'text', value: room.name, placeholder: t('settings.roomName'), 'aria-label': t('settings.roomName'), class: 'room-name' });
  name.addEventListener('input', () => { room.name = name.value; refresh(); });
  const move = (delta) => () => {
    const j = Math.max(0, Math.min(state.rooms.length - 1, i + delta));
    state.rooms = moveRoom(state.rooms, i, delta);
    current = { section: 'stanze', room: -1 }; // same room, new index: redraw
    go({ section: 'stanze', room: j }, { replace: true });
    refresh();
  };
  const del = () => {
    state.rooms = removeRoom(state.rooms, i);
    const next = WIDE.matches && state.rooms.length ? Math.max(0, i - 1) : null;
    current = { section: 'stanze', room: -1 };
    go({ section: 'stanze', room: next }, { replace: true });
    refresh();
  };
  const head = el('div', { class: 'room-head' }, name,
    el('button', { type: 'button', class: 'icon', text: '▲', 'aria-label': t('settings.moveUp'), disabled: i === 0, onclick: move(-1) }),
    el('button', { type: 'button', class: 'icon', text: '▼', 'aria-label': t('settings.moveDown'), disabled: i === state.rooms.length - 1, onclick: move(1) }),
    el('button', { type: 'button', class: 'icon ghost', 'aria-label': t('settings.deleteRoom'), title: t('settings.deleteRoom'), onclick: del }, binIcon()));

  const lights = chosenPicker({
    title: t('settings.lights'), help: t('settings.holdHelp'), addLabel: t('settings.addLight'),
    base: () => ofDomains(['light', 'switch']), get: () => room.lights,
    add: (id) => { room.lights = [...room.lights, id]; }, remove: (id) => { room.lights = room.lights.filter((x) => x !== id); },
    extra: holdInput,
  });

  const cover = el('select', { 'aria-label': t('settings.cover') });
  cover.append(el('option', { value: '', text: t('settings.noneCover') }));
  for (const it of itemsFor(ofDomains(['cover']), room.covers)) {
    cover.append(el('option', { value: it.entity_id, text: it.missing ? t('settings.notFound', { id: it.entity_id }) : `${it.name} — ${it.entity_id}` }));
  }
  cover.value = room.covers[0] ?? '';
  cover.onchange = () => { state.rooms[i] = setCover(state.rooms[i], cover.value || null); renderRoomEditor(); refresh(); };

  // Off script: runs instead of a plain turn-off (lights that must go off in order). Blank = none.
  const off = el('select', { 'aria-label': t('settings.offWith') });
  off.append(el('option', { value: '', text: t('settings.offPlain') }));
  for (const it of itemsFor(ofDomains(['script']), room.offScript ? [room.offScript] : [])) {
    off.append(el('option', { value: it.entity_id, text: it.missing ? t('settings.notFound', { id: it.entity_id }) : `${it.name} — ${it.entity_id}` }));
  }
  off.value = room.offScript ?? '';
  off.onchange = () => { room.offScript = off.value || null; refresh(); };

  const climate = el('div', { class: 'pair' },
    el('label', { class: 'stack' }, t('settings.tempSensor'), sensorSelect(el('select'), 'temperature', room.temperature, (v) => { room.temperature = v; })),
    el('label', { class: 'stack' }, t('settings.humSensor'), sensorSelect(el('select'), 'humidity', room.humidity, (v) => { room.humidity = v; })));

  box.replaceChildren(head, lights,
    el('div', { class: 'pair' }, el('label', { class: 'stack' }, t('settings.cover'), cover),
      el('label', { class: 'stack' }, t('settings.offWith'), off,
        el('span', { class: 'help', text: t('settings.offHelp') }))),
    scenesBlock(i), climate);
}

// ---------- other sections ----------

function renderSubMeters() {
  $('subMeters').replaceChildren(chosenPicker({
    title: t('energia.whoUses'), max: MAX_SUBMETERS,
    base: () => subMeterCandidates(sensors.power ?? [], state.energy),
    get: () => state.energy.subMeters,
    add: (id) => { state.energy.subMeters = [...state.energy.subMeters, id]; },
    remove: (id) => { state.energy.subMeters = state.energy.subMeters.filter((x) => x !== id); },
  }));
}

function renderEnergy() {
  for (const [key, cls] of ENERGY_SELECTS) {
    sensorSelect($(`energy-${key}`), cls, state.energy[key], (v) => {
      if (cls === 'power') { state.energy = setPowerSensor(state.energy, key, v); renderSubMeters(); } else state.energy[key] = v;
    });
  }
  renderSubMeters();
}

function renderOutside() {
  sensorSelect($('outside-temperature'), 'temperature', state.outside.temperature, (v) => { state.outside.temperature = v; });
  sensorSelect($('outside-humidity'), 'humidity', state.outside.humidity, (v) => { state.outside.humidity = v; });
  $('outside-label').value = state.outside.label;
}

// Approximate colour of a white, for the swatch only.
function kelvinTint(k) {
  const t = Math.max(0, Math.min(1, ((Number(k) || 4000) - 2000) / 4500));
  const mix = (a, b, f) => Math.round(a + (b - a) * f);
  const [from, to, f] = t < 0.45 ? [[255, 180, 107], [255, 244, 229], t / 0.45] : [[255, 244, 229], [221, 231, 255], (t - 0.45) / 0.55];
  return `rgb(${mix(from[0], to[0], f)}, ${mix(from[1], to[1], f)}, ${mix(from[2], to[2], f)})`;
}

function presetTile(group, item, i) {
  const kind = group === 'whites' ? 'white' : 'colour';
  const name = el('input', { type: 'text', value: item.name, maxLength: 24, placeholder: t('settings.name'), 'aria-label': t(`settings.${kind}NameN`, { n: i + 1 }) });
  name.addEventListener('input', () => { state.presets = renamePreset(state.presets, group, i, name.value); refresh(); });
  let swatch;
  let value = null;
  if (group === 'whites') {
    swatch = el('span', { class: 'sw', 'aria-hidden': 'true' });
    swatch.style.background = kelvinTint(item.kelvin);
    const k = el('input', { type: 'number', min: 1500, max: 6500, step: 100, value: item.kelvin, inputMode: 'numeric', 'aria-label': t('settings.kelvinN', { n: i + 1 }) });
    k.addEventListener('input', () => { state.presets = setPresetValue(state.presets, group, i, numberOf(k)); swatch.style.background = kelvinTint(numberOf(k)); refresh(); });
    value = el('label', { class: 'kelvin' }, k, ' K');
  } else {
    swatch = el('input', { type: 'color', value: item.rgb.toLowerCase(), 'aria-label': t('settings.label.colourN', { n: i + 1 }) });
    swatch.addEventListener('input', () => { state.presets = setPresetValue(state.presets, group, i, swatch.value.toUpperCase()); refresh(); });
  }
  const del = el('button', { type: 'button', class: 'icon ghost', text: '×', 'aria-label': t(`settings.delete_${kind}N`, { n: i + 1 }), onclick: () => { state.presets = removePreset(state.presets, group, i); renderPresets(); refresh(); } });
  return el('div', { class: `tile ${group}` }, swatch, name, value, del);
}

function renderPresets() {
  for (const group of ['whites', 'colors']) {
    $(group).replaceChildren(...state.presets[group].map((it, i) => presetTile(group, it, i)));
  }
  const full = !canAddPreset(state.presets);
  $('add-white').disabled = full;
  $('add-color').disabled = full;
  $('preset-count').textContent = t('settings.presetCount', { count: presetCount(state.presets), max: MAX_PRESETS });
}

const numberOf = (input) => (input.value.trim() === '' ? NaN : Number(input.value));

function renderPanel() {
  const lang = $('language');
  lang.replaceChildren(...languages.map((l) => el('option', { value: l.code, text: l.name })));
  lang.value = state.language;
  for (const [sec, key] of UI_NUMBERS) $(`${sec}-${key}`).value = Number.isFinite(state[sec][key]) ? String(state[sec][key]) : '';
  $('ui-showRain').checked = state.ui.showRain;
}

function renderAll() {
  fillSelect($('weather'), 'weather', state.weather, (v) => { state.weather = v; });
  fillSelect($('leaveScript'), 'script', state.leaveScript, (v) => { state.leaveScript = v; });
  fillSelect($('arriveScript'), 'script', state.arriveScript, (v) => { state.arriveScript = v; });
  fillSelect($('residentiGroup'), 'group', state.residentiGroup, (v) => { state.residentiGroup = v; });
  $('automations').replaceChildren(chosenPicker({
    title: t('settings.presenceAutomations'),
    base: () => ofDomains(['automation']), get: () => state.presenceAutomations,
    add: (id) => { state.presenceAutomations = [...state.presenceAutomations, id]; },
    remove: (id) => { state.presenceAutomations = state.presenceAutomations.filter((x) => x !== id); },
  }));
  $('residenti').replaceChildren(...(residenti.length
    ? residenti.map((r) => el('li', {}, r.name, ' ', el('span', { class: 'state', text: `(${r.state})` })))
    : [el('li', { class: 'state', text: t('settings.noResidents') })]));
  $('tabletIp').value = state.tabletIp ?? '';
  renderOutside();
  renderEnergy();
  renderPresets();
  renderPanel();
  current = { section: null, room: -1 }; // the next route redraws the room editor
  applyRoute(routeFromHash());
  refresh();
}

const dirty = () => JSON.stringify(buildPayload(state)) !== saved;
function refresh() {
  $('dirty').hidden = !dirty();
  if (dirty()) $('saved').hidden = true;
  const o = state.outside;
  $('outside-label-msg').hidden = !((o.temperature || o.humidity) && o.label.trim() === '');
  renderRoomList();
}

// Errors are { code, params } (from validateState or the server) or plain text.
const errorLine = (e) => (typeof e === 'string' ? e : String(e?.code).startsWith('client.') ? errorText(e) : renderErrors([e]));

function showErrors(list, title = t('settings.cantSave')) {
  const box = $('errors');
  box.replaceChildren();
  if (!list.length) { box.hidden = true; return; }
  box.append(el('strong', { text: title }), el('ul', {}, ...list.map((e) => el('li', { text: errorLine(e) }))));
  box.hidden = false;
  window.scrollTo(0, 0);
}

// The invalid-config warning lives in its own box so later save errors never erase it.
function showConfigNotice(ce) {
  const text = configErrorText(ce);
  $('config-notice-text').textContent = text ?? '';
  $('config-notice').hidden = !text;
}

function load(config) {
  state = configToState(config);
  saved = JSON.stringify(buildPayload(state));
  renderAll();
}

async function save() {
  const local = validateState(state);
  if (local.length) { showErrors(local); return; }
  const btn = $('save');
  btn.disabled = true;
  try {
    const r = await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(buildPayload(state)) });
    const body = await r.json().catch(() => ({}));
    if (r.ok) {
      // A new language: reload this page in it (nothing is unsaved now). Panels reload on their own.
      if (body.config?.language && body.config.language !== loadedLanguage) { location.reload(); return; }
      showErrors([]);
      showConfigNotice(null);
      load(body.config);
      $('saved').hidden = false;
    } else {
      showErrors(body.errors ?? [t('settings.httpError', { status: r.status })]);
    }
  } catch (e) {
    showErrors([t('settings.unreachable', { reason: e.message })]);
  } finally {
    btn.disabled = false;
  }
}

// Loads the texts of `code` and fills the static markup with them.
async function useLanguage(code) {
  // A failed download: retry once, then English; texts never show as raw keys if either arrives.
  if (!(await loadLanguage(code)) && !(await loadLanguage(code)) && code !== 'en') await loadLanguage('en');
  loadedLanguage = code;
  document.documentElement.lang = code;
  document.title = t('settings.pageTitle');
  applyTexts(document);
}

async function init() {
  try {
    const [settings, ...lists] = await Promise.all([
      getJson('/api/settings'),
      ...DOMAINS.map((d) => getJson(`/api/entities?domain=${d}`)),
      ...SENSOR_CLASSES.map((c) => getJson(`/api/entities?domain=sensor&device_class=${c}`)),
    ]);
    DOMAINS.forEach((d, i) => { entities[d] = lists[i]; });
    SENSOR_CLASSES.forEach((c, i) => { sensors[c] = lists[DOMAINS.length + i]; });
    residenti = settings.residenti;
    languages = Array.isArray(settings.languages) ? settings.languages : [];
    await useLanguage(settings.config?.language || 'en');
    $('footer').textContent = t('settings.version', { version: settings.version });
    if (settings.haUrl) {
      const a = $('ha-link');
      a.href = `${settings.haUrl.replace(/\/$/, '')}/config/helpers`;
      a.hidden = false;
    }
    $('loading').hidden = true;
    $('form').hidden = false;
    $('secnav').hidden = false;
    load(settings.config);
    showConfigNotice(settings.configError);
  } catch (e) {
    if (!activeTranslator()) await useLanguage('en');
    $('loading').textContent = t('settings.loadFailed', { reason: e.message });
  }
}

for (const b of document.querySelectorAll('#secnav [data-sec]')) {
  b.addEventListener('click', () => { if (SECTIONS.includes(b.dataset.sec)) go({ section: b.dataset.sec, room: null }); });
}
$('room-back').addEventListener('click', () => go({ section: 'stanze', room: null }));
window.addEventListener('popstate', () => { if (state) applyRoute(routeFromHash()); });
WIDE.addEventListener('change', () => { if (state) { current = { section: null, room: -1 }; applyRoute(routeFromHash()); } });

$('add-room').addEventListener('click', () => {
  state.rooms = addRoom(state.rooms);
  go({ section: 'stanze', room: state.rooms.length - 1 });
  refresh();
  $('room-edit').querySelector('.room-name')?.focus();
});
$('add-white').addEventListener('click', () => { state.presets = addPreset(state.presets, 'whites'); renderPresets(); refresh(); });
$('add-color').addEventListener('click', () => { state.presets = addPreset(state.presets, 'colors'); renderPresets(); refresh(); });
$('tabletIp').addEventListener('input', (e) => { state.tabletIp = e.target.value; refresh(); });
$('outside-label').addEventListener('input', (e) => { state.outside.label = e.target.value; refresh(); });
for (const [sec, key] of UI_NUMBERS) $(`${sec}-${key}`).addEventListener('input', (e) => { state[sec][key] = numberOf(e.target); refresh(); });
$('ui-showRain').addEventListener('change', (e) => { state.ui.showRain = e.target.checked; refresh(); });
$('language').addEventListener('change', (e) => { state.language = e.target.value; refresh(); });
$('save').addEventListener('click', save);
window.addEventListener('beforeunload', (e) => {
  if (state && dirty()) { e.preventDefault(); e.returnValue = ''; }
});
init();
