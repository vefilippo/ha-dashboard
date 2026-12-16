import fs from 'node:fs';
import path from 'node:path';
import { defaultConfig } from './default-config.js';
import { renderErrors } from '../public/i18n.js';

// Validation errors are { code, params }: the browser words them from the language files
// ('errors.<code>'); logs and thrown errors word them in English (renderErrors with the server's English).
const E = (code, params = {}) => ({ code, params });
let english = null; // set by setServerEnglish(); without it errors render as their codes
export function setServerEnglish(tr) {
  english = tr;
}
const inEnglish = (errors) => renderErrors(errors, english ?? ((k) => k));
const LANG_CODE = /^[a-z]{2}$/;

const ENTITY_ID = /^[a-z_]+\.[a-z0-9_]+$/;
const isEntity = (v, domain) => typeof v === 'string' && ENTITY_ID.test(v) && (!domain || v.startsWith(`${domain}.`));
const OCTET = '(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const IPV4 = new RegExp(`^${OCTET}(\\.${OCTET}){3}$`);
const isStr = (v) => typeof v === 'string' && v.trim() !== '';

// rooms is never invented: a file without it is invalid, not silently emptied. language is filled by
// the legacy rule in withDefaults (a file saved before languages existed is Italian).
const NOT_FILLED = new Set(['rooms', 'language']);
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
  if (!('language' in out)) out.language = 'it';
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
function checkScenes(errors, scenes, rp) {
  if (scenes === undefined) return;
  if (!Array.isArray(scenes)) { errors.push(E('scene.list', rp)); return; }
  if (scenes.length > MAX_SCENES_PER_ROOM) errors.push(E('scene.tooMany', { ...rp, max: MAX_SCENES_PER_ROOM, count: scenes.length }));
  const seen = new Set();
  for (const sc of scenes) {
    const id = isPlain(sc) ? sc.entity : sc;
    if (!isPlain(sc) || typeof id !== 'string' || !isEntity(id) || !/^(script|scene)\./.test(id)) {
      errors.push(E('scene.invalid', { ...rp, value: String(id) }));
      continue;
    }
    if (seen.has(id)) errors.push(E('scene.repeated', { ...rp, value: id }));
    seen.add(id);
    const name = typeof sc.name === 'string' ? sc.name.trim() : '';
    if (!name) errors.push(E('scene.nameRequired', { ...rp, value: id }));
    else if (name.length > MAX_SCENE_NAME) errors.push(E('scene.nameTooLong', { ...rp, value: id, max: MAX_SCENE_NAME }));
  }
}

function checkSensor(errors, v, field, rp = null) {
  if (v != null && !isEntity(v, 'sensor')) errors.push(rp ? E('room.sensorInvalid', { ...rp, field }) : E('sensor.invalid', { field }));
}

function validateV2(cfg, errors) {
  const o = cfg.outside;
  if (!isPlain(o)) errors.push(E('config.notObject', { field: 'outside' }));
  else {
    checkSensor(errors, o.temperature, 'outside.temperature');
    checkSensor(errors, o.humidity, 'outside.humidity');
    const noSensors = o.temperature == null && o.humidity == null;
    if (typeof o.label !== 'string' || o.label.length > 40 || (!noSensors && o.label.trim() === '')) {
      errors.push(E('outside.label', { max: 40 }));
    }
  }
  const e = cfg.energy;
  if (!isPlain(e)) errors.push(E('config.notObject', { field: 'energy' }));
  else {
    for (const k of ['totalPower', 'totalEnergy', 'garagePower', 'garageEnergy']) checkSensor(errors, e[k], `energy.${k}`);
    if (!Array.isArray(e.subMeters) || !e.subMeters.every((id) => isEntity(id, 'sensor'))) errors.push(E('energy.subMetersList'));
    else {
      if (e.subMeters.length > MAX_SUBMETERS) errors.push(E('energy.subMetersTooMany', { max: MAX_SUBMETERS }));
      if (new Set(e.subMeters).size !== e.subMeters.length) errors.push(E('energy.subMetersRepeated'));
      for (const k of ['totalPower', 'garagePower']) {
        if (e[k] != null && e.subMeters.includes(e[k])) errors.push(E('energy.subMetersContains', { field: `energy.${k}` }));
      }
    }
    if (!validLimitKw(e.limitKw)) errors.push(E('energy.limitKw'));
    if (!intIn(e.avgWeekdays, 1, 20)) errors.push(E('energy.avgWeekdays'));
  }
  const u = cfg.ui;
  if (!isPlain(u)) errors.push(E('config.notObject', { field: 'ui' }));
  else {
    if (!intIn(u.undoSeconds, 3, 30)) errors.push(E('ui.undoSeconds'));
    if (!intIn(u.homeAfterSeconds, 15, 300)) errors.push(E('ui.homeAfterSeconds'));
    if (typeof u.showRain !== 'boolean') errors.push(E('ui.showRain'));
  }
  const h = cfg.lightHold;
  if (!isPlain(h)) errors.push(E('config.notObject', { field: 'lightHold' }));
  else {
    for (const [id, sec] of Object.entries(h)) {
      if (!isEntity(id) || !/^(light|switch)\./.test(id)) errors.push(E('lightHold.entity', { value: id }));
      if (!intIn(sec, 0, MAX_HOLD_SECONDS)) errors.push(E('lightHold.seconds', { value: id, max: MAX_HOLD_SECONDS }));
    }
  }
  const p = cfg.presets;
  if (!isPlain(p)) { errors.push(E('config.notObject', { field: 'presets' })); return; }
  const ids = new Set();
  let total = 0;
  for (const [group, field, check] of [
    ['whites', 'kelvin', (v) => intIn(v, 1500, 6500)],
    ['colors', 'rgb', (v) => typeof v === 'string' && HEX.test(v)],
  ]) {
    if (!Array.isArray(p[group])) { errors.push(E('preset.list', { group })); continue; }
    p[group].forEach((it, i) => {
      const l = { group, n: i + 1 };
      total += 1;
      if (!isPlain(it)) { errors.push(E('preset.notObject', l)); return; }
      if (typeof it.id !== 'string' || !PRESET_ID.test(it.id)) errors.push(E('preset.id', l));
      else if (ids.has(it.id)) errors.push(E('preset.idRepeated', { ...l, value: it.id }));
      else ids.add(it.id);
      if (!isStr(it.name) || it.name.length > 24) errors.push(E('preset.name', { ...l, max: 24 }));
      if (!check(it[field])) errors.push(E(`preset.${field}`, l));
    });
  }
  if (total > MAX_PRESETS) errors.push(E('preset.tooMany', { max: MAX_PRESETS }));
}

// languages: the available codes (the server passes them); without it any two-letter code passes.
export function validateConfig(cfg, { languages } = {}) {
  const errors = [];
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return [E('config.notObject', { field: 'config' })];
  if (cfg.language !== undefined) {
    const ok = typeof cfg.language === 'string' && LANG_CODE.test(cfg.language) && (!Array.isArray(languages) || languages.includes(cfg.language));
    if (!ok) errors.push(E('language.unknown', { value: String(cfg.language) }));
  }
  // Optional (an empty install has none): null, or an entity of the right domain.
  for (const [k, d] of [['weather', 'weather'], ['leaveScript', 'script'], ['arriveScript', 'script'], ['residentiGroup', 'group']]) {
    if (cfg[k] != null && !isEntity(cfg[k], d)) errors.push(E('entity.domain', { field: k, domain: d }));
  }
  if (Array.isArray(cfg.presenceAutomations)) {
    for (const id of cfg.presenceAutomations) {
      if (isStr(id) && !isEntity(id, 'automation')) errors.push(E('entity.domain', { field: 'presenceAutomations', domain: 'automation', value: id }));
    }
  }
  if (cfg.tabletIp != null && !IPV4.test(String(cfg.tabletIp))) errors.push(E('tabletIp.invalid'));
  if (cfg.presenceAutomations !== undefined && !(Array.isArray(cfg.presenceAutomations) && cfg.presenceAutomations.every(isStr))) {
    errors.push(E('entity.list', { field: 'presenceAutomations' }));
  }
  if (!Array.isArray(cfg.rooms)) {
    errors.push(E('room.list'));
    return errors;
  }
  if (cfg.rooms.length > MAX_ROOMS) errors.push(E('room.tooMany', { max: MAX_ROOMS, count: cfg.rooms.length }));
  const seenNames = new Set();
  cfg.rooms.forEach((room, i) => {
    const at = { room: i, n: i + 1 };
    if (!room || typeof room !== 'object') { errors.push(E('room.notObject', at)); return; }
    if (!isStr(room.name)) errors.push(E('room.nameRequired', at));
    else {
      const key = room.name.trim().toLowerCase();
      if (seenNames.has(key)) errors.push(E('room.nameRepeated', { ...at, name: room.name.trim() }));
      seenNames.add(key);
    }
    // Room errors name the room: its name, or its number when it has none.
    const rn = { ...at, name: isStr(room.name) ? room.name.trim() : String(i + 1) };
    checkSensor(errors, room.temperature ?? null, 'temperature', rn);
    checkSensor(errors, room.humidity ?? null, 'humidity', rn);
    if (room.lights !== undefined && !Array.isArray(room.lights)) { errors.push(E('room.lightsList', rn)); }
    if (room.covers !== undefined && !Array.isArray(room.covers)) { errors.push(E('room.coversList', rn)); }
    for (const id of Array.isArray(room.lights) ? room.lights : []) {
      if (typeof id !== 'string' || !isEntity(id) || !/^(light|switch)\./.test(id)) errors.push(E('room.lightInvalid', { ...rn, value: String(id) }));
    }
    for (const id of Array.isArray(room.covers) ? room.covers : []) {
      if (typeof id !== 'string' || !isEntity(id, 'cover')) errors.push(E('room.coverInvalid', { ...rn, value: String(id) }));
    }
    if (Array.isArray(room.covers) && room.covers.length > MAX_COVERS_PER_ROOM) {
      errors.push(E('room.coversTooMany', { ...rn, max: MAX_COVERS_PER_ROOM, count: room.covers.length }));
    }
    checkScenes(errors, room.scenes, rn);
    if (room.offScript != null && (typeof room.offScript !== 'string' || !isEntity(room.offScript, 'script'))) {
      errors.push(E('room.offScriptInvalid', rn));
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

// A usable language from the raw file (parsed, or by regex over text that is not JSON); null when none.
function salvageLanguage(raw, text, languages) {
  const ok = (v) => typeof v === 'string' && LANG_CODE.test(v) && (!Array.isArray(languages) || languages.includes(v));
  if (raw !== undefined) return isPlain(raw) && ok(raw.language) ? raw.language : null;
  const m = /"language"\s*:\s*"([^"]*)"/.exec(text);
  return m && ok(m[1]) ? m[1] : null;
}

// { config, error }: error is null, or { errors: [{code, params}], backup } when the file exists but cannot
// be used. Then the defaults are returned, keeping a valid tabletIp from the raw file so the lock-out holds,
// and its language (else Italian: an existing file predates the language setting or was Italian).
// languages: the available language codes (see validateConfig).
export function loadConfigWithStatus(file, { now = new Date(), warn = console.warn, languages } = {}) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    warn(`config: cannot read ${file} (${e.code ?? e.message}); using defaults`);
    if (e.code === 'ENOENT') return { config: defaultConfig(), error: null };
    const config = defaultConfig();
    config.language = 'it';
    return { config, error: { errors: [E('config.unreadable', { reason: String(e.code ?? e.message) })], backup: null } };
  }
  let raw;
  let errors;
  try {
    raw = JSON.parse(text);
    const cfg = withDefaults(raw);
    // A saved language this build no longer has (a contributed file removed): English, keeping the rest
    // of the config. Only a save insists on an available language.
    if (Array.isArray(languages) && typeof cfg?.language === 'string' && LANG_CODE.test(cfg.language) && !languages.includes(cfg.language)) {
      warn(`config: language "${cfg.language}" is not available; using English`);
      cfg.language = 'en';
    }
    errors = validateConfig(cfg, { languages });
    if (!errors.length) return { config: cfg, error: null };
  } catch (e) {
    raw = undefined;
    errors = [E('config.invalidJson', { reason: e.message })];
  }
  const backup = backupInvalid(file, now);
  const config = defaultConfig();
  const ip = salvageTabletIp(raw, text);
  if (ip) config.tabletIp = ip;
  config.language = salvageLanguage(raw, text, languages) ?? 'it';
  warn(`config: cannot use ${file} (${inEnglish(errors)}); using defaults; backup: ${backup ?? 'copy failed'}`);
  return { config, error: { errors, backup } };
}

export function loadConfig(file, opts) {
  return loadConfigWithStatus(file, opts).config;
}

export function saveConfig(file, cfg, { languages } = {}) {
  const errors = validateConfig(cfg, { languages });
  if (errors.length) throw Object.assign(new Error(`Invalid configuration: ${inEnglish(errors)}`), { errors });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n');
  fs.renameSync(tmp, file);
}
