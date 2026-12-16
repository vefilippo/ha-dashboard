import {
  moveRoom, addRoom, removeRoom, canAddRoom, sortChecked, buildPayload, configToState, validateState,
  addPreset, removePreset, renamePreset, setPresetValue, presetCount, canAddPreset, MAX_PRESETS,
  MAX_SUBMETERS, MAX_HOLD_SECONDS, setPowerSensor, subMeterCandidates, sensorOptions, configErrorText,
  MAX_SCENE_NAME, canAddScene, addScene, removeScene, moveScene, sceneOptions,
  SECTIONS, parseRoute, routeHash, roomSummary, pickerView, setCover, roomsWithErrors,
} from './settings-model.js';

const $ = (id) => document.getElementById(id);
const DOMAINS = ['light', 'switch', 'cover', 'weather', 'script', 'scene', 'automation', 'group'];
const SENSOR_CLASSES = ['temperature', 'humidity', 'power', 'energy'];
const ENERGY_SELECTS = [['totalPower', 'power'], ['totalEnergy', 'energy'], ['garagePower', 'power'], ['garageEnergy', 'energy']];
const UI_NUMBERS = [['ui', 'undoSeconds'], ['ui', 'homeAfterSeconds'], ['energy', 'limitKw'], ['energy', 'avgWeekdays']];
const WIDE = matchMedia('(min-width: 900px)');
const HOLD_HELP = 'Attesa: secondi che un nuovo stato deve durare prima che il pannello lo mostri. 0 = subito.';
const PICKER_LIMIT = 50;

let entities = {};   // domain -> [{entity_id, name}]
let sensors = {};    // device_class -> [{entity_id, name}]
let state = null;    // editable form state
let saved = null;    // JSON of last saved payload
let residenti = [];
let current = { section: 'stanze', room: null };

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

// The chosen entities as rows (name, id, optional extra control, ×) plus "+ Aggiungi…" that opens a search.
function chosenPicker({ title, help, addLabel = '+ Aggiungi', base, get, add, remove, max = Infinity, extra }) {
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
          el('small', { text: missing ? `${id} (non trovato)` : id, class: missing ? 'missing' : '' })),
        extra ? extra(id) : null,
        el('button', { type: 'button', class: 'icon ghost', text: '×', 'aria-label': `Togli ${names.get(id) ?? id}`, onclick: () => { remove(id); draw(); refresh(); } }));
    });
    const full = get().length >= max;
    const addBtn = el('button', { type: 'button', class: 'add', text: addLabel, disabled: full, 'aria-expanded': String(open && !full), onclick: () => { open = !open; query = ''; draw(open); } });
    const kids = [el('legend', { text: title }), help ? el('p', { class: 'help', text: help }) : null, ...rows, addBtn];
    if (open && !full) {
      const search = el('input', { type: 'text', value: query, placeholder: 'Cerca…', 'aria-label': `Cerca: ${title}`, autocomplete: 'off' });
      const list = el('div', { class: 'pop-list' });
      const fill = () => {
        const { shown, more } = pickerView(base(), get(), query, PICKER_LIMIT);
        const items = shown.map((it) => el('button', {
          type: 'button', class: 'pop-item', onclick: () => { add(it.entity_id); open = false; draw(); refresh(); focusAdd(); },
        }, el('span', { text: it.name }), el('small', { text: it.entity_id })));
        if (more) items.push(el('p', { class: 'help', text: `Altre ${more}: scrivi per cercare.` }));
        list.replaceChildren(...(items.length ? items : [el('p', { class: 'help', text: 'Nessuna entità trovata.' })]));
      };
      const close = () => { open = false; draw(); focusAdd(); };
      search.addEventListener('input', () => { query = search.value; fill(); });
      search.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
      fill();
      kids.push(el('div', { class: 'pop' }, el('div', { class: 'pop-head' }, search, el('button', { type: 'button', text: 'Chiudi', onclick: close })), list));
      if (focusSearch) queueMicrotask(() => search.focus());
    }
    box.replaceChildren(...kids.filter(Boolean));
  }, '.add');
  draw();
  return box;
}

function fillSelect(sel, domain, value, onChange) {
  sel.replaceChildren();
  for (const it of itemsFor(entities[domain] ?? [], [value])) {
    sel.append(el('option', { value: it.entity_id, text: it.missing ? `${it.entity_id} (non trovato)` : `${it.name} — ${it.entity_id}` }));
  }
  sel.value = value;
  sel.onchange = () => { onChange(sel.value); refresh(); };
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
    el('span', { class: 'rr' }, el('b', { text: room.name.trim() || `Stanza ${i + 1}` }), el('small', { text: roomSummary(room) })),
    err ? el('span', { class: 'bang', text: '!', title: 'Da correggere' }) : el('span', { class: 'chev', text: '›', 'aria-hidden': 'true' }));
  })));
  $('add-room').disabled = !canAddRoom(state.rooms);
}

// Scenes of room i: picker (scripts + scenes), short name, order (the first runs on a tap), delete.
function scenesBlock(i) {
  const room = state.rooms[i];
  room.scenes = room.scenes ?? [];
  const redo = (fn) => () => { state.rooms[i] = fn(state.rooms[i]); renderRoomEditor(); refresh(); };
  const rows = room.scenes.map((sc, k) => {
    const sel = el('select', { 'aria-label': `Scena ${k + 1}` });
    sel.replaceChildren(...sceneOptions(entities.script ?? [], entities.scene ?? [], sc.entity).map((o) => el('option', { value: o.value, text: o.text })));
    sel.value = sc.entity;
    sel.onchange = () => { sc.entity = sel.value; refresh(); };
    const name = el('input', { type: 'text', value: sc.name, maxLength: MAX_SCENE_NAME, placeholder: 'Nome', 'aria-label': `Nome scena ${k + 1}` });
    name.addEventListener('input', () => { sc.name = name.value; refresh(); });
    return el('div', { class: 'scene-row' }, sel, name,
      el('button', { type: 'button', class: 'icon', text: '▲', 'aria-label': 'Sposta su', disabled: k === 0, onclick: redo((r) => moveScene(r, k, -1)) }),
      el('button', { type: 'button', class: 'icon', text: '▼', 'aria-label': 'Sposta giù', disabled: k === room.scenes.length - 1, onclick: redo((r) => moveScene(r, k, 1)) }),
      el('button', { type: 'button', class: 'icon ghost', text: '×', 'aria-label': `Elimina scena ${k + 1}`, onclick: redo((r) => removeScene(r, k)) }));
  });
  return el('fieldset', { class: 'picker scenes' }, el('legend', { text: 'Scene' }),
    el('p', { class: 'help', text: 'La prima è quella che si accende toccando la stanza.' }),
    ...rows,
    el('button', { type: 'button', class: 'add', text: '+ Aggiungi scena', disabled: !canAddScene(room), onclick: redo(addScene) }));
}

function holdInput(id) {
  const input = el('input', {
    type: 'number', min: 0, max: MAX_HOLD_SECONDS, step: 1, inputMode: 'numeric',
    value: String(state.lightHold[id] ?? 0), 'aria-label': `Attesa ${id} (s)`,
  });
  input.addEventListener('input', () => {
    if (input.value.trim() === '') delete state.lightHold[id];
    else state.lightHold[id] = Number(input.value);
    refresh();
  });
  return el('label', { class: 'wait' }, 'attesa ', input, ' s');
}

function renderRoomEditor() {
  keepFocus($('room-edit'), drawRoomEditor);
}

function drawRoomEditor() {
  const box = $('room-edit');
  const i = current.room;
  if (i === null || !state.rooms[i]) {
    box.replaceChildren(el('p', { class: 'help', text: state.rooms.length ? 'Scegli una stanza.' : 'Nessuna stanza: aggiungine una.' }));
    return;
  }
  const room = state.rooms[i];
  const name = el('input', { type: 'text', value: room.name, placeholder: 'Nome stanza', 'aria-label': 'Nome stanza', class: 'room-name' });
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
    el('button', { type: 'button', class: 'icon', text: '▲', 'aria-label': 'Sposta su', disabled: i === 0, onclick: move(-1) }),
    el('button', { type: 'button', class: 'icon', text: '▼', 'aria-label': 'Sposta giù', disabled: i === state.rooms.length - 1, onclick: move(1) }),
    el('button', { type: 'button', class: 'icon ghost', 'aria-label': 'Elimina stanza', title: 'Elimina stanza', onclick: del }, binIcon()));

  const lights = chosenPicker({
    title: 'Luci', help: HOLD_HELP, addLabel: '+ Aggiungi luce',
    base: () => ofDomains(['light', 'switch']), get: () => room.lights,
    add: (id) => { room.lights = [...room.lights, id]; }, remove: (id) => { room.lights = room.lights.filter((x) => x !== id); },
    extra: holdInput,
  });

  const cover = el('select', { 'aria-label': 'Tapparella' });
  cover.append(el('option', { value: '', text: '— nessuna —' }));
  for (const it of itemsFor(ofDomains(['cover']), room.covers)) {
    cover.append(el('option', { value: it.entity_id, text: it.missing ? `${it.entity_id} (non trovato)` : `${it.name} — ${it.entity_id}` }));
  }
  cover.value = room.covers[0] ?? '';
  cover.onchange = () => { state.rooms[i] = setCover(state.rooms[i], cover.value || null); renderRoomEditor(); refresh(); };

  // Off script: runs instead of a plain "spegni" (lights that must go off in order). Blank = none.
  const off = el('select', { 'aria-label': 'Spegni con' });
  off.append(el('option', { value: '', text: '— spegni le luci —' }));
  for (const it of itemsFor(ofDomains(['script']), room.offScript ? [room.offScript] : [])) {
    off.append(el('option', { value: it.entity_id, text: it.missing ? `${it.entity_id} (non trovato)` : `${it.name} — ${it.entity_id}` }));
  }
  off.value = room.offScript ?? '';
  off.onchange = () => { room.offScript = off.value || null; refresh(); };

  const climate = el('div', { class: 'pair' },
    el('label', { class: 'stack' }, 'Sensore temperatura', sensorSelect(el('select'), 'temperature', room.temperature, (v) => { room.temperature = v; })),
    el('label', { class: 'stack' }, 'Sensore umidità', sensorSelect(el('select'), 'humidity', room.humidity, (v) => { room.humidity = v; })));

  box.replaceChildren(head, lights,
    el('div', { class: 'pair' }, el('label', { class: 'stack' }, 'Tapparella', cover),
      el('label', { class: 'stack' }, 'Spegni con', off,
        el('span', { class: 'help', text: 'Uno script che spegne la stanza nell’ordine giusto. Usato anche da “Spegni tutto”.' }))),
    scenesBlock(i), climate);
}

// ---------- other sections ----------

function renderSubMeters() {
  $('subMeters').replaceChildren(chosenPicker({
    title: 'Chi consuma in casa', max: MAX_SUBMETERS,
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
  const what = group === 'whites' ? 'bianco' : 'colore';
  const name = el('input', { type: 'text', value: item.name, maxLength: 24, placeholder: 'Nome', 'aria-label': `Nome ${what} ${i + 1}` });
  name.addEventListener('input', () => { state.presets = renamePreset(state.presets, group, i, name.value); refresh(); });
  let swatch;
  let value = null;
  if (group === 'whites') {
    swatch = el('span', { class: 'sw', 'aria-hidden': 'true' });
    swatch.style.background = kelvinTint(item.kelvin);
    const k = el('input', { type: 'number', min: 1500, max: 6500, step: 100, value: item.kelvin, inputMode: 'numeric', 'aria-label': `Temperatura colore ${i + 1} (K)` });
    k.addEventListener('input', () => { state.presets = setPresetValue(state.presets, group, i, numberOf(k)); swatch.style.background = kelvinTint(numberOf(k)); refresh(); });
    value = el('label', { class: 'kelvin' }, k, ' K');
  } else {
    swatch = el('input', { type: 'color', value: item.rgb.toLowerCase(), 'aria-label': `Colore ${i + 1}` });
    swatch.addEventListener('input', () => { state.presets = setPresetValue(state.presets, group, i, swatch.value.toUpperCase()); refresh(); });
  }
  const del = el('button', { type: 'button', class: 'icon ghost', text: '×', 'aria-label': `Elimina ${what} ${i + 1}`, onclick: () => { state.presets = removePreset(state.presets, group, i); renderPresets(); refresh(); } });
  return el('div', { class: `tile ${group}` }, swatch, name, value, del);
}

function renderPresets() {
  for (const group of ['whites', 'colors']) {
    $(group).replaceChildren(...state.presets[group].map((it, i) => presetTile(group, it, i)));
  }
  const full = !canAddPreset(state.presets);
  $('add-white').disabled = full;
  $('add-color').disabled = full;
  $('preset-count').textContent = `${presetCount(state.presets)} di ${MAX_PRESETS}.`;
}

const numberOf = (input) => (input.value.trim() === '' ? NaN : Number(input.value));

function renderPanel() {
  for (const [sec, key] of UI_NUMBERS) $(`${sec}-${key}`).value = Number.isFinite(state[sec][key]) ? String(state[sec][key]) : '';
  $('ui-showRain').checked = state.ui.showRain;
}

function renderAll() {
  fillSelect($('weather'), 'weather', state.weather, (v) => { state.weather = v; });
  fillSelect($('leaveScript'), 'script', state.leaveScript, (v) => { state.leaveScript = v; });
  fillSelect($('arriveScript'), 'script', state.arriveScript, (v) => { state.arriveScript = v; });
  fillSelect($('residentiGroup'), 'group', state.residentiGroup, (v) => { state.residentiGroup = v; });
  $('automations').replaceChildren(chosenPicker({
    title: 'Automazioni presenza',
    base: () => ofDomains(['automation']), get: () => state.presenceAutomations,
    add: (id) => { state.presenceAutomations = [...state.presenceAutomations, id]; },
    remove: (id) => { state.presenceAutomations = state.presenceAutomations.filter((x) => x !== id); },
  }));
  $('residenti').replaceChildren(...(residenti.length
    ? residenti.map((r) => el('li', {}, r.name, ' ', el('span', { class: 'state', text: `(${r.state})` })))
    : [el('li', { class: 'state', text: 'Nessun residente nel gruppo' })]));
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

function showErrors(list, title = 'Impossibile salvare:') {
  const box = $('errors');
  box.replaceChildren();
  if (!list.length) { box.hidden = true; return; }
  box.append(el('strong', { text: title }), el('ul', {}, ...list.map((t) => el('li', { text: t }))));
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
      showErrors([]);
      showConfigNotice(null);
      load(body.config);
      $('saved').hidden = false;
    } else {
      showErrors(body.errors ?? [`Errore ${r.status}`]);
    }
  } catch (e) {
    showErrors([`Server non raggiungibile: ${e.message}`]);
  } finally {
    btn.disabled = false;
  }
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
    $('footer').textContent = `Versione ${settings.version}`;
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
    $('loading').textContent = `Impossibile caricare le impostazioni: ${e.message}`;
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
$('save').addEventListener('click', save);
window.addEventListener('beforeunload', (e) => {
  if (state && dirty()) { e.preventDefault(); e.returnValue = ''; }
});
init();
