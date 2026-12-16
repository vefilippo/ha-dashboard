# Settings sections Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Settings shows one section and one room at a time, with only the chosen entities listed, so it fits in one to one and a half screens on phone and computer.

**Architecture:** Pure helpers (route, summaries, picker matching, per-room errors) live in `settings-model.js` and are unit-tested. `settings.html` gets five `<section data-sec>` blocks plus a nav; `settings.js` shows one section by hash route and renders the room list, the open room and a shared "chosen + add" picker. No server change.

**Tech Stack:** plain ES modules (Chromium ≥ 90, also current phone browsers), node:test.

**Spec:** `docs/specs/2026-12-16-settings-sections-design.md`

## Global Constraints

- Saved payload unchanged: `buildPayload(state)` output for the same state is identical before and after.
- Sections, in order: `stanze` Stanze · `luci` Luci · `energia` Energia · `casa` Casa · `pannello` Pannello.
- Routes: `#stanze`, `#stanze/<n>` (n from 1), `#luci`, `#energia`, `#casa`, `#pannello`; unknown or out of range → Stanze. No hash: wide → `#stanze/1` (if any room), narrow → `#stanze`.
- Wide = `(min-width: 900px)`: left menu, room list + editor side by side. Narrow: tabs under the header, list or editor.
- Sections are hidden, never rebuilt on switch; unsaved edits survive.
- Copy (Italian, verbatim): "‹ Stanze", "+ Aggiungi luce", "+ Aggiungi", "+ Aggiungi stanza", "Chiudi", "— nessuna —", "nessuna luce", "attesa", "Attesa: secondi che un nuovo stato deve durare prima che il pannello lo mostri. 0 = subito.", "Elimina stanza" (aria-label of the bin button).
- Touch: 44 px targets on `(pointer: coarse)`, 16 px field text; nothing wider than the screen at 375 px. Icons inline SVG, no emoji.
- HA text only through `textContent` / `option.text` (existing `el()` rule).

## Review Focus

1. A room with a check error while another room or section is open: its list row shows "!" and the error list names it.
2. Removing the open room, or the last room: the editor must not point at a missing index (wide → previous room or none; narrow → list).
3. Browser Back/Forward between `#stanze/2` and `#stanze` on narrow, and a reload on `#stanze/9` with 8 rooms.
4. The add picker with no matches, with an id configured but missing from HA, and at the sub-meter maximum (20).
5. Adding a room on narrow opens it; moving a room with ▲▼ keeps the same room open (route follows the room).

---

### Task 1: Model helpers

**Files:**
- Modify: `solution/public/settings-model.js`
- Test: `tests/settings-model.test.js`

**Interfaces:**
- Produces:
  - `SECTIONS = ['stanze','luci','energia','casa','pannello']`
  - `parseRoute(hash: string, roomCount: number, wide: boolean) -> { section: string, room: number|null }` (room is a 0-based index)
  - `routeHash({ section, room }) -> string` (`'#stanze/3'` for room 2, `'#luci'`)
  - `roomSummary(room) -> string`
  - `pickerMatches(items: [{entity_id,name}], chosen: string[], query: string) -> items` (not chosen; name or id contains query, case-insensitive, trimmed; sorted by name)
  - `setCover(room, id: string|null) -> room` (new object, `covers` = `[id]` or `[]`)
  - `roomsWithErrors(state) -> Set<number>`

- [ ] **Step 1: Write the failing tests**

```js
test('parseRoute: sections, rooms from 1, fallbacks', () => {
  assert.deepEqual(parseRoute('#luci', 3, true), { section: 'luci', room: null });
  assert.deepEqual(parseRoute('#stanze/2', 3, false), { section: 'stanze', room: 1 });
  assert.deepEqual(parseRoute('#stanze/9', 3, false), { section: 'stanze', room: null });
  assert.deepEqual(parseRoute('#nope', 3, false), { section: 'stanze', room: null });
  assert.deepEqual(parseRoute('', 3, true), { section: 'stanze', room: 0 });
  assert.deepEqual(parseRoute('', 0, true), { section: 'stanze', room: null });
  assert.deepEqual(parseRoute('', 3, false), { section: 'stanze', room: null });
  assert.deepEqual(parseRoute('#stanze/0', 3, true), { section: 'stanze', room: null });
});
test('routeHash round-trips', () => {
  assert.equal(routeHash({ section: 'stanze', room: 2 }), '#stanze/3');
  assert.equal(routeHash({ section: 'stanze', room: null }), '#stanze');
  assert.equal(routeHash({ section: 'casa', room: 4 }), '#casa');
  assert.deepEqual(parseRoute(routeHash({ section: 'stanze', room: 1 }), 2, false), { section: 'stanze', room: 1 });
});
test('roomSummary counts lights, shutter, scenes', () => {
  assert.equal(roomSummary({ lights: ['a', 'b'], covers: ['c'], scenes: [{}, {}, {}] }), '2 luci · tapparella · 3 scene');
  assert.equal(roomSummary({ lights: ['a'], covers: [], scenes: [] }), '1 luce');
  assert.equal(roomSummary({ lights: [], covers: [] }), 'nessuna luce');
  assert.equal(roomSummary({ lights: [], covers: ['c'], scenes: [{}] }), 'nessuna luce · tapparella · 1 scena');
});
test('pickerMatches hides chosen, filters name and id, sorts', () => {
  const items = [{ entity_id: 'light.b', name: 'Zeta' }, { entity_id: 'light.cam', name: 'Camera' }, { entity_id: 'light.a', name: 'Alfa' }];
  assert.deepEqual(pickerMatches(items, ['light.a'], '').map((i) => i.name), ['Camera', 'Zeta']);
  assert.deepEqual(pickerMatches(items, [], ' CAM ').map((i) => i.name), ['Camera']);
  assert.deepEqual(pickerMatches(items, [], 'light.b').map((i) => i.name), ['Zeta']);
  assert.deepEqual(pickerMatches(items, [], 'xyz'), []);
});
test('setCover sets one or none, does not mutate', () => {
  const r = { name: 'A', lights: [], covers: ['cover.x'] };
  assert.deepEqual(setCover(r, 'cover.y').covers, ['cover.y']);
  assert.deepEqual(setCover(r, null).covers, []);
  assert.deepEqual(r.covers, ['cover.x']);
});
test('roomsWithErrors marks rooms with their own errors and bad waits', () => {
  const s = configToState(filledConfig());
  assert.deepEqual([...roomsWithErrors(s)], []);
  s.rooms[1].name = '';
  s.lightHold[s.rooms[0].lights[0]] = 99;
  assert.deepEqual([...roomsWithErrors(s)].sort(), [0, 1]);
});
```

(`filledConfig()` is the existing helper in this test file; it must give room 0 at least one light — check and extend the fixture if not.)

- [ ] **Step 2: Run** `node --test tests/settings-model.test.js` — Expected: FAIL, the new names are not exported.
- [ ] **Step 3: Implement** the helpers in `settings-model.js`. `roomsWithErrors`: index `i` is in the set when any `validateState(state)` message starts with that room's label (`Stanza "<trimmed name>"` or `Stanza <i+1>` when unnamed) followed by `:`, or the room has a light `id` whose `lightHold` value fails the 0–`MAX_HOLD_SECONDS` integer check. Singular/plural: `1 luce`/`N luci`, `1 scena`/`N scene`.
- [ ] **Step 4: Run** `node --test tests/settings-model.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: settings route and room helpers`.

### Task 2: Sections shell and routing

**Files:**
- Modify: `solution/public/settings.html`, `solution/public/settings.js`, `solution/public/settings.css`

**Interfaces:**
- Consumes: `SECTIONS`, `parseRoute`, `routeHash` (Task 1).
- Produces: `<nav class="secnav">` with one `button[data-sec]` per section (`aria-current="page"` on the current one); `<section data-sec="…">` blocks; `go(route, { replace })` in `settings.js` that sets `location.hash` and shows the section; a `hashchange` listener; `current` route object used by Task 3.

- [ ] **Step 1:** Regroup the markup into the five sections per the spec table (Luci = Colori; Casa = Fuori + Meteo + Presenza; Pannello = Pannello + Tablet; Stanze = rooms). Remove the "Attesa luci" section (its rendering moves into rooms in Task 3; keep `renderHolds` calls removed in the same commit so nothing renders into a missing node). Header keeps title, dirty/saved, Salva; the two warning boxes sit right under the header, outside the sections.
- [ ] **Step 2:** CSS: wide (`min-width: 900px`) = grid `180px minmax(0,1fr)`, sticky left menu; narrow = sticky tab row under the header (`overflow-x: auto`). Current item: surface-2 + pesca outline. Remove the old `.holds` rules.
- [ ] **Step 3:** Routing in `settings.js`: on load and on `hashchange`, `parseRoute(location.hash, state.rooms.length, matchMedia('(min-width: 900px)').matches)`, show that section (`hidden` on the others), mark nav. Nav clicks call `go`. No-hash load uses `history.replaceState`.
- [ ] **Step 4: Run** `npm test` — Expected: all pass. Visual: dev server on 8126, 1280 × 800 and 390 × 844 (touch context): each nav item shows its section, Back works, no horizontal scroll (`scrollWidth === clientWidth`), no page errors.
- [ ] **Step 5: Commit** `feat: settings sections with menu and tabs`.

### Task 3: Room list and room editor

**Files:**
- Modify: `solution/public/settings.js`, `solution/public/settings.css`, `solution/public/settings.html`

**Interfaces:**
- Consumes: `roomSummary`, `pickerMatches`, `setCover`, `roomsWithErrors`, `holdLights`, `MAX_HOLD_SECONDS`, `go` / `current` (Task 2).
- Produces: `chosenPicker({ title, base, get, add, remove, max, extra })` in `settings.js` — rows of chosen ids (name, id, optional `extra(id)` node, × button) + "+ Aggiungi…" toggle opening a search input and the `pickerMatches` list; Esc / "Chiudi" closes; at `max` the add button is disabled. Used again in Task 4.

- [ ] **Step 1:** Room list (`#room-list`): one button per room: number, name, `roomSummary`, `›`, `aria-current` on the open one, `!` + class `err` when in `roomsWithErrors`. "+ Aggiungi stanza" adds and opens the new room.
- [ ] **Step 2:** Room editor (`#room-edit`) for `current.room`: name input; ▲ ▼ (move and keep the same room open: route follows the new index); bin button (`aria-label="Elimina stanza"`, inline SVG) — after delete, wide → previous room (or none), narrow → list. Narrow shows "‹ Stanze" (history back when the previous entry was the list, else `go({section:'stanze',room:null})`).
- [ ] **Step 3:** Luci block with `chosenPicker` over light + switch entities; `extra(id)` = "attesa [number] s" bound to `state.lightHold[id]` (blank removes the key, as `renderHolds` did); the help line from Global Constraints under the title. Missing ids show "(non trovato)".
- [ ] **Step 4:** Tapparella select: "— nessuna —" + covers (`itemsFor`, missing flagged), `setCover`. Scenes block as today. Sensors: two selects, side by side when wide.
- [ ] **Step 5:** Wide layout: list 240 px + editor card; narrow: list or editor. Refresh the list row (summary, `!`) on every `refresh()`.
- [ ] **Step 6: Run** `npm test` — Expected: pass. Visual at both sizes with the fake HA: open Sala, add a light via search, set attesa 15, change shutter, Back on narrow, delete a room, add a room, move a room; blank a room name and check `!` on its row while another room is open; save and confirm the saved config through `GET /api/settings`. No horizontal scroll, no page errors.
- [ ] **Step 7: Commit** `feat: settings rooms one at a time`.

### Task 4: Luci, Energia, Casa, Pannello

**Files:**
- Modify: `solution/public/settings.js`, `solution/public/settings.css`, `solution/public/settings.html`

**Interfaces:**
- Consumes: `chosenPicker` (Task 3), `subMeterCandidates`, `MAX_SUBMETERS`.

- [ ] **Step 1:** Sub-meters and presence automations use `chosenPicker` (sub-meters `max: MAX_SUBMETERS`, base `subMeterCandidates(...)`, rebuilt when a power select changes, as today). Remove the old `checklist` function and its CSS if nothing uses it.
- [ ] **Step 2:** Colori as tiles: grid `repeat(auto-fill, minmax(220px, 1fr))`; tile = swatch (colour input for colours, a kelvin-tinted square for whites), name input, kelvin input (whites), × (aria-label "Elimina <nome>"). "+ Bianco" / "+ Colore" and the count stay.
- [ ] **Step 3:** Selects in pairs (`minmax(0,1fr)` columns) when wide: Energia's four sensors, Fuori temperature/humidity, Presenza scripts; numbers on one line (label left, field right).
- [ ] **Step 4: Run** `npm test` — Expected: pass. Visual at both sizes: each section within about 1.5 screens; add/remove a sub-meter and an automation; save round-trips.
- [ ] **Step 5: Commit** `feat: compact settings sections`.

### Task 5: Docs

**Files:**
- Modify: `README.md` (Settings line), `CHANGELOG.md` (Unreleased)

- [ ] **Step 1:** README Settings line: list the five sections and their contents; mention the address keeps the place. CHANGELOG: one line under Unreleased.
- [ ] **Step 2: Run** `npm run test:all` — Expected: all pass.
- [ ] **Step 3: Commit** `docs: settings sections`.
