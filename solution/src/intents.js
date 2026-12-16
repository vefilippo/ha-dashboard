// Turns a panel intent into Home Assistant service calls. This is the ONLY path
// by which the backend calls HA services: only entities/scripts present in the
// config can be touched, and domain/service never come from the intent.

export class IntentError extends Error {
  constructor(message) {
    super(message);
    this.name = 'IntentError';
  }
}

function lightCalls(service, ids, data) {
  const lights = ids.filter((id) => !id.startsWith('switch.'));
  const switches = ids.filter((id) => id.startsWith('switch.'));
  const calls = [];
  const make = (domain, list) => {
    const c = { domain, service, target: { entity_id: list } };
    if (data) c.data = data;
    return c;
  };
  if (lights.length) calls.push(make('light', lights));
  if (switches.length) calls.push(make('switch', switches));
  return calls;
}

const COVER_SERVICES = { open: 'open_cover', close: 'close_cover', stop: 'stop_cover' };

function coverService(action, allowed = ['open', 'close']) {
  if (typeof action !== 'string' || !allowed.includes(action)) {
    throw new IntentError(`invalid cover action: ${String(action)}`);
  }
  return COVER_SERVICES[action];
}

// Allowlist for lights: exactly what the view lists (configured lights, members of
// configured groups, or the group itself when HA hides its members).
function findRoom(view, name) {
  const room = typeof name === 'string' ? view.rooms.find((r) => r.name === name) : undefined;
  if (!room || room.lights.length === 0) throw new IntentError(`unknown room: ${String(name)}`);
  return room;
}

function findLight(view, entityId) {
  if (typeof entityId === 'string') {
    for (const r of view.rooms) {
      const l = r.lights.find((x) => x.entityId === entityId);
      if (l) return l;
    }
  }
  throw new IntentError(`light not configured: ${String(entityId)}`);
}

function checkPct(pct) {
  if (!Number.isInteger(pct) || pct < 0 || pct > 100) throw new IntentError('pct must be an integer 0-100');
  return pct;
}

function brightnessCalls(ids, pct) {
  return pct === 0 ? lightCalls('turn_off', ids) : lightCalls('turn_on', ids, { brightness_pct: pct });
}

function findPreset(view, id) {
  const presets = view.presets ?? {};
  if (typeof id === 'string') {
    const white = (presets.whites ?? []).find((p) => p.id === id);
    if (white) return { white: true, data: { color_temp_kelvin: white.kelvin } };
    const color = (presets.colors ?? []).find((p) => p.id === id);
    const m = color && /^#([0-9a-f]{6})$/i.exec(color.rgb);
    if (m) return { white: false, data: { rgb_color: [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) } };
  }
  throw new IntentError(`unknown preset: ${String(id)}`);
}

const accepts = (light, preset) => (preset.white ? light.colorMode === 'ct' || light.colorMode === 'rgb' : light.colorMode === 'rgb');

function allCovers(config) {
  return config.rooms.flatMap((r) => r.covers);
}

function sceneCalls(entity) {
  return [{ domain: entity.split('.')[0], service: 'turn_on', target: { entity_id: [entity] } }];
}

// Rooms whose lit scene a panel light change makes stale. A batch that runs one of a room's scenes sets
// the lit scene instead (the scene memory sees the run), so it touches nothing. An off script clears it.
export function scenesTouched(intent, calls, view) {
  const roomScenes = new Set(view.rooms.flatMap((r) => (r.scenes ?? []).map((s) => s.entity)));
  if (calls.some((c) => (c.domain === 'script' || c.domain === 'scene') && [c.target?.entity_id ?? []].flat().some((id) => roomScenes.has(id)))) return [];
  const roomsOf = (entityId) => view.rooms.filter((r) => r.lights.some((l) => l.entityId === entityId)).map((r) => r.name);
  switch (intent?.type) {
    case 'toggle_room':
    case 'room_brightness':
      return [intent.room];
    case 'light_toggle':
    case 'light_brightness':
      return roomsOf(intent.entityId);
    case 'light_color':
      return intent.entityId !== undefined ? roomsOf(intent.entityId) : [intent.room];
    case 'all_lights_off':
      return view.rooms.map((r) => r.name);
    default:
      return [];
  }
}

const PRESENCE_KINDS = ['leave', 'arrive'];

// `kind` is the button the user saw ("Esco di casa" = leave, "Sono a casa" = arrive). When presence
// changed between render and tap, the other script must not run. No kind: older panels, act on
// the current presence.
function presenceButton(config, view, kind) {
  if (kind !== undefined) {
    if (!PRESENCE_KINDS.includes(kind)) throw new IntentError(`invalid presence kind: ${String(kind)}`);
    if (kind !== view.presence) throw new IntentError(`presence changed: ${String(view.presence)}`);
  }
  const script = view.presence === 'leave' ? config.leaveScript : view.presence === 'arrive' ? config.arriveScript : null;
  if (!script) return [];
  const call = { domain: 'script', service: 'turn_on', target: { entity_id: [script] } };
  // You are still home when pressing the button: tell script.esci to tolerate one resident at home.
  if (view.presence === 'leave') call.data = { variables: { max_home: 1 } };
  return [call];
}

export function resolveIntent(config, view, intent) {
  if (intent === null || typeof intent !== 'object' || Array.isArray(intent)) {
    throw new IntentError('intent must be an object');
  }
  switch (intent.type) {
    case 'toggle_room': {
      const room = findRoom(view, intent.room);
      // An off room with scenes comes on with its default scene (the first one).
      if (!room.on && room.scenes?.length) return sceneCalls(room.scenes[0].entity);
      // An on room with an off script turns off through it (Sala: the bulbs before their wall switch).
      if (room.on && room.offScript) return sceneCalls(room.offScript);
      return lightCalls(room.on ? 'turn_off' : 'turn_on', room.lights.map((l) => l.entityId));
    }
    case 'run_scene': {
      const room = typeof intent.room === 'string' ? view.rooms.find((r) => r.name === intent.room) : undefined;
      if (!room) throw new IntentError(`unknown room: ${String(intent.room)}`);
      // Allowlist: only a script/scene listed in that room's settings.
      if (!(room.scenes ?? []).some((s) => s.entity === intent.entity)) throw new IntentError(`unknown scene: ${String(intent.entity)}`);
      return sceneCalls(intent.entity);
    }
    case 'light_toggle': {
      const light = findLight(view, intent.entityId);
      return lightCalls(light.on ? 'turn_off' : 'turn_on', [light.entityId]);
    }
    case 'light_brightness': {
      const light = findLight(view, intent.entityId);
      const pct = checkPct(intent.pct);
      if (!light.dimmable) throw new IntentError(`light not dimmable: ${light.entityId}`);
      return brightnessCalls([light.entityId], pct);
    }
    case 'room_brightness': {
      const room = findRoom(view, intent.room);
      const pct = checkPct(intent.pct);
      const ids = room.lights.filter((l) => l.dimmable).map((l) => l.entityId);
      if (ids.length === 0) throw new IntentError(`no dimmable lights in room: ${room.name}`);
      return brightnessCalls(ids, pct);
    }
    case 'light_color': {
      const hasLight = intent.entityId !== undefined;
      const hasRoom = intent.room !== undefined;
      if (hasLight === hasRoom) throw new IntentError('light_color needs exactly one of entityId or room');
      const preset = findPreset(view, intent.preset);
      if (hasLight) {
        const light = findLight(view, intent.entityId);
        if (!accepts(light, preset)) throw new IntentError(`light does not accept preset: ${String(intent.preset)}`);
        return lightCalls('turn_on', [light.entityId], preset.data);
      }
      const ids = findRoom(view, intent.room).lights.filter((l) => accepts(l, preset)).map((l) => l.entityId);
      if (ids.length === 0) throw new IntentError(`no light accepts preset: ${String(intent.preset)}`);
      return lightCalls('turn_on', ids, preset.data);
    }
    case 'all_lights_off': {
      const scripts = [...new Set(config.rooms.map((r) => r.offScript).filter(Boolean))];
      const plain = config.rooms.filter((r) => !r.offScript).flatMap((r) => r.lights);
      return [...scripts.flatMap(sceneCalls), ...(plain.length ? lightCalls('turn_off', plain) : [])];
    }
    case 'cover': {
      const service = coverService(intent.action, ['open', 'close', 'stop']);
      const covers = allCovers(config);
      if (typeof intent.entityId !== 'string' || !covers.includes(intent.entityId)) {
        throw new IntentError(`cover not configured: ${String(intent.entityId)}`);
      }
      return [{ domain: 'cover', service, target: { entity_id: [intent.entityId] } }];
    }
    case 'all_covers': {
      const service = coverService(intent.action);
      const covers = allCovers(config);
      return covers.length ? [{ domain: 'cover', service, target: { entity_id: covers } }] : [];
    }
    case 'presence_button':
      return presenceButton(config, view, intent.kind);
    case 'presence_automations': {
      if (typeof intent.on !== 'boolean') throw new IntentError('on must be a boolean');
      if (!config.presenceAutomations.length) return []; // nothing to pause: no call with an empty target
      return [
        {
          domain: 'automation',
          service: intent.on ? 'turn_on' : 'turn_off',
          target: { entity_id: [...config.presenceAutomations] },
        },
      ];
    }
    default:
      throw new IntentError(`unknown intent type: ${String(intent.type)}`);
  }
}

// Intents that go through the undo window (spec 5c item 2). `calls` are what
// resolveIntent returned for `intent` against `view`; null = run them at once.
// A second tap during the window is a no-op because the queue key is pending.
export function undoPlan(intent, calls, view) {
  if (!calls.length) return null;
  const plan = (key, opts) => ({ key, immediate: [], deferred: [], revert: [], ...opts });
  switch (intent.type) {
    case 'presence_button':
      return plan('presence', { deferred: calls, meta: { kind: view.presence } });
    case 'all_lights_off': {
      const wasOn = [...new Set(view.rooms.flatMap((r) => r.lights.filter((l) => l.on).map((l) => l.entityId)))];
      // Nothing on: nothing to undo; the turn_off still runs at once (covers stale state).
      if (!wasOn.length) return null;
      return plan('lights_off', { immediate: calls, revert: lightCalls('turn_on', wasOn), meta: { kind: 'lights_off' } });
    }
    case 'all_covers':
      return plan(`covers_${intent.action}`, { deferred: calls, meta: { kind: 'covers', action: intent.action } });
    default:
      return null;
  }
}
