# Room scenes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each Casa room can list HA scripts/scenes; a tap on an off room runs its default scene, the light sheet shows the scenes as chips, and the tile/sheet show the last scene run while it still applies.

**Architecture:** Config gains `rooms[].scenes` ([{entity, name}], first = default). The backend resolves two intents (`toggle_room` on an off room with scenes → default scene; new `run_scene`), keeps a small in-memory "lit scene per room" (`scene-memory.js`) fed by HA run timestamps and cleared by room-off or panel light changes, and adds `scenes`/`scene` to each view room. The frontend renders a tag on the tile and a chip row in the sheet. HA gets `script.sala_soft`.

**Tech Stack:** Node 22 ESM, `ws`, `node:test`; plain ES-module frontend (Chromium ≥ 90: no `:has()`, `inert`, container queries); pytest + PyYAML for `deploy/ha`.

**Spec:** `docs/specs/2026-12-15-room-scenes-design.md`

## Global Constraints

- Owner's picks: T1=A (tile tag + count), P2=A (chips at the top of the sheet), D3=B (default = small dot only, no hint line, no "predefinita" text), L4=A (last scene run is lit).
- Scenes are `script.*` or `scene.*` entities; at most `MAX_SCENES_PER_ROOM = 6` per room; `name` trimmed, 1–`MAX_SCENE_NAME = 14` characters; no repeated entity within a room; first in the list is the default.
- Rooms with no scenes behave exactly as today (tap = `light.turn_on` of the room lights).
- The backend runs only scenes listed in that room's settings.
- Tana tokens only; the scene tag and the lit chip are pesca *outline* + `--accent-glow` background, never filled pesca. 52 px chip height (touch). Italian copy written in Italian.
- Commits never mention Claude; no Co-Authored-By lines. Stage by path; commit with `git commit -F <file>`.
- Tests: `npm test` (node), `npm run test:all` (adds `python -m pytest deploy -q`).
- Nothing is applied to the live HA or NAS in this plan.

## Review Focus

1. A scene script whose `last_triggered` arrives while the room is still off (the script's own lights come on later): the scene must stay lit once the room turns on.
2. A scene run that never turns the room on (script fails, wrong entity): no tag may appear later when the room is turned on by hand (15 s rule).
3. A config scene entity that does not exist in HA: chip still shows, a tap returns the usual error, nothing throws while building the view.
4. Settings save with a room renamed/removed: scenes travel with their room; memory for a vanished room is dropped.
5. Two rooms listing the same script: a run lights it in both rooms.

---

### Task 1: Config — `rooms[].scenes`

**Files:**
- Modify: `solution/src/config.js` (limits next to `MAX_HOLD_SECONDS`; `withDefaults` room fill; room loop in `validateConfig`)
- Test: `tests/config.test.js`

**Interfaces:**
- Produces: `export const MAX_SCENES_PER_ROOM = 6`, `export const MAX_SCENE_NAME = 14` from `config.js`; every room after `withDefaults` has `scenes: []` when missing.

- [ ] **Step 1: Write the failing tests** in `tests/config.test.js`:
  - `withDefaults fills scenes: [] on rooms` — a room without `scenes` gets `[]`.
  - `scenes: valid list passes` — `[{entity:'script.sala_soft',name:'Soft'},{entity:'scene.sala_cena',name:'Cena'}]` → no errors.
  - `scenes: rejects` — each of these yields exactly one error containing `stanza "Sala"`:
    `scenes: 'x'` → `scenes deve essere un elenco`;
    `{entity:'light.x',name:'A'}` → `la scena "light.x" deve iniziare con script. o scene.`;
    `{entity:'script.a',name:'  '}` → `scena "script.a": scrivi un nome`;
    name `'Quindici caratt'` (15) → `scena "script.a": nome lungo al massimo 14 caratteri`;
    same entity twice → `scena "script.a" ripetuta`;
    7 scenes → `al massimo 6 scene per stanza (sono 7)`.
- [ ] **Step 2: Run** `node --test tests/config.test.js` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement** in `config.js`: constants; fill `scenes` in `withDefaults` alongside `lights/covers`; in the room loop validate as above (messages exactly as in Step 1, prefixed `${rn}: `).
- [ ] **Step 4: Run** `npm test` — Expected: all PASS.
- [ ] **Step 5: Commit** `feat: room scenes in the config` (config.js, config.test.js).

### Task 2: Scene memory

**Files:**
- Create: `solution/src/scene-memory.js`
- Test: `tests/scene-memory.test.js`

**Interfaces:**
- Produces:
  - `runStamp(state) -> string|null` — `script.*`: `attributes.last_triggered` (string) else null; `scene.*`: `state` unless `unknown`/`unavailable`/missing; anything else null.
  - `createSceneMemory({ rooms: () => Room[] , now = Date.now })` → `{ onState(entityId, newState, oldState), touch(roomNames: string[]), apply(viewRooms), lit(roomName) -> string|null, reset() }`.
  - `onState`: when `runStamp(newState)` is non-null and differs from `runStamp(oldState)`, every configured room whose `scenes` contain `entityId` gets `{ entity, at: now(), sawOn: false }`.
  - `touch(names)`: clears those rooms.
  - `apply(viewRooms)`: per view room with a memory entry: `on` → `sawOn = true`; not `on` and (`sawOn` or `now() - at > 15000`) → clear. Drops entries for rooms not in `viewRooms`. Then sets `room.scene = lit(name)` on every view room (null when none) **only while the room is on**.
  - `reset()`: clears all.
- Constant: `export const UNLIT_AFTER_MS = 15000`.

- [ ] **Step 1: Write the failing tests** (fake clock):
  - `runStamp` for script/scene/light/unavailable.
  - run while off, then on → `apply` sets `scene = 'script.sala_soft'` on the on room; after off → null and memory cleared (a later manual on shows null).
  - run while off, never on, 16 s later `apply` → cleared.
  - same `last_triggered` repeated → no change; `touch(['Sala'])` → null.
  - two rooms listing the same script → both lit.
  - room removed from `viewRooms` → entry dropped.
- [ ] **Step 2: Run** `node --test tests/scene-memory.test.js` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `scene-memory.js` (pure, no I/O).
- [ ] **Step 4: Run** `npm test` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: remember the last scene run per room`.

### Task 3: Backend — view, intents, server, fake HA

**Files:**
- Modify: `solution/src/view-model.js` (`buildRoom`), `solution/src/intents.js`, `solution/src/server.js`, `solution/src/ha-client.js` (old state in `state_changed`), `tools/fake-ha.js`, `tools/dev.js` (dev config)
- Test: `tests/view-model.test.js`, `tests/intents.test.js`, `tests/ha-client.test.js`, `tests/server.test.js`

**Interfaces:**
- Consumes: Task 1 config, Task 2 `createSceneMemory`.
- Produces:
  - view room: `scenes: [{ entity, name, default: boolean }]` (config order, `default` true for index 0), `scene: string|null` (lit entity; null from `buildView`, set by `apply`).
  - `toggle_room` on an off room with ≥ 1 scene → `[{ domain: <script|scene>, service: 'turn_on', target: { entity_id: [scenes[0].entity] } }]`; on room or no scenes → unchanged.
  - new intent `{ type: 'run_scene', room, entity }` → same call shape for that entity; `IntentError('unknown scene: <entity>')` when the entity is not in that room's scenes; unknown room → existing `unknown room` error (rooms without lights but with scenes are still valid targets for `run_scene`).
  - `export function scenesTouched(intent, calls, view) -> string[]` in `intents.js`: `[]` when any call has domain `script`/`scene`; `toggle_room`/`room_brightness`/`light_color` with `room` → `[room]`; `light_toggle`/`light_brightness`/`light_color` with `entityId` → names of rooms listing that light; `all_lights_off` → all room names; others `[]`.
  - server: `ENTITY_DOMAINS` gains `'scene'`; `state_changed` also calls `sceneMemory.onState(id, newState, oldState)` (ha-client must pass the old state: `data.old_state` as a third argument); `currentView()` calls `sceneMemory.apply(view.rooms)`; intent handler calls `sceneMemory.touch(scenesTouched(...))` after `resolveIntent` succeeds; `sceneMemory.reset()` where `lightHold.reset()` runs.
  - fake HA: `script.turn_on` sets `attributes.last_triggered` (ISO now); supports `scene.turn_on` (state = ISO now). Seeds `script.sala_soft`, `script.sala_cena` and `scene.sala_film`; `sala_soft` turns the Sala lights on at 75 %. Dev config gives Sala `scenes: [Soft, Cena, Film]`.

- [ ] **Step 1: Write the failing tests:**
  - view-model: Sala with two scenes → `scenes` has `default` true only on the first, `scene: null`.
  - intents: `toggle_room` off+scenes → script call; on → `light.turn_off` as today; no scenes → `light.turn_on`; `run_scene` happy path, scene domain call, unknown entity error; `scenesTouched` table above.
  - ha-client: `state_changed` emits `(entityId, new_state, old_state)`.
  - server (fake HA): tap `toggle_room` on off Sala with scenes → fake script runs, a later view has Sala `scene: 'script.sala_soft'`; then `light_toggle` on a Sala light → next view `scene: null`; `run_scene` with an entity not in the room → `error` message `unknown scene: …`.
- [ ] **Step 2: Run** `npm test` — Expected: new tests FAIL.
- [ ] **Step 3: Implement** as in Interfaces. Keep `lightHold.commanded` unchanged (script ids are harmless there).
- [ ] **Step 4: Run** `npm test` — Expected: all PASS.
- [ ] **Step 5: Commit** `feat: run room scenes and report the lit one`.

### Task 4: Tile tag

**Files:**
- Modify: `solution/public/casa-model.js` (`cardModel`), `solution/public/casa.js` (card build + draw), `solution/public/panel.css`
- Test: `tests/casa-model.test.js`

**Interfaces:**
- Consumes: view room `scenes`, `scene`.
- Produces: `cardModel(...)` adds `tag: string|null` — the lit scene's name when not pending, `on`, and `room.scene` matches one of `room.scenes`; when `tag` is set, `state` is `` `${onCount} di ${lightCount}` `` (short count).

- [ ] **Step 1: Write the failing tests:** tag + short count when lit; tag null when off, pending, or `scene` not in `scenes`; state unchanged with no scene.
- [ ] **Step 2: Run** `node --test tests/casa-model.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** model; in `casa.js` add a `<span class="scn-tag" hidden></span>` before the state text in the card sub-line, set with `textContent`; CSS `.scn-tag` (inline-block, 0 9px padding, `--r-pill`, 1.5px `--accent` border, `--accent` text, 700 13px, line-height 20px, margin-right 6px). The sub-line must not wrap; text ellipsis as today.
- [ ] **Step 4: Run** `npm test` — PASS. Visual check: `PORT=8126 npm run dev`, Sala tile at 1280×800 and 960×600 shows `[Soft] 3 di 3` without clipping the cover chip.
- [ ] **Step 5: Commit** `feat: Casa tile shows the lit scene`.

### Task 5: Sheet scene chips

**Files:**
- Modify: `solution/public/sheet-model.js`, `solution/public/sheet.js`, `solution/public/panel.css`
- Test: `tests/sheet-model.test.js`

**Interfaces:**
- Consumes: view room `scenes`, `scene`; intent `run_scene`.
- Produces:
  - `sceneKey(room) = 'scene:' + room`; pending entry `{ intent: 'run_scene', target: entity, since }`.
  - `SCENE_PENDING_MS = 10000` (scripts may wait for bulbs); `check` confirms a `run_scene` entry when `room.scene === entry.target`, times out after `SCENE_PENDING_MS` (other intents keep `PENDING_MS`); `nextSheetDeadline` uses the same per-intent limit.
  - `sceneChips(room, pending) -> [{ entity, name, default, lit, pending }]` — `lit` = `room.scene === entity` and no pending scene entry; `pending` = the pending entry targets it; `[]` when the room has no scenes.

- [ ] **Step 1: Write the failing tests:** `sceneChips` lit/pending/default flags; `reconcileSheet` confirms on `scene` match, keeps before 10 s, times out after 10 s with `timedOutIntents: ['run_scene']`.
- [ ] **Step 2: Run** `node --test tests/sheet-model.test.js` — FAIL.
- [ ] **Step 3: Implement** model; `sheet.js`: a `<div class="scn">` between `.sheet-head` and the rows, label "Scene", one `<button class="scn-c" type="button" data-scene="<entity>">` per chip (name via `textContent`; default chip gets a `<span class="scn-dot" aria-hidden="true">`; `aria-pressed` = lit; pending adds class `pend` with a spinner `<span class="sp">`); rebuilt only when the scene list signature changes, patched in place otherwise; click → `addSheetPending` + `send({ type: 'run_scene', room, entity })`; hidden when no scenes. CSS: `.scn` column gap 10px, bottom border `--border`, padding-bottom 14px; `.scn-c` 52px, padding 0 22px, `--r-pill`, 1.5px `--border-strong`, 700 18px; `[aria-pressed=true]` 2px `--accent` border, `--accent` text, `--accent-glow` bg; `.pend` dashed + muted; `.scn-dot` 7px circle `currentColor`; spinner animation off under `prefers-reduced-motion`.
- [ ] **Step 4: Run** `npm test` — PASS. Visual check in dev: Sala sheet shows the chips; tapping "Cena" goes pending then lit; at 960×600 the sheet scrolls and nothing overflows.
- [ ] **Step 5: Commit** `feat: scene chips in the light sheet`.

### Task 6: Settings page — scenes per room

**Files:**
- Modify: `solution/public/settings-model.js`, `solution/public/settings.js`, `solution/public/settings.css` (if needed)
- Test: `tests/settings-model.test.js`

**Interfaces:**
- Produces in `settings-model.js`: `MAX_SCENES_PER_ROOM = 6`, `MAX_SCENE_NAME = 14` (a test asserts they equal `config.js`'s); `configToState` copies `scenes`; `buildPayload` writes `scenes: r.scenes.map(s => ({ entity: s.entity, name: s.name.trim() }))`; `canAddScene(room)`, `addScene(room) -> room` (appends `{ entity: '', name: '' }`), `removeScene(room, i)`, `moveScene(room, i, delta)`; `validateState` adds, per room label: `Scena n. <k>: scegli uno script o una scena.`, `Scena "<name>": un nome da 1 a 14 caratteri.`, `Scena "<entity>": ripetuta.`, `Al massimo 6 scene per stanza.`
- `settings.js`: `DOMAINS` gains `'scene'`; under each room's covers, a "Scene" block: one row per scene = `<select>` of `script` + `scene` entities (unknown ids flagged missing, like other pickers), name `<input maxlength="14">`, ▲ ▼, "Elimina"; button "Aggiungi scena" disabled at 6; a one-line help "La prima è quella che si accende toccando la stanza."

- [ ] **Step 1: Write the failing tests** for the helpers, payload round-trip and each validation message.
- [ ] **Step 2: Run** `node --test tests/settings-model.test.js` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` — PASS. Dev check: add Soft/Cena to Sala in `/settings.html`, save, Casa tile tap runs Soft.
- [ ] **Step 5: Commit** `feat: scenes per room in settings`.

### Task 7: HA script, docs

**Files:**
- Modify: `deploy/ha/scripts.yaml`, `deploy/ha/test_ha_yaml.py`, `deploy/ha/README.md`, `README.md`, `CHANGELOG.md`

**Interfaces:**
- Produces `sala_soft` in `scripts.yaml`:
  ```yaml
  sala_soft:
    alias: Sala Soft
    description: Accende la Sala a 3000 K, 75 %. Prima dà corrente alle lampadine del Tavolo e aspetta che rispondano.
    mode: restart
    icon: mdi:sofa-outline
    sequence:
      - action: light.turn_on
        target: { entity_id: light.switch_12_lightbulb }
      - wait_template: >-
          {{ ['light.sala_tavolo_1_tavolo1', 'light.tavolo_2_tavolo_2', 'light.tavolo_3_tavolo_3']
             | select('is_state', 'on') | list | count == 3 }}
        timeout: "00:00:05"
        continue_on_timeout: true
      - action: light.turn_on
        target: { entity_id: light.luci_sala }
        data: { color_temp_kelvin: 3000, brightness_pct: 75 }
  ```

- [ ] **Step 1: Write the failing tests** in `test_ha_yaml.py`: `sala_soft` parses, `mode == 'restart'`, first step turns on `light.switch_12_lightbulb`, a `wait_template` with `continue_on_timeout: true` comes before the `light.luci_sala` step with 3000 K / 75 %; add the four new light ids to `ALLOWED`.
- [ ] **Step 2: Run** `python -m pytest deploy/ha -q` — FAIL.
- [ ] **Step 3: Implement** the script; `deploy/ha/README.md`: how to add it, optional bulb start-up values (`number.*_power_on_level` 191, `number.*_start_up_color_temperature` 333), and the off-order note for the existing automation; `README.md` Casa line; `CHANGELOG.md` Unreleased line "Scene per stanza".
- [ ] **Step 4: Run** `npm run test:all` — Expected: all PASS.
- [ ] **Step 5: Commit** `feat: Sala Soft script and scene docs`.
