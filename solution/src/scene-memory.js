// Last scene run per room ("which chip is lit"). HA has no "this scene is on", so the panel remembers
// the latest run of a room's configured script/scene (script last_triggered, scene state timestamp)
// and forgets it when the room turns off after it was on, when it never turned on within
// UNLIT_AFTER_MS, or when the panel changes one of the room's lights (touch). Pure: no I/O.

export const UNLIT_AFTER_MS = 15000;

const NO_STAMP = new Set(['unknown', 'unavailable']);

// The time a script/scene last ran, as HA reports it; null for anything else.
export function runStamp(state) {
  const id = state?.entity_id;
  if (typeof id !== 'string') return null;
  if (id.startsWith('script.')) {
    const t = state.attributes?.last_triggered;
    return typeof t === 'string' && t ? t : null;
  }
  if (id.startsWith('scene.')) {
    const t = state.state;
    return typeof t === 'string' && t && !NO_STAMP.has(t) ? t : null;
  }
  return null;
}

export function createSceneMemory({ rooms, now = Date.now }) {
  let byRoom = new Map(); // room name -> { entity, at, sawOn }

  function onState(entityId, newState, oldState) {
    const stamp = runStamp(newState);
    if (stamp === null || stamp === runStamp(oldState)) return;
    // An entity that (re)appears (script reload, back from unavailable) brings its old stamp: not a run.
    if (!oldState || oldState.state === 'unavailable') return;
    for (const r of rooms() ?? []) {
      if (Array.isArray(r.scenes) && r.scenes.some((s) => s?.entity === entityId)) {
        byRoom.set(r.name, { entity: entityId, at: now(), sawOn: false });
      }
    }
  }

  function touch(names) {
    for (const n of names) byRoom.delete(n);
  }

  // Updates the memory from the rooms' on/off and sets room.scene (only while the room is on).
  function apply(viewRooms) {
    const next = new Map();
    for (const room of viewRooms) {
      const m = byRoom.get(room.name);
      if (m) {
        // A run that has not lit the room within UNLIT_AFTER_MS is stale, even if the room is on now.
        const stale = !m.sawOn && now() - m.at > UNLIT_AFTER_MS;
        if (room.on && !stale) m.sawOn = true;
        const forget = stale || (!room.on && m.sawOn);
        if (!forget) next.set(room.name, m);
      }
      room.scene = room.on ? next.get(room.name)?.entity ?? null : null;
    }
    byRoom = next;
  }

  return {
    onState,
    touch,
    apply,
    lit: (name) => byRoom.get(name)?.entity ?? null,
    reset: () => { byRoom = new Map(); },
  };
}
