import fs from 'node:fs';
import path from 'node:path';
import { defaultConfig } from './default-config.js';

const ENTITY_ID = /^[a-z_]+\.[a-z0-9_]+$/;
const isEntity = (v, domain) => typeof v === 'string' && ENTITY_ID.test(v) && (!domain || v.startsWith(`${domain}.`));
const OCTET = '(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const IPV4 = new RegExp(`^${OCTET}(\\.${OCTET}){3}$`);
const isStr = (v) => typeof v === 'string' && v.trim() !== '';

// Required legacy keys are never invented: a file missing them is invalid, not silently defaulted.
const NOT_FILLED = new Set(['weather', 'leaveScript', 'arriveScript', 'residentiGroup', 'rooms']);
const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v);

function fillObject(target, defaults) {
  for (const [k, d] of Object.entries(defaults)) {
    if (!(k in target)) target[k] = structuredClone(d);
    else if (isPlain(d) && isPlain(target[k])) fillObject(target[k], d);
  }
}

export function withDefaults(cfg) {
  if (!isPlain(cfg)) return cfg;
  const out = structuredClone(cfg);
  const d = defaultConfig();
  for (const [k, v] of Object.entries(d)) {
    if (NOT_FILLED.has(k)) continue;
    if (!(k in out)) out[k] = v;
    else if (isPlain(v) && isPlain(out[k])) fillObject(out[k], v);
  }
  for (const c of Array.isArray(out.presets?.colors) ? out.presets.colors : []) {
    if (isPlain(c) && typeof c.rgb === 'string') c.rgb = c.rgb.toUpperCase();
  }
  if (Array.isArray(out.rooms)) {
    for (const room of out.rooms) {
      if (!isPlain(room)) continue;
      for (const k of ['lights', 'covers', 'scenes']) if (!(k in room)) room[k] = [];
      for (const k of ['temperature', 'humidity']) if (!(k in room)) room[k] = null;
    }
  }
  return out;
}

const PRESET_ID = /^[a-z0-9_]+$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
// Limits shared with the settings page (tests/settings-model.test.js asserts they match).
export const MAX_PRESETS = 12;
export const MAX_SUBMETERS = 20;
// Ruling R15: the Casa grid is 2 x 4 and a card has one shutter chip.
export const MAX_ROOMS = 8;
export const MAX_COVERS_PER_ROOM = 1;
export const MAX_HOLD_SECONDS = 60;
export const MAX_SCENES_PER_ROOM = 6;
export const MAX_SCENE_NAME = 14;
const intIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
// Same rule as the settings page: 0.5-30 kW with at most one decimal.
export const validLimitKw = (v) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0.5 && v <= 30 && Math.abs(v * 10 - Math.round(v * 10)) < 1e-9;

// rooms[].scenes: [{ entity: script.|scene., name }], first = default (tap on the room).
function checkScenes(errors, scenes, rn) {
  if (scenes === undefined) return;
  if (!Array.isArray(scenes)) { errors.push(`${rn}: scenes deve essere un elenco`); return; }
  if (scenes.length > MAX_SCENES_PER_ROOM) errors.push(`${rn}: al massimo ${MAX_SCENES_PER_ROOM} scene per stanza (sono ${scenes.length})`);
  const seen = new Set();
  for (const sc of scenes) {
    const id = isPlain(sc) ? sc.entity : sc;
    if (!isPlain(sc) || typeof id !== 'string' || !isEntity(id) || !/^(script|scene)\./.test(id)) {
      errors.push(`${rn}: la scena "${id}" deve iniziare con script. o scene.`);
      continue;
    }
    if (seen.has(id)) errors.push(`${rn}: scena "${id}" ripetuta`);
    seen.add(id);
    const name = typeof sc.name === 'string' ? sc.name.trim() : '';
    if (!name) errors.push(`${rn}: scena "${id}": scrivi un nome`);
    else if (name.length > MAX_SCENE_NAME) errors.push(`${rn}: scena "${id}": nome lungo al massimo ${MAX_SCENE_NAME} caratteri`);
  }
}

function checkSensor(errors, v, label) {
  if (v != null && !isEntity(v, 'sensor')) errors.push(`${label}: vuoto oppure un'entità sensor.`);
}

function validateV2(cfg, errors) {
  const o = cfg.outside;
  if (!isPlain(o)) errors.push('outside: deve essere un oggetto');
  else {
    checkSensor(errors, o.temperature, 'outside.temperature');
    checkSensor(errors, o.humidity, 'outside.humidity');
    const noSensors = o.temperature == null && o.humidity == null;
    if (typeof o.label !== 'string' || o.label.length > 40 || (!noSensors && o.label.trim() === '')) {
      errors.push("outside.label: testo di al massimo 40 caratteri, obbligatorio quando c'è un sensore esterno");
    }
  }
  const e = cfg.energy;
  if (!isPlain(e)) errors.push('energy: deve essere un oggetto');
  else {
    for (const k of ['totalPower', 'totalEnergy', 'garagePower', 'garageEnergy']) checkSensor(errors, e[k], `energy.${k}`);
    if (!Array.isArray(e.subMeters) || !e.subMeters.every((id) => isEntity(id, 'sensor'))) errors.push("energy.subMeters: deve essere un elenco di entità sensor.");
    else {
      if (e.subMeters.length > MAX_SUBMETERS) errors.push(`energy.subMeters: al massimo ${MAX_SUBMETERS} sotto-misuratori`);
      if (new Set(e.subMeters).size !== e.subMeters.length) errors.push('energy.subMeters: un sensore è ripetuto');
      for (const k of ['totalPower', 'garagePower']) {
        if (e[k] != null && e.subMeters.includes(e[k])) errors.push(`energy.subMeters: non può contenere energy.${k}`);
      }
    }
    if (!validLimitKw(e.limitKw)) errors.push('energy.limitKw: un numero da 0,5 a 30 con al massimo un decimale');
    if (!intIn(e.avgWeekdays, 1, 20)) errors.push('energy.avgWeekdays: un numero intero da 1 a 20');
  }
  const u = cfg.ui;
  if (!isPlain(u)) errors.push('ui: deve essere un oggetto');
  else {
    if (!intIn(u.undoSeconds, 3, 30)) errors.push('ui.undoSeconds: un numero intero da 3 a 30');
    if (!intIn(u.homeAfterSeconds, 15, 300)) errors.push('ui.homeAfterSeconds: un numero intero da 15 a 300');
    if (typeof u.showRain !== 'boolean') errors.push('ui.showRain: deve essere true o false');
  }
  const h = cfg.lightHold;
  if (!isPlain(h)) errors.push('lightHold: deve essere un oggetto');
  else {
    for (const [id, sec] of Object.entries(h)) {
      if (!isEntity(id) || !/^(light|switch)\./.test(id)) errors.push(`lightHold: "${id}" deve iniziare con light. o switch.`);
      if (!intIn(sec, 0, MAX_HOLD_SECONDS)) errors.push(`lightHold "${id}": un numero intero di secondi da 0 a ${MAX_HOLD_SECONDS}`);
    }
  }
  const p = cfg.presets;
  if (!isPlain(p)) { errors.push('presets: deve essere un oggetto'); return; }
  const ids = new Set();
  let total = 0;
  for (const [group, field, check, msg] of [
    ['whites', 'kelvin', (v) => intIn(v, 1500, 6500), 'deve essere un numero intero da 1500 a 6500'],
    ['colors', 'rgb', (v) => typeof v === 'string' && HEX.test(v), 'deve essere nel formato #rrggbb'],
  ]) {
    if (!Array.isArray(p[group])) { errors.push(`presets.${group}: deve essere un elenco`); continue; }
    p[group].forEach((it, i) => {
      const l = `presets.${group}[${i}]`;
      total += 1;
      if (!isPlain(it)) { errors.push(`${l}: deve essere un oggetto`); return; }
      if (typeof it.id !== 'string' || !PRESET_ID.test(it.id)) errors.push(`${l}: l'id può contenere solo a-z, 0-9 e _`);
      else if (ids.has(it.id)) errors.push(`${l}: id ripetuto "${it.id}"`);
      else ids.add(it.id);
      if (!isStr(it.name) || it.name.length > 24) errors.push(`${l}: il nome deve avere da 1 a 24 caratteri`);
      if (!check(it[field])) errors.push(`${l}: ${field} ${msg}`);
    });
  }
  if (total > MAX_PRESETS) errors.push(`presets: al massimo ${MAX_PRESETS} in tutto`);
}

export function validateConfig(cfg) {
  const errors = [];
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return ['la configurazione deve essere un oggetto'];
  for (const k of ['weather', 'leaveScript', 'arriveScript', 'residentiGroup']) {
    if (!isStr(cfg[k])) errors.push(`${k}: obbligatorio`);
  }
  for (const [k, d] of [['weather', 'weather'], ['leaveScript', 'script'], ['arriveScript', 'script'], ['residentiGroup', 'group']]) {
    if (isStr(cfg[k]) && !isEntity(cfg[k], d)) errors.push(`${k}: deve essere un'entità ${d}. valida`);
  }
  if (Array.isArray(cfg.presenceAutomations)) {
    for (const id of cfg.presenceAutomations) {
      if (isStr(id) && !isEntity(id, 'automation')) errors.push(`presenceAutomations: "${id}" deve essere un'entità automation. valida`);
    }
  }
  if (cfg.tabletIp != null && !IPV4.test(String(cfg.tabletIp))) errors.push('tabletIp: vuoto oppure un indirizzo IPv4 come 192.168.1.50');
  if (cfg.presenceAutomations !== undefined && !(Array.isArray(cfg.presenceAutomations) && cfg.presenceAutomations.every(isStr))) {
    errors.push('presenceAutomations: deve essere un elenco di entità');
  }
  if (!Array.isArray(cfg.rooms)) {
    errors.push('rooms: deve essere un elenco');
    return errors;
  }
  if (cfg.rooms.length > MAX_ROOMS) errors.push(`rooms: al massimo ${MAX_ROOMS} stanze (sono ${cfg.rooms.length})`);
  const seenNames = new Set();
  cfg.rooms.forEach((room, i) => {
    const label = `stanza n. ${i + 1}`;
    if (!room || typeof room !== 'object') { errors.push(`${label}: deve essere un oggetto`); return; }
    if (!isStr(room.name)) errors.push(`${label}: il nome è obbligatorio`);
    else {
      const key = room.name.trim().toLowerCase();
      if (seenNames.has(key)) errors.push(`${label}: nome stanza ripetuto "${room.name}"`);
      seenNames.add(key);
    }
    const rn = isStr(room.name) ? `stanza "${room.name}"` : label;
    checkSensor(errors, room.temperature ?? null, `${rn}: temperature`);
    checkSensor(errors, room.humidity ?? null, `${rn}: humidity`);
    if (room.lights !== undefined && !Array.isArray(room.lights)) { errors.push(`${rn}: lights deve essere un elenco`); }
    if (room.covers !== undefined && !Array.isArray(room.covers)) { errors.push(`${rn}: covers deve essere un elenco`); }
    for (const id of Array.isArray(room.lights) ? room.lights : []) {
      if (typeof id !== 'string' || !isEntity(id) || !/^(light|switch)\./.test(id)) errors.push(`${rn}: la luce "${id}" deve iniziare con light. o switch.`);
    }
    for (const id of Array.isArray(room.covers) ? room.covers : []) {
      if (typeof id !== 'string' || !isEntity(id, 'cover')) errors.push(`${rn}: la tapparella "${id}" deve iniziare con cover.`);
    }
    if (Array.isArray(room.covers) && room.covers.length > MAX_COVERS_PER_ROOM) {
      errors.push(`${rn}: al massimo una tapparella per stanza (sono ${room.covers.length})`);
    }
    checkScenes(errors, room.scenes, rn);
    if (room.offScript != null && (typeof room.offScript !== 'string' || !isEntity(room.offScript, 'script'))) {
      errors.push(`${rn}: "Spegni con" deve essere uno script (script.) oppure vuoto`);
    }
  });
  validateV2(cfg, errors);
  return errors;
}

const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

// An existing backup of the same file with identical bytes, so repeated restarts on the same bad file
// do not pile up copies.
function sameBackup(file) {
  const dir = path.dirname(file);
  const prefix = `${path.basename(file)}.invalid-`;
  let bytes;
  let names;
  try {
    bytes = fs.readFileSync(file);
    names = fs.readdirSync(dir).filter((n) => n.startsWith(prefix)).sort();
  } catch {
    return null;
  }
  for (const n of names) {
    const target = path.join(dir, n);
    try {
      if (fs.readFileSync(target).equals(bytes)) return target;
    } catch { /* unreadable backup: ignore */ }
  }
  return null;
}

// Copy an unusable config file aside before anything can overwrite it (ruling R23).
function backupInvalid(file, now) {
  const existing = sameBackup(file);
  if (existing) return existing;
  const base = `${file}.invalid-${stamp(now)}`;
  for (let n = 1; n < 100; n++) {
    const target = n === 1 ? base : `${base}-${n}`;
    try {
      fs.copyFileSync(file, target, fs.constants.COPYFILE_EXCL);
      return target;
    } catch (e) {
      if (e.code !== 'EEXIST') return null;
    }
  }
  return null;
}

// A valid tabletIp from the raw file: from the parsed value, or by regex over the text when it is not JSON.
function salvageTabletIp(raw, text) {
  if (raw !== undefined) return isPlain(raw) && typeof raw.tabletIp === 'string' && IPV4.test(raw.tabletIp) ? raw.tabletIp : null;
  const m = /"tabletIp"\s*:\s*"([^"]*)"/.exec(text);
  return m && IPV4.test(m[1]) ? m[1] : null;
}

// { config, error }: error is null, or { message, backup } when the file exists but cannot be used.
// Then the defaults are returned, keeping a valid tabletIp from the raw file so the lock-out holds.
export function loadConfigWithStatus(file, { now = new Date(), warn = console.warn } = {}) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    warn(`config: cannot read ${file} (${e.code ?? e.message}); using defaults`);
    const error = e.code === 'ENOENT' ? null : { message: `file non leggibile (${e.code ?? e.message})`, backup: null };
    return { config: defaultConfig(), error };
  }
  let raw;
  let message;
  try {
    raw = JSON.parse(text);
    const cfg = withDefaults(raw);
    const errors = validateConfig(cfg);
    if (!errors.length) return { config: cfg, error: null };
    message = errors.join('; ');
  } catch (e) {
    message = `JSON non valido (${e.message})`;
  }
  const backup = backupInvalid(file, now);
  const config = defaultConfig();
  const ip = salvageTabletIp(raw, text);
  if (ip) config.tabletIp = ip;
  warn(`config: cannot use ${file} (${message}); using defaults; backup: ${backup ?? 'copy failed'}`);
  return { config, error: { message, backup } };
}

export function loadConfig(file, opts) {
  return loadConfigWithStatus(file, opts).config;
}

export function saveConfig(file, cfg) {
  const errors = validateConfig(cfg);
  if (errors.length) throw new Error(`Configurazione non valida: ${errors.join('; ')}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n');
  fs.renameSync(tmp, file);
}
