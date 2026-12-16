// Dev-only fake Home Assistant WebSocket API for trying the panel without a real HA.
// Speaks auth / get_states / subscribe_events / call_service, seeds every entity of the
// default config and applies light/switch/cover/automation/script calls (emitting state_changed).
// Also seeds sensor.fake_* power/energy/temperature/humidity sensors (power drifts slowly, energy
// accumulates) and answers the recorder statistics commands with deterministic synthetic data.
import { WebSocketServer } from 'ws';
import { defaultConfig } from '../solution/src/default-config.js';

const COVER_TRAVEL_MS = 4000;
const COVER_STEP_MS = 500;
const SENSOR_TICK_MS = 5000;
const HOUR = 3600_000;
const MIN5 = 300_000;

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_');

// Entity ids of the fake sensors (also used by tools/dev.js to build the dev config).
export const FAKE_SENSORS = {
  totalPower: 'sensor.fake_total_power',
  garagePower: 'sensor.fake_garage_power',
  totalEnergy: 'sensor.fake_total_energy',
  garageEnergy: 'sensor.fake_garage_energy',
  subMeters: ['sensor.fake_lavatrice_power', 'sensor.fake_forno_power', 'sensor.fake_studio_power'],
  outside: { temperature: 'sensor.fake_outside_temperature', humidity: 'sensor.fake_outside_humidity' },
  room: (name) => ({ temperature: `sensor.fake_temperature_${slug(name)}`, humidity: `sensor.fake_humidity_${slug(name)}` }),
};

// Sala's dev scenes (also used by tools/dev.js): two scripts and one scene.
export const FAKE_SCENES = [
  { entity: 'script.sala_soft', name: 'Soft' },
  { entity: 'script.sala_cena', name: 'Cena' },
  { entity: 'scene.sala_film', name: 'Film' },
];
const SCENE_PCT = { 'script.sala_soft': 75, 'script.sala_cena': 45, 'scene.sala_film': 15 };

// Deterministic pseudo-random in [0, 1) from an integer seed (mulberry32 step).
export function seeded(n) {
  let t = (Math.imul(Math.floor(n) | 0, 0x9e3779b1) + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const ROOM_BASE_TEMP = { ingresso: 19.5, sala: 21.5, cucina: 21, studio: 22, camera: 19, bagno: 22.5, disimpegno: 20, terrazza: 8 };

// Synthetic kWh used in the hour starting at `hourStartMs` (same hour of the same weekday
// differs only by the seeded jitter, so averages are stable between requests).
export function hourEnergyKwh(hourStartMs, scale = 1) {
  const h = new Date(hourStartMs).getHours();
  const profile = h < 6 ? 0.25 : h < 9 ? 0.6 : h < 17 ? 0.45 : h < 23 ? 1.1 : 0.4;
  return Math.round((profile * (0.8 + 0.4 * seeded(hourStartMs / HOUR)) * scale) * 1000) / 1000;
}

// Synthetic mean of a sensor over the bucket starting at `startMs`.
export function bucketMean(kind, entityId, startMs) {
  const d = new Date(startMs);
  const hod = d.getHours() + d.getMinutes() / 60;
  const jitter = seeded(startMs / MIN5 + entityId.length * 7) - 0.5;
  if (kind === 'temperature') {
    const room = entityId.replace('sensor.fake_temperature_', '');
    const base = entityId.includes('outside') ? 2 : (ROOM_BASE_TEMP[room] ?? 20);
    const amp = entityId.includes('outside') || room === 'terrazza' ? 4 : 1;
    return Math.round((base + amp * Math.sin(((hod - 9) / 24) * 2 * Math.PI) + jitter * 0.4) * 10) / 10;
  }
  if (kind === 'humidity') return Math.round(52 + 8 * Math.sin(((hod - 3) / 24) * 2 * Math.PI) + jitter * 3);
  if (kind === 'power') {
    const w = entityId.includes('garage') ? 250 : 900 + 700 * Math.sin(((hod - 6) / 24) * 2 * Math.PI);
    return Math.round(w * (1 + jitter * 0.3));
  }
  return 0;
}

const MAX_RANGE_MS = { hour: 400 * 24 * HOUR, '5minute': 31 * 24 * HOUR };

// Entity ids the fake recorder has data for.
export const KNOWN_STATISTIC_IDS = new Set([
  FAKE_SENSORS.totalPower, FAKE_SENSORS.garagePower, FAKE_SENSORS.totalEnergy, FAKE_SENSORS.garageEnergy,
  ...FAKE_SENSORS.subMeters, FAKE_SENSORS.outside.temperature, FAKE_SENSORS.outside.humidity,
  ...Object.keys(ROOM_BASE_TEMP).flatMap((r) => [`sensor.fake_temperature_${r}`, `sensor.fake_humidity_${r}`]),
]);
const isKnown = (id) => typeof id === 'string' && KNOWN_STATISTIC_IDS.has(id);

const kwhFactor = (unit) => ({ Wh: 1000, kWh: 1, MWh: 0.001 }[unit] ?? 1);

// Pure answer to recorder/statistic_during_period (the summed change over [start, end]).
export function statisticDuringPeriod(msg) {
  if (!isKnown(msg.statistic_id)) return { change: null };
  const from = Date.parse(msg.fixed_period?.start_time);
  const to = Date.parse(msg.fixed_period?.end_time);
  if (!(to > from)) return { change: 0 };
  if (msg.types && !msg.types.includes('change')) return {};
  const scale = (msg.statistic_id.includes('garage') ? 0.2 : 1) * kwhFactor(msg.units?.energy);
  let sum = 0;
  for (let h = Math.floor(from / HOUR) * HOUR; h < to; h += HOUR) {
    const overlap = (Math.min(to, h + HOUR) - Math.max(from, h)) / HOUR;
    sum += hourEnergyKwh(h, scale) * overlap;
  }
  return { change: Math.round(sum * 1000) / 1000 };
}

// Pure answer to recorder/statistics_during_period. `kindOf(id)` gives the sensor's device_class.
export function statisticsDuringPeriod(msg, kindOf = () => 'energy') {
  const from = Date.parse(msg.start_time);
  const to = Date.parse(msg.end_time);
  const period = msg.period === '5minute' ? '5minute' : 'hour';
  const step = period === '5minute' ? MIN5 : HOUR;
  if (!Array.isArray(msg.statistic_ids) || !msg.statistic_ids.every((id) => typeof id === 'string')) throw new Error('statistic_ids must be an array of strings');
  if (to - from > MAX_RANGE_MS[period]) throw new Error(`range too large for period ${period}`);
  const out = {};
  for (const id of msg.statistic_ids) {
    if (!isKnown(id)) continue;
    const kind = kindOf(id);
    const rows = [];
    if (to > from) {
      for (let s = Math.floor(from / step) * step; s < to; s += step) {
        const row = { start: s, end: s + step };
        if (msg.types?.includes('mean')) row.mean = bucketMean(kind, id, s);
        if (msg.types?.includes('change')) {
          row.change = hourEnergyKwh(Math.floor(s / HOUR) * HOUR, (id.includes('garage') ? 0.2 : 1) * kwhFactor(msg.units?.energy)) * (step / HOUR);
        }
        rows.push(row);
      }
    }
    out[id] = rows;
  }
  return out;
}

function seedSensors(put, config) {
  const sensor = (id, state, unit, deviceClass, extra = {}) => put(id, String(state), { friendly_name: id.split('.')[1], unit_of_measurement: unit, device_class: deviceClass, ...extra });
  const energy = { state_class: 'total_increasing' };
  sensor(FAKE_SENSORS.totalPower, 3600, 'W', 'power', { state_class: 'measurement' });
  sensor(FAKE_SENSORS.garagePower, 250, 'W', 'power', { state_class: 'measurement' });
  sensor(FAKE_SENSORS.totalEnergy, 1234.5, 'kWh', 'energy', energy);
  sensor(FAKE_SENSORS.garageEnergy, 210.2, 'kWh', 'energy', energy);
  const subNames = ['Lavatrice', 'Forno', 'Studio']; // readable names for the Energia list
  FAKE_SENSORS.subMeters.forEach((id, i) => sensor(id, 0, 'W', 'power', { state_class: 'measurement', friendly_name: subNames[i] }));
  const now = Date.now();
  const names = [...config.rooms.map((r) => r.name)];
  for (const name of names) {
    const ids = FAKE_SENSORS.room(name);
    sensor(ids.temperature, bucketMean('temperature', ids.temperature, now), '°C', 'temperature', { state_class: 'measurement' });
    sensor(ids.humidity, bucketMean('humidity', ids.humidity, now), '%', 'humidity', { state_class: 'measurement' });
  }
  sensor(FAKE_SENSORS.outside.temperature, bucketMean('temperature', FAKE_SENSORS.outside.temperature, now), '°C', 'temperature', { state_class: 'measurement' });
  sensor(FAKE_SENSORS.outside.humidity, bucketMean('humidity', FAKE_SENSORS.outside.humidity, now), '%', 'humidity', { state_class: 'measurement' });
}

function seedStates(config, extraResidents = false) {
  const states = new Map();
  const put = (entity_id, state, attributes = {}) => {
    const now = new Date().toISOString();
    states.set(entity_id, { entity_id, state, attributes, last_changed: now, last_updated: now, context: { id: 'seed' } });
  };
  const onLights = new Set(['light.luci_sala', 'light.sala_rgb', 'light.sala_ct', 'light.switch_7_lightbulb', 'light.scrivania', 'light.switch_6_lightbulb']);
  const openCovers = new Set(['cover.rolling_shutter_switch_4_window_covering', 'cover.studio_tapparelle_studio']);
  const lightAttrs = (id, on) => {
    if (id === 'light.sala_rgb') return { supported_color_modes: ['rgb'], color_mode: 'rgb', rgb_color: [243, 180, 137], ...(on ? { brightness: 200 } : {}) };
    if (id === 'light.sala_ct' || id === 'light.scrivania') return { supported_color_modes: ['color_temp'], color_mode: 'color_temp', color_temp_kelvin: 3000, min_color_temp_kelvin: 2000, max_color_temp_kelvin: 6500, ...(on ? { brightness: 180 } : {}) };
    if (id === 'light.luci_sala') return { supported_color_modes: ['color_temp', 'rgb'], color_mode: 'rgb', rgb_color: [243, 180, 137], entity_id: ['light.sala_rgb', 'light.sala_ct'], ...(on ? { brightness: 190 } : {}) };
    return { supported_color_modes: ['onoff'], color_mode: 'onoff' };
  };
  for (const room of config.rooms) {
    for (const id of room.lights) put(id, onLights.has(id) ? 'on' : 'off', { friendly_name: `${room.name} ${id.split('.')[1]}`, ...lightAttrs(id, onLights.has(id)) });
    for (const id of room.covers) {
      const open = openCovers.has(id);
      put(id, open ? 'open' : 'closed', { friendly_name: `Tapparella ${room.name}`, device_class: 'shutter', current_position: open ? 100 : 0 });
    }
  }
  for (const id of ['light.sala_rgb', 'light.sala_ct']) put(id, 'on', { friendly_name: id.split('.')[1], ...lightAttrs(id, true) });
  put('person.marco', 'home', { friendly_name: 'Marco' });
  const members = ['person.marco'];
  if (extraResidents) {
    put('person.anna', 'not_home', { friendly_name: 'Anna' });
    members.push('person.anna');
  }
  put(config.residentiGroup, 'home', { friendly_name: 'Residenti', entity_id: members });
  seedSensors(put, config);
  for (const id of config.presenceAutomations) put(id, 'on', { friendly_name: id.split('.')[1] });
  put(config.leaveScript, 'off', { friendly_name: 'Esci' });
  put(config.arriveScript, 'off', { friendly_name: 'Rientra' });
  for (const sc of FAKE_SCENES) put(sc.entity, sc.entity.startsWith('scene.') ? 'unknown' : 'off', { friendly_name: `Sala ${sc.name}` });
  put(config.weather, 'partlycloudy', { friendly_name: 'Forecast Home', temperature: -0.2, temperature_unit: '°C' });
  return states;
}

// silentCovers: covers report only the final open/closed state (no opening/closing, no positions
// while travelling), like some real shutter integrations.
// extraResidents: a second, away resident (person.anna) in the Residenti group.
export function startFakeHa({ port = 0, config = defaultConfig(), logger = console, silentCovers = false, extraResidents = false } = {}) {
  const states = seedStates(config, extraResidents);
  const wss = new WebSocketServer({ port });
  const subscribers = new Set();

  function setState(entityId, state, attrs) {
    const old = states.get(entityId) ?? null;
    const now = new Date().toISOString();
    const next = {
      entity_id: entityId, state, attributes: { ...(old?.attributes ?? {}), ...(attrs ?? {}) },
      last_changed: now, last_updated: now, context: { id: String(Date.now()) },
    };
    states.set(entityId, next);
    const event = { event_type: 'state_changed', data: { entity_id: entityId, old_state: old, new_state: next } };
    for (const { ws, id } of subscribers) {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ id, type: 'event', event }));
    }
  }

  const coverTimers = new Map();
  const exactPos = new Map(); // unrounded position while a cover travels
  function stopCover(id) {
    clearInterval(coverTimers.get(id));
    coverTimers.delete(id);
    const exact = exactPos.get(id);
    exactPos.delete(id);
    return exact;
  }
  // Moves a cover to `target` position (0..100) over COVER_TRAVEL_MS, publishing current_position.
  function moveCoverTo(id, target) {
    stopCover(id);
    const pos = () => exactPos.get(id) ?? Number(states.get(id)?.attributes?.current_position ?? 0);
    if (pos() === target) return;
    const opening = target > pos();
    const stepSize = (100 * COVER_STEP_MS) / COVER_TRAVEL_MS;
    if (!silentCovers) setState(id, opening ? 'opening' : 'closing');
    const timer = setInterval(() => {
      const next = opening ? Math.min(target, pos() + stepSize) : Math.max(target, pos() - stepSize);
      exactPos.set(id, next);
      if (next === target) {
        stopCover(id);
        setState(id, target === 0 ? 'closed' : 'open', { current_position: target });
      } else if (!silentCovers) {
        setState(id, opening ? 'opening' : 'closing', { current_position: Math.round(next) });
      }
    }, COVER_STEP_MS);
    timer.unref?.();
    coverTimers.set(id, timer);
  }
  function moveCover(id, target) {
    moveCoverTo(id, target === 'open' ? 100 : 0);
  }

  function setPerson(state) {
    setState('person.marco', state);
    setState(config.residentiGroup, state);
  }

  // Applies a light turn_on's data (brightness, colour) and mirrors group attributes onto members.
  function lightOn(id, data = {}) {
    const attrs = {};
    if (data.brightness_pct != null) attrs.brightness = Math.round((Number(data.brightness_pct) / 100) * 255);
    else if (data.brightness != null) attrs.brightness = Number(data.brightness);
    if (data.rgb_color) Object.assign(attrs, { rgb_color: data.rgb_color, color_mode: 'rgb', color_temp_kelvin: null });
    if (data.color_temp_kelvin) Object.assign(attrs, { color_temp_kelvin: data.color_temp_kelvin, color_mode: 'color_temp', rgb_color: null });
    const members = states.get(id)?.attributes?.entity_id;
    setState(id, 'on', attrs);
    if (Array.isArray(members)) for (const m of members) if (states.has(m)) lightOn(m, data);
  }
  function lightOff(id) {
    setState(id, 'off');
    const members = states.get(id)?.attributes?.entity_id;
    if (Array.isArray(members)) for (const m of members) if (states.has(m)) lightOff(m);
  }

  // Slowly drifting power (total + garage cross the 2.5 to 4.8 kW tiers over a few minutes),
  // sub-meters that switch on and off, energy counters that integrate the power.
  // holdPower({ total, garage, lavatrice, forno, studio }) pins those watts (browser checks of the
  // Energia tiers); holdPower(null) resumes the drift.
  let held = null;
  const tickSensors = () => {
    const t = Date.now();
    const h = held || {};
    const total = h.total ?? Math.round(3650 + 1150 * Math.sin(t / 38_000) + 40 * Math.sin(t / 3100));
    const garage = h.garage ?? Math.round(260 + 90 * Math.sin(t / 61_000 + 1));
    const lav = h.lavatrice ?? (Math.floor(t / 90_000) % 3 === 0 ? 480 + Math.round(40 * seeded(t / 5000)) : 2);
    const forno = h.forno ?? (Math.floor(t / 120_000) % 4 === 1 ? 1800 : 0);
    const studio = h.studio ?? 120 + Math.round(30 * seeded(t / 7000));
    setState(FAKE_SENSORS.totalPower, String(total));
    setState(FAKE_SENSORS.garagePower, String(garage));
    const [a, b, c] = FAKE_SENSORS.subMeters;
    setState(a, String(lav));
    setState(b, String(forno));
    setState(c, String(studio));
    const dtH = SENSOR_TICK_MS / HOUR;
    for (const [id, w] of [[FAKE_SENSORS.totalEnergy, total], [FAKE_SENSORS.garageEnergy, garage]]) {
      setState(id, (Number(states.get(id).state) + (w / 1000) * dtH).toFixed(3));
    }
  };
  const sensorTimer = setInterval(tickSensors, SENSOR_TICK_MS);
  sensorTimer.unref?.();
  tickSensors();

  const lightIds = () => config.rooms.flatMap((r) => r.lights);
  const coverIds = () => config.rooms.flatMap((r) => r.covers);

  function runScript(id) {
    setState(id, 'on', { last_triggered: new Date().toISOString() });
    if (SCENE_PCT[id] != null) lightOn('light.luci_sala', { brightness_pct: SCENE_PCT[id] });
    if (id === config.leaveScript) {
      for (const l of lightIds()) if (states.get(l)?.state === 'on') lightOff(l);
      for (const c of coverIds()) moveCover(c, 'closed');
      setTimeout(() => setPerson('not_home'), 2000);
    } else if (id === config.arriveScript) {
      for (const c of coverIds()) moveCover(c, 'open');
      setState('light.switch_2_lightbulb', 'on');
      setTimeout(() => setPerson('home'), 2000);
    }
    setTimeout(() => setState(id, 'off'), 500);
  }

  function callService(msg) {
    const { domain, service } = msg;
    const ids = [msg.target?.entity_id ?? msg.service_data?.entity_id ?? []].flat();
    if (domain === 'weather' && service === 'get_forecasts') {
      const response = {};
      for (const id of ids) {
        response[id] = {
          forecast: [{ datetime: new Date().toISOString(), condition: 'partlycloudy', temperature: 6, templow: -1, precipitation: 1.2, precipitation_probability: 10 }],
        };
      }
      return { context: { id: 'x' }, response };
    }
    for (const id of ids) {
      if (!states.has(id)) throw new Error(`Entity ${id} not found`);
      if (domain === 'light' && (service === 'turn_on' || service === 'turn_off' || service === 'toggle')) {
        const on = service === 'toggle' ? states.get(id).state !== 'on' : service === 'turn_on';
        if (on) lightOn(id, { ...msg.service_data, ...msg.data });
        else lightOff(id);
      } else if (domain === 'light' || domain === 'switch' || domain === 'automation') {
        if (service === 'turn_on') setState(id, 'on');
        else if (service === 'turn_off') setState(id, 'off');
        else if (service === 'toggle') setState(id, states.get(id).state === 'on' ? 'off' : 'on');
        else throw new Error(`Service ${domain}.${service} not found`);
      } else if (domain === 'cover') {
        if (service === 'open_cover') moveCover(id, 'open');
        else if (service === 'close_cover') moveCover(id, 'closed');
        else if (service === 'stop_cover') {
          const exact = stopCover(id);
          const pos = Math.round(exact ?? Number(states.get(id).attributes.current_position ?? 0));
          setState(id, pos === 0 ? 'closed' : 'open', { current_position: pos });
        } else if (service === 'set_cover_position') {
          const position = (msg.service_data ?? msg.data ?? {}).position;
          if (typeof position !== 'number' || !Number.isFinite(position)) throw new Error('set_cover_position needs a numeric position');
          moveCoverTo(id, Math.min(100, Math.max(0, position)));
        }
        else throw new Error(`Service ${domain}.${service} not found`);
      } else if (domain === 'script' && (service === 'turn_on' || service === id.split('.')[1])) {
        runScript(id);
      } else if (domain === 'scene' && service === 'turn_on') {
        setState(id, new Date().toISOString());
        if (SCENE_PCT[id] != null) lightOn('light.luci_sala', { brightness_pct: SCENE_PCT[id] });
      } else {
        throw new Error(`Service ${domain}.${service} not found`);
      }
    }
    return { context: { id: 'x' } };
  }

  wss.on('connection', (ws) => {
    let authed = false;
    ws.send(JSON.stringify({ type: 'auth_required', ha_version: '2026.12.0' }));
    ws.on('close', () => { for (const s of subscribers) if (s.ws === ws) subscribers.delete(s); });
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (!authed) {
        if (msg.type === 'auth' && msg.access_token) {
          authed = true;
          ws.send(JSON.stringify({ type: 'auth_ok', ha_version: '2026.12.0' }));
        } else {
          ws.send(JSON.stringify({ type: 'auth_invalid', message: 'Invalid access token' }));
          ws.close();
        }
        return;
      }
      const reply = (success, payload) => ws.send(JSON.stringify(
        success ? { id: msg.id, type: 'result', success: true, result: payload ?? null }
          : { id: msg.id, type: 'result', success: false, error: { code: 'service_error', message: payload } },
      ));
      switch (msg.type) {
        case 'ping': return ws.send(JSON.stringify({ id: msg.id, type: 'pong' })); // ha-client liveness check
        case 'get_states': return reply(true, [...states.values()]);
        case 'subscribe_events':
          subscribers.add({ ws, id: msg.id });
          return reply(true, null);
        case 'call_service':
          try { return reply(true, callService(msg)); } catch (e) {
            logger.warn?.(`[fake-ha] ${e.message}`);
            return reply(false, e.message);
          }
        case 'recorder/statistic_during_period':
          try { return reply(true, statisticDuringPeriod(msg)); } catch (e) { return reply(false, e.message); }
        case 'recorder/statistics_during_period':
          try {
            return reply(true, statisticsDuringPeriod(msg, (id) => states.get(id)?.attributes?.device_class ?? 'energy'));
          } catch (e) { return reply(false, e.message); }
        default:
          return reply(false, `unknown command ${msg.type}`);
      }
    });
  });

  return new Promise((resolve) => {
    wss.on('listening', () => resolve({
      port: wss.address().port,
      states,
      setState,
      holdPower: (values) => {
        held = values ? { ...values } : null;
        tickSensors();
      },
      close: () => new Promise((r) => {
        clearInterval(sensorTimer);
        for (const id of [...coverTimers.keys()]) stopCover(id);
        for (const c of wss.clients) c.terminate();
        wss.close(() => r());
      }),
    }));
  });
}
