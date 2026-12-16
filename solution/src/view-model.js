// Pure projection of cached Home Assistant states into the compact View the panel renders.

const RGB_MODES = ['hs', 'rgb', 'rgbw', 'rgbww', 'xy'];

function isAvailable(state) {
  return Boolean(state) && state.state !== 'unavailable' && state.state !== 'unknown';
}

function num(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n || 0 : null;
}

function sensorNum(statesById, id) {
  if (!id) return null;
  const s = statesById[id];
  return isAvailable(s) ? num(s.state) : null;
}

const POWER_UNITS = { W: 1, kW: 1000, MW: 1e6, mW: 0.001 };

// Power reading in watts, scaled by unit_of_measurement (unknown or missing unit = W).
function powerW(statesById, id) {
  const raw = sensorNum(statesById, id);
  if (raw === null) return null;
  const unit = statesById[id].attributes?.unit_of_measurement;
  const factor = typeof unit === 'string' ? (Object.hasOwn(POWER_UNITS, unit.trim()) ? POWER_UNITS[unit.trim()] : 1) : 1;
  const w = raw * factor;
  return Number.isFinite(w) ? Math.round(w) || 0 : null;
}

const hex2 = (n) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0').toUpperCase();

// Tanner-Helland blackbody approximation, softened 50 % towards white so the
// result is a pleasant UI tint (2700 K gives roughly #FFD3AB).
export function kelvinToHex(k) {
  const kelvin = num(k);
  if (kelvin === null) return null;
  const t = Math.min(40000, Math.max(1000, kelvin)) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592;
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492;
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const soft = (c) => Math.min(255, Math.max(0, c)) * 0.5 + 127.5;
  return `#${hex2(soft(r))}${hex2(soft(g))}${hex2(soft(b))}`;
}

function rgbToHex(rgb) {
  if (!Array.isArray(rgb) || rgb.length < 3) return null;
  const parts = rgb.slice(0, 3).map(num);
  if (parts.some((p) => p === null)) return null;
  return `#${parts.map(hex2).join('')}`;
}

const MEMBER_ID = /^(light|switch)\.[a-z0-9_]+$/;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function hexToRgb(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex ?? '');
  return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null;
}

function matchWhite(presets, kelvin) {
  let best = null;
  for (const w of presets?.whites ?? []) {
    const d = Math.abs(w.kelvin - kelvin);
    if (d <= 150 && (best === null || d < best.d)) best = { id: w.id, d };
  }
  return best?.id ?? null;
}

function matchColor(presets, rgb) {
  let best = null;
  for (const c of presets?.colors ?? []) {
    const p = hexToRgb(c.rgb);
    if (!p) continue;
    const d = Math.max(...p.map((v, i) => Math.abs(v - rgb[i])));
    if (d <= 12 && (best === null || d < best.d)) best = { id: c.id, d };
  }
  return best?.id ?? null;
}

function buildLight(entityId, s, presets) {
  const available = isAvailable(s);
  const attrs = s?.attributes ?? {};
  const on = available && s.state === 'on';
  const modes = Array.isArray(attrs.supported_color_modes) ? attrs.supported_color_modes : [];
  const dimmable = !entityId.startsWith('switch.') && modes.some((m) => m !== 'onoff');
  const colorMode = modes.some((m) => RGB_MODES.includes(m)) ? 'rgb' : modes.includes('color_temp') ? 'ct' : null;
  const bri = num(attrs.brightness);
  const brightness = on && dimmable && bri !== null ? clamp(Math.round((bri / 255) * 100), 1, 100) : null;
  let color = null;
  let kelvin = null;
  let preset = null;
  if (on && colorMode) {
    const k = num(attrs.color_temp_kelvin);
    const rgb = Array.isArray(attrs.rgb_color) && attrs.rgb_color.length >= 3 ? attrs.rgb_color.slice(0, 3).map(num) : null;
    const rgbOk = rgb !== null && rgb.every((v) => v !== null);
    const ct = attrs.color_mode === 'color_temp' || (colorMode === 'ct' && !attrs.color_mode);
    if (ct || !rgbOk) {
      if (k !== null) {
        kelvin = k;
        color = kelvinToHex(k);
        preset = matchWhite(presets, k);
      } else if (rgbOk) {
        color = rgbToHex(rgb);
      }
    } else {
      color = rgbToHex(rgb);
      preset = matchColor(presets, rgb);
    }
  }
  const name = typeof attrs.friendly_name === 'string' && attrs.friendly_name ? attrs.friendly_name : entityId;
  return { entityId, name, on, available, brightness, dimmable, colorMode, color, kelvin, preset };
}

function expandLights(room, statesById, presets) {
  const out = [];
  const seen = new Set();
  const push = (id, s) => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push(buildLight(id, s, presets));
  };
  for (const id of room.lights) {
    const s = statesById[id];
    const members = s?.attributes?.entity_id;
    if (Array.isArray(members)) {
      for (const m of members) if (typeof m === 'string' && MEMBER_ID.test(m)) push(m, statesById[m]);
    } else {
      push(id, s);
    }
  }
  return out;
}

function buildCover(entityId, s) {
  if (!isAvailable(s)) return { entityId, state: 'unavailable', position: null };
  const rawPos = num(s.attributes?.current_position);
  const position = rawPos === null ? null : Math.min(100, Math.max(0, rawPos));
  let state = s.state;
  if (!['open', 'closed', 'opening', 'closing'].includes(state)) state = 'unavailable';
  if (state === 'open' && position !== null && position >= 5 && position <= 95) state = 'partial';
  return { entityId, state, position };
}

function buildRoom(room, statesById, presets) {
  const lights = expandLights(room, statesById, presets);
  const lit = lights.filter((l) => l.on);
  const dimLit = lit.filter((l) => l.dimmable && l.brightness !== null);
  const brightness = dimLit.length ? Math.round(dimLit.reduce((a, l) => a + l.brightness, 0) / dimLit.length) : null;
  const dimmable = lights.some((l) => l.dimmable);
  const hasClimate = Boolean(room.temperature || room.humidity);
  return {
    name: room.name,
    on: lit.length > 0,
    available: lights.some((l) => l.available),
    onCount: lit.length,
    lightCount: lights.length,
    brightness,
    dimmable,
    adjustable: lights.length > 1 || dimmable,
    color: lit.find((l) => l.color)?.color ?? null,
    lights,
    covers: room.covers.map((id) => buildCover(id, statesById[id])),
    scenes: (room.scenes ?? []).map((sc, i) => ({ entity: sc.entity, name: sc.name, default: i === 0 })),
    offScript: room.offScript ?? null, // run instead of a plain turn_off (lights that must go off in order)
    scene: null, // the lit scene, set by the server's scene memory
    climate: hasClimate
      ? { temp: sensorNum(statesById, room.temperature), humidity: sensorNum(statesById, room.humidity) }
      : null,
  };
}

function presenceOf(config, statesById) {
  // No Residenti group configured (an empty install): presence cannot be known.
  if (!config.residentiGroup) return { presence: 'unset', homeCount: 0, residentName: null, residents: [] };
  const group = statesById[config.residentiGroup];
  const members = isAvailable(group) ? group.attributes?.entity_id : null;
  if (!Array.isArray(members)) return { presence: 'unknown', homeCount: 0, residentName: null, residents: [] };
  // Every member in group order; anything but "home" (away, unavailable, missing) reads as away.
  const residents = members.map((id) => {
    const fn = statesById[id]?.attributes?.friendly_name;
    return { name: typeof fn === 'string' && fn ? fn : String(id), home: statesById[id]?.state === 'home' };
  });
  const home = members.filter((id) => statesById[id]?.state === 'home');
  const homeCount = home.length;
  let presence = 'arrive';
  let residentName = null;
  if (homeCount >= 2) presence = 'others';
  else if (homeCount === 1) {
    presence = 'leave';
    const fn = statesById[home[0]]?.attributes?.friendly_name;
    residentName = typeof fn === 'string' && fn ? fn : null;
  }
  return { presence, homeCount, residentName, residents };
}

function buildEnergy(config, statesById) {
  const e = config.energy;
  if (!e || !e.totalPower) return null;
  const house = powerW(statesById, e.totalPower);
  const houseW = house ?? 0;
  const garageW = powerW(statesById, e.garagePower) ?? 0;
  const meterW = houseW + garageW;
  const limitW = Math.round((num(e.limitKw) ?? 0) * 1000);
  const used = Math.max(0, meterW);
  const pct = limitW > 0 ? Math.round((used / limitW) * 100) : 0;
  const tier = limitW <= 0 ? 'calm' : used > limitW ? 'over' : used * 100 >= 90 * limitW ? 'near' : used * 100 >= 70 * limitW ? 'watch' : 'calm';
  const subMeters = (e.subMeters ?? []).map((entityId) => {
    const fn = statesById[entityId]?.attributes?.friendly_name;
    const w = powerW(statesById, entityId);
    return { entityId, name: typeof fn === 'string' && fn ? fn : entityId, w: w ?? 0, available: w !== null };
  });
  const altroW = Math.max(0, houseW - subMeters.reduce((a, m) => a + m.w, 0));
  return { available: house !== null, houseW, garageW, meterW, limitW, pct, tier, subMeters, altroW };
}

function buildOutside(config, statesById) {
  const o = config.outside;
  if (!o || (!o.temperature && !o.humidity)) return null;
  return { temp: sensorNum(statesById, o.temperature), humidity: sensorNum(statesById, o.humidity), label: o.label };
}

export function buildView(config, statesById, weatherSummary) {
  const rooms = config.rooms.map((r) => buildRoom(r, statesById, config.presets));
  // Only automations that exist in HA count: a missing (renamed) or unavailable one must not read
  // as "Ci sono ospiti." forever. Without any, the "Ospiti in casa" switch has nothing to pause.
  const presentAutomations = config.presenceAutomations
    .map((id) => statesById[id]?.state)
    .filter((state) => typeof state === 'string' && state !== 'unavailable' && state !== 'unknown');
  const automationsOn = presentAutomations.every((state) => state === 'on');
  const automationsConfigured = presentAutomations.length > 0;
  const { presence, homeCount, residentName, residents } = presenceOf(config, statesById);
  return {
    language: config.language ?? 'en', // a panel that loaded another language reloads (shell-model languageCheck)
    rooms,
    roomsOnCount: rooms.filter((r) => r.on).length,
    coversOpenCount: rooms.reduce(
      (a, r) => a + r.covers.filter((c) => ['open', 'partial', 'opening'].includes(c.state)).length,
      0,
    ),
    presence,
    homeCount,
    residentName,
    residents,
    automationsOn,
    automationsConfigured,
    energy: buildEnergy(config, statesById),
    // What is set up at all: Energia and Clima show a "not set up yet" state when nothing is.
    setup: {
      energy: Boolean(['totalPower', 'totalEnergy', 'garagePower', 'garageEnergy'].some((k) => config.energy?.[k]) || config.energy?.subMeters?.length),
      climate: Boolean(config.outside?.temperature || config.outside?.humidity || config.rooms.some((r) => r.temperature || r.humidity)),
    },
    // Which presence buttons have a script: a button without one is not shown.
    scripts: { leave: Boolean(config.leaveScript), arrive: Boolean(config.arriveScript) },
    outside: buildOutside(config, statesById),
    weather: weatherSummary ?? null,
    ui: config.ui,
    presets: config.presets,
  };
}
