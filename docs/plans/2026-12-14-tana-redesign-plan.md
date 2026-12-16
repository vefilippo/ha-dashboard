# Opossum Tana Panel Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the working entrance panel into "Opossum Tana": the new three-page UI (Casa · Energia · Clima), the backend data it needs (expanded lights, colour presets, covers, energy and climate statistics), the undo window, and the extended settings — as designed and prototyped.

**Architecture:** Same single Node container. The backend keeps one HA WebSocket, derives a richer `View` (pure), adds two pure modules (`stats.js` for energy/climate statistics, `undo.js` for the undo window) and new allowlisted intents. The frontend is rebuilt as small vanilla ES modules (one per page plus a shell), rendering from WS messages; the click-dummy is the visual reference, not code to copy.

**Tech Stack:** Node 22 (ESM, `ws` only), `node:test`, vanilla HTML/CSS/JS (Chromium ≥ 90 WebView), Playwright MCP for visual checks, Python only for the existing deploy/tablet tooling.

**Spec:** `docs/specs/2026-12-14-tana-redesign-design.md` — **§5c overrides** anything earlier in the spec (notably the §3 header diagram and the "others / unknown / offline" rows of §4). Visual reference: `.superpowers/brainstorm/42339-1797282038/content/tana-prototipo-v23.html` (served by `npm run dev`-independent preview; open it directly in a browser). Brand: the installed Opossum brand kit (opossum-brand skill) and `brand/final/` (Tana assets).

## Global Constraints

- The panel makes **no internet requests**: fonts, icons, SVG art are local files under `solution/public/`.
- Backend never exposes a generic HA call path: every service call comes from `resolveIntent()` or the undo queue running calls built by it; `stats.js` may only send read-only `recorder/*` WS commands.
- Colours (CSS custom properties, dark only): `--bg #1D0F1D` `--surface #2A172A` `--surface-2 #3B1F3A` `--border #55354F` `--border-strong #8E7A88` `--text #FBF4E9` `--muted #C4B2BD` `--accent #F3B489` `--on-accent #1D0F1D`. No green/red for any UI state. Filled pesca only on the primary big button and data fills (sliders, gauge, chart highlights).
- Type: Bricolage Grotesque 600/800 (presence line, clock, headings, key numbers), Figtree 400/500/700 (everything else); `font-variant-numeric: tabular-nums` on every number. Informative text ≥ 15 px; secondary text `--muted`.
- Radii: cards 20 px, controls 12 px, buttons/chips/switches pill, sheet 20, tooltip 12. Touch targets ≥ 48 px (big button, bulk actions ≥ 64 px).
- Italian copy (verbatim; `{x}` = value): "Sei a casa, {nome}." / "Sei a casa." · "In casa siete in {n}." · "Se esci, luci e tapparelle restano come sono." · "Eccoti a casa." · "Ci sono ospiti." · "Automazioni di presenza in pausa" · "Non so chi c'è in casa." · "Controlla il gruppo Residenti nelle impostazioni." · "Faccio il morto." · "Non sento Home Assistant. Riprovo da solo." · "Ultimo dato: {HH:MM}" · "Esco di casa" · "Sono a casa" · "Ospiti in casa" · "Spegni tutte · {n}" · "Apri tutte" · "Chiudi tutte" · "{n} stanze accese" / "1 stanza accesa" / "Tutto spento" · "{n} tapparelle aperte" / "1 tapparella aperta" · "Accesa" · "Accesa · {p}%" · "Spenta" · "{a} di {b} accese" · "aperta" · "chiusa" · "a metà" · "si apre…" · "si chiude…" · "solo acceso/spento" · "Annulla" · "Esco: tra {s} s spengo e chiudo." · "Rientro: tra {s} s apro." · "Luci spente." · "Apro le tapparelle tra {s} s." · "Chiudo le tapparelle tra {s} s." · "Non ha risposto. Riprova." · "Al contatore adesso" · "{p}% di {l} kW" · "Tutto tranquillo." · "Occhio: sei al {p}%." · "Sei a {x} kW su {l}. Aspetta prima di accendere altro." · "Oltre il limite: {x} kW su {l}. Spegni qualcosa." · "Sei a {x} kW su {l}." (Casa strip) · "Oggi" · "Questo mese" · "Garage" · "{d} al giorno" · "{±x} rispetto al solito" · "Oggi, ora per ora" · "oggi" · "sopra la media" · "media ultimi {N} {giorno}" · "Chi consuma in casa" · "Altro" · "Ultime 24 ore" · "Temperatura" · "Umidità" · "Fuori · {città}" · "Casa" · "Energia" · "Clima" · "Regola luci" (aria-label).
- Number format: Italian (decimal comma; real minus "−"); kW in messages and meter with **one decimal** ("4,2 kW"), W as integers, kWh one decimal, temperatures one decimal, humidity integer.
- Defaults (Settings-editable): undo 10 s (3–30), return to Casa 60 s (15–300), contract limit 4.5 kW, weekdays for the average 8 (1–20), "Mostra pioggia" off, presets: whites Calda 2700 K, Naturale 4000 K, Fredda 6000 K; colours Pesca #F3B489, Rosa #F6A3C0, Viola #B48CF0, Blu #7FA8FF, Verde #8FE3A8, Rosso tenue #FF8A80 (max 12 presets total).
- Stale: no WS message for > 15 s or `haConnected:false` → offline UI (banner pushes layout down; all pages greyed and inert).
- Every task lands per CLAUDE.md: `npm run test:all` green, CHANGELOG `## Unreleased` + README updated where user-facing, stage by path, `git commit -F <msg file>`, **no AI attribution**.
- Do not touch the NAS, HA or the tablet; deploy happens with the owner after the final review.

## Review Focus

- A light group whose members are unavailable or missing, or a room whose only light is unavailable → card shows "Spenta"/n.d. state without crashing; group members never become controllable unless their group is configured (test in Task 2, Task 3).
- HA statistics missing or partial (sensor not configured, `recorder` returns `{}` or no 5-minute stats) → Energia/Clima render with empty charts and "—" figures, never throw; Clima falls back to `period: hour` (test in Task 4).
- Two taps on "Esco di casa" within the undo window, or a page reload during it → the script runs exactly once, after the window; "Annulla" from any client cancels it (test in Task 5).
- Settings saved without the new sections (old config.json) → defaults fill them in and the panel works (test in Task 1).
- Covers that report only `open`/`closed` (no `opening`/`closing`) → a panel command still shows "si apre…/si chiude…" until the state changes, max 60 s, then the real state (test in Task 9, browser check).

---

### Task 1: Config v2 (schema, defaults, migration, validation)

**Files:** Modify `solution/src/default-config.js`, `solution/src/config.js`; Test `tests/config.test.js`.

**Interfaces:** Produces `Config` additions: `rooms[i].temperature: string|null`, `rooms[i].humidity: string|null`; `outside: {temperature, humidity, label}` (label default "Roma"); `energy: {totalPower, totalEnergy, garagePower, garageEnergy, subMeters: string[], limitKw: 4.5, avgWeekdays: 8}`; `presets: {whites: [{id, name, kelvin}], colors: [{id, name, rgb}]}`; `ui: {undoSeconds: 10, homeAfterSeconds: 60, showRain: false}`. New export `withDefaults(cfg): Config` (deep-fills missing keys from `defaultConfig()`, never overwrites present ones). `loadConfig` = parse → `withDefaults` → validate.

- [ ] Tests: old-shape config (Task-1-era file) loads with all new sections defaulted; `validateConfig` rejects `energy.limitKw` ≤ 0 or > 30, `ui.undoSeconds` outside 3–30, `ui.homeAfterSeconds` outside 15–300, `energy.avgWeekdays` outside 1–20, a sensor id not starting `sensor.`, preset `kelvin` outside 1500–6500, `rgb` not `#rrggbb`, duplicate preset ids, more than 12 presets, a preset id not matching `/^[a-z0-9_]+$/`; defaults validate.
- [ ] `npm test` → FAIL; implement; → PASS; commit `feat: config v2 (energy, climate, presets, ui settings)`.

### Task 2: View model v2

**Files:** Modify `solution/src/view-model.js`; Test `tests/view-model.test.js` (rewrite to the new shape).

**Interfaces:** `buildView(config, statesById, weatherSummary) → View`:
```
View = {
  rooms: [{ name, on, available, onCount, lightCount, brightness: number|null, dimmable, adjustable, color: '#rrggbb'|null,
            lights: [{ entityId, name, on, available, brightness: number|null, dimmable, colorMode: 'rgb'|'ct'|null, color: string|null }],
            covers: [{ entityId, state: 'open'|'closed'|'partial'|'opening'|'closing'|'unavailable', position: number|null }],
            climate: { temp: number|null, humidity: number|null } | null }],
  roomsOnCount, coversOpenCount,               // 'partial' counts as open
  presence: 'leave'|'others'|'arrive'|'unknown', homeCount, residentName: string|null, automationsOn,
  energy: { houseW, garageW, meterW, limitW, pct, tier: 'calm'|'watch'|'near'|'over', subMeters: [{ entityId, name, w }], altroW } | null,
  outside: { temp, humidity, label } | null,
  weather, ui: { undoSeconds, homeAfterSeconds, showRain }, presets
}
```
Rules: a configured light whose state has `attributes.entity_id` (array) is a **group** → its members become the room's `lights` (the group id itself is not listed); `dimmable` = `supported_color_modes` has any mode other than `onoff` (`switch.*` → false); `colorMode` 'rgb' if modes ∩ {hs, rgb, rgbw, rgbww, xy}, 'ct' if only `color_temp`; `color` from `rgb_color` else `color_temp_kelvin` via `kelvinToHex(k)` (export it; Tanner-Helland approximation; 2700 → close to #FFD9A8 within ΔRGB 20 per channel); `brightness` = round(`brightness`/255·100); room `brightness` = average over lit dimmable lights; room `color` = first lit light with a color; `adjustable` = lightCount > 1 || dimmable. Covers: `partial` when `current_position` ∈ [5, 95] and state is `open`. Presence from residenti only (no `suspended`); `residentName` = friendly_name of the single home member, else null. Energy null unless `totalPower` configured; `meterW` = house + garage (missing garage = 0); `pct` = round(meterW / (limitKw·1000) · 100); tier calm < 70 ≤ watch < 90 ≤ near ≤ 100 < over; `altroW` = max(0, house − Σ sub-meters). Non-numeric sensor states → null/0, never NaN.

- [ ] Tests (exact values): Sala group `light.luci_sala` with members divano (rgb, 80 %), tv (rgb, 40 %), tavolo (ct, off) → 3 member lights, room brightness 60, `adjustable:true`, `color` = divano's hex; group with all members missing → `lights: []`, `available:false`; `switch.*` light → dimmable false; cover open with position 50 → 'partial' and counted open; residenti 1 home → leave + `residentName:'Marco'`; automations off → presence still 'leave', `automationsOn:false`; meter 4200 W with limit 4.5 → pct 93, tier 'near'; 4700 → 'over'; sub-meters 650+118 with house 1840 → altroW 1072; sensor state "unavailable" → treated as 0 W; room temperature "23.3" → 23.3.
- [ ] FAIL → implement → PASS; commit.

### Task 3: Intents v2

**Files:** Modify `solution/src/intents.js`; Test `tests/intents.test.js`.

**Interfaces:** Consumes `View` (Task 2) and `Config.presets`. New intents: `light_toggle {entityId}`, `light_brightness {entityId, pct}` (0 → `turn_off`, 1–100 → `light.turn_on` `data:{brightness_pct}`), `room_brightness {room, pct}` (dimmable lights of the room only), `light_color {entityId|room, preset}` (white preset → `data:{color_temp_kelvin}`, colour preset → `data:{rgb_color:[r,g,b]}`; `ct` lights accept whites only; room form applies to each colour-capable light that accepts the preset; unknown preset → IntentError), `cover {entityId, action:'open'|'close'|'stop'}` (`stop` → `cover.stop_cover`). The allowlist for light entity ids = ids in `view.rooms[].lights[].entityId` (configured lights + members of configured groups). `presence_button` returns the script call for 'leave'/'arrive' regardless of `automationsOn`; [] for 'others'/'unknown'. `toggle_room` toggles the room's member lights (group members, not the group).

- [ ] Tests: member of a configured group allowed, a non-configured light → IntentError; `light_brightness` 0 → turn_off, 55 → `brightness_pct:55`, 101 / -1 / "50" → IntentError; `light_color` with `fredda` on a ct light → `color_temp_kelvin:6000`, `pesca` on a ct light → IntentError, `rosa` on rgb → `rgb_color:[246,163,192]`, room form skips ct lights for colour presets; `cover stop`; presence leave with automations off → script call with `max_home:1`; 'unknown' → [].
- [ ] FAIL → implement → PASS; commit.

### Task 4: Statistics (energy + climate)

**Files:** Create `solution/src/stats.js`; Modify `solution/src/ha-client.js` (add `wsCommand(msg)` → `this._command(msg)`, documented as read-only use by stats.js); Test `tests/stats.test.js`.

**Interfaces:** Pure helpers: `localDayStart(date) → Date`, `sameWeekdaysBefore(date, n) → Date[]` (day starts, newest first), `hourlyChange(rows, dayStart, now) → (number|null)[24]` (kWh per hour from `change`; hours after `now` → null; missing past hours → 0), `averageHourly(days: number[][]) → number[24]`, `usualDelta(today, avg, nowHour) → number` (Σ today[0..nowHour] − Σ avg[0..nowHour]), `weekdayName(date) → 'lunedì'…'domenica'`. Poller: `createStatsPoller({ ha, getConfig, onEnergy, onClimate, everyMs = 300000, now = () => new Date(), logger })` → `{ refresh(): Promise, stop() }`. Energy payload `{ todayKwh, monthKwh, hourly, avgHourly, usualDelta, weekday, days, garageTodayKwh, garageMonthKwh }` (each null when its sensor isn't configured); WS commands: `recorder/statistic_during_period` (types `['change']`, fixed_period today / this month) and `recorder/statistics_during_period` (`period:'hour'`, `types:['change']`, today + the N same weekdays). Climate payload `{ resolution: '5minute'|'hour', rooms: [{ name, color, t: [[tsMs, v]], h: [[tsMs, v]] }] }` from `recorder/statistics_during_period` `types:['mean']` over the last 24 h, trying `period:'5minute'` and falling back to `'hour'` when the result is empty; colours assigned in config order from `['#F3B489', '#E8A0C0', '#FBF4E9', '#B48CF0', '#7FA8FF']`.

- [ ] Tests with recorded-shape fixtures: `hourlyChange` at 22:40 → 22 numbers then 2 nulls; Monday 2026-12-14 → 8 previous Mondays starting 2026-12-07; `usualDelta`; empty `{}` responses → energy figures null and arrays of zeros/nulls, no throw; climate falls back to 'hour' when 5-minute returns `{}`; a WS failure is logged once and the previous payload is kept.
- [ ] FAIL → implement → PASS; commit.

### Task 5: Undo window

**Files:** Create `solution/src/undo.js`; Test `tests/undo.test.js`.

**Interfaces:** `createUndoQueue({ undoMs, run, setTimeoutImpl = setTimeout, clearTimeoutImpl = clearTimeout, now = Date.now, onChange })` → `{ start(key, { immediate = [], deferred = [], revert = [], meta }) → { key, expiresAt } | null, cancel(key) → boolean, list() → [{ key, expiresAt, meta }], setUndoMs(ms) }`. `run(calls)` executes calls in order (provided by the server). `start` returns null if `key` is already pending (second tap does nothing). `immediate` runs at start; `deferred` runs at expiry; `cancel` clears the timer and runs `revert`. `onChange()` fires on start/expire/cancel.

- [ ] Tests (fake timers): start → immediate ran, deferred not yet; after `undoMs` deferred ran once; second start same key during the window → null and nothing extra runs; cancel → revert ran, deferred never runs; cancel after expiry → false; `list()` contents and `expiresAt`.
- [ ] FAIL → implement → PASS; commit.

### Task 6: Server wiring

**Files:** Modify `solution/src/server.js`, `solution/src/main.js` (nothing new beyond wiring), `tools/dev.js` if needed; Test `tests/server.test.js`.

**Interfaces:** Consumes Tasks 1–5. WS out: `{type:'view', view, haConnected}` (View v2), `{type:'energy', energy}`, `{type:'climate', climate}`, `{type:'undo', items:[{ key, expiresAt, meta }]}`, `{type:'heartbeat', haConnected}`, `{type:'error', message, intentType}`. WS in: `{type:'intent', intent}`, `{type:'undo_cancel', key}`. Undoable intents go through the queue with keys and metas: `presence_button` → key `presence`, deferred = the script call, meta `{ kind: view.presence }`; `all_lights_off` → key `lights_off`, immediate = turn_off calls, revert = turn_on for the lights that were on (from the view at start), meta `{ kind:'lights_off' }`; `all_covers` → key `covers_open|covers_close`, deferred = the cover call, meta `{ kind:'covers', action }`. Undo duration = `config.ui.undoSeconds`·1000 (updated on settings save). Stats poller started on boot and on HA reconnect, restarted on settings save; last energy/climate payload sent to every newly connected client. `/api/entities` accepts `domain=sensor` with optional `device_class=power|energy|temperature|humidity` (filters on `attributes.device_class`). New snapshot on connect includes the current undo list.

- [ ] Tests: WS `presence_button` → `{type:'undo'}` broadcast and `callService` called only after the window (fake timers or small `undoSeconds` override); `undo_cancel` → never called; a second client sees the undo item; `all_lights_off` → immediate calls, revert on cancel; `/api/entities?domain=sensor&device_class=power`; new client receives last `energy`/`climate`; `callService` rejection → `{type:'error'}` to that client only.
- [ ] FAIL → implement → PASS; commit.

### Task 7: Dev fake HA, brand assets and fonts

**Files:** Modify `tools/fake-ha.js`, `tools/dev.js`; Create `solution/public/fonts/` (Bricolage Grotesque 600/800 + Figtree 400/500/700 woff2, `OFL.txt`), `solution/public/fonts.css`, `solution/public/img/` (copied from `brand/final/`: `lockup-opossum-tana-small-on-dark.svg`, `scene-casetta-on-dark.svg`, and the parent `mascot-playing-dead-on-dark.svg` from `brand/final/parent/svg/`), favicons/PWA icons from `brand/final/exports/web/` plus `solution/public/manifest.webmanifest`; `tools/sync-brand.js` (copies those files; run manually after a brand rebuild); Test `tests/assets.test.js`.

**Interfaces:** Fake HA seeds: the default config's lights (Sala's `light.luci_sala` as a group of rgb/ct members, Studio `light.scrivania` dimmable ct), covers with `current_position` that move over 4 s via `opening/closing`, `group.residenti` with `person.marco` home, presence automations, `sensor.fake_*` power/energy/temperature/humidity sensors with device_class, and responses to `recorder/statistic_during_period` / `recorder/statistics_during_period` (synthetic but plausible: hourly kWh, 24 h temperature curves). `npm run dev` writes a dev config that points energy/climate fields at the fake sensors.

- [ ] Download the fonts once (owner-approved): request the Google Fonts css2 API for `family=Bricolage+Grotesque:wght@600;800&family=Figtree:wght@400;500;700` with a modern browser User-Agent, download the referenced latin + latin-ext woff2 files, write `fonts.css` with matching `@font-face` rules (`font-display: swap`) pointing at local files, add the OFL 1.1 text.
- [ ] Tests: every asset referenced by `index.html`/`fonts.css`/manifest exists; `fonts.css` contains no `http`; SVG mascots have no `<title>` (strip it in sync-brand) so they can be `aria-hidden`.
- [ ] Verify `npm run dev` serves `/img/scene-casetta-on-dark.svg` and the fonts (200). Commit.

### Task 8: Frontend shell (layout, header, pager, swipe, idle ring, offline, toast/undo bar)

**Files:** Rewrite `solution/public/index.html`, `solution/public/panel.css` (tokens + shell), `solution/public/panel.js` → becomes `app.js` (WS client, store, pager, swipe, idle timer, offline, toast, undo bar); Create `solution/public/icons.js` (inline monoline SVG strings: bulb on/off, shutter open/closed/half/moving, sliders, weather conditions, drop, thermometer, chevrons, bolt, check); Modify `solution/public/format.js` (+ tests in `tests/format.test.js`).

**Interfaces:** Store: `{ view, haConnected, energy, climate, undo, lastMessageAt, page }`; pages register `render(store, send)` (Tasks 9–12). `send(intent)`; `sendUndoCancel(key)`. format.js additions (all pure, tested with the exact copy from Global Constraints): `presenceCopy(view) → { line, sub, button: null|{ label, kind:'leave'|'arrive' } }` (guests = `!automationsOn` overrides line/sub only), `roomStateText(room)`, `coverWord(cover)`, `countsLine(view)`, `undoText(meta, secondsLeft)`, `meterCopy(energy)` → `{ message, tier }`, `casaStrip(view)` → null below 90 %, `fmtKw(w)`, `fmtW(w)`, `fmtKwh(k)`, `fmtTemp(t)` (real minus), `fmtHum(h)`, `fmtClock(d)`, `fmtDate(d)` ("lunedì 14 dicembre"), `weatherLine(w, showRain)`.
- Header: small lockup · weather icon + min/max (+ rain only if `ui.showRain` and a value exists) · date + clock.
- Pager "Casa · Energia · Clima" (segments ≥ 120 × 48, ≥ 24 px clear above). Swipe ≥ 60 px mostly horizontal anywhere except elements marked `data-owns-drag`; a swipe cancels its tap.
- Idle: return to Casa after `ui.homeAfterSeconds` without touches; ring = 4 px path around the panel edge (top-centre, clockwise, pesca over `--border`), CSS transition linear over the duration, reset on any touch; hidden on Casa, while a chart cursor is active, offline.
- Offline: banner pushes layout down; text "Non sento Home Assistant. Riprovo da solo."; all pages greyed and inert; stamps "Ultimo dato: HH:MM".
- Undo bar: shows the first undo item with countdown text from `undoText`, a shrinking line, "Annulla" ≥ 48 px → `undo_cancel`.
- [ ] format tests first (FAIL → PASS); build the shell; browser check with `npm run dev` at 1280×800: pager taps, swipe, idle ring with a 15 s setting, offline (stop fake HA) → banner and greyed pages; no scroll at 1280×800 and 960×600. Commit.

### Task 9: Casa page

**Files:** Create `solution/public/casa.js`; Modify `panel.css`.

**Interfaces:** Consumes the store (View v2) and `send`. Left: `scene-casetta-on-dark.svg` (or playing-dead when offline, `aria-hidden`), presence line/sub from `presenceCopy`, the big button (pesca for leave/arrive; absent for others/unknown) → `presence_button`, the "Ospiti in casa" switch (on = `!automationsOn`; toggling sends `presence_automations {on: !guests}`; cream knob on pesca-outlined track / `--border-strong` outline off). Right: 2×4 room cards (`minmax(0,1fr)` columns): bulb (room colour when lit), name (ellipsis), `roomStateText`, corner climate badge (V1) when the room has climate, shutter chip (state word + icon; tap: open↔close via `cover`, moving → `cover stop`), "regola" button (`aria-label="Regola luci"`) when `adjustable`, brightness bar when dimmable and lit; the action zone never toggles the card; lit = pesca inset border + glow, off = 1 px `--border` hairline. Bulk row: "Spegni tutte · {roomsOnCount}", "Apri tutte", "Chiudi tutte". Energy strip under the header from `casaStrip` (tap → Energia). Pending: optimistic state + 50 % border until the next view confirms; 3 s without confirmation or an `error` → revert + toast "Non ha risposto. Riprova.". Panel-sent cover commands show "si apre…/si chiude…" until the cover's state changes (max 60 s).
- [ ] Browser checks with `npm run dev`: every presence state (edit fake HA states via its control endpoint or WS), guests on keeps the big button, others → no button, undo bar on "Esco di casa" and nothing reaches fake HA until 10 s, Annulla cancels; cover moving + stop; partial shutter "a metà"; energy strip at 94 % and 105 %; no element overflows its card (`getBoundingClientRect`). Screenshots to `.superpowers/` (not committed). Commit.

### Task 10: "Regola" sheet

**Files:** Create `solution/public/sheet.js`; Modify `panel.css`.

**Interfaces:** `openSheet(roomName)`; rows: "Tutte" (when ≥ 2 dimmable lights) → `room_brightness`; one row per light: slider (56 px track, drag + tap-to-set; sends `light_brightness` at most every 250 ms per light plus the final value on release) or "solo acceso/spento", colour swatch (rounded square 12 px; only for `colorMode` lights; "Tutte" swatch neutral when colours differ), on/off button (`light_toggle`). Swatch tap opens the preset row under that light: whites only for `ct`, all presets for `rgb`, from `view.presets`; selected ring cream; tap → `light_color`. Auto-close after 10 s idle (20 s while a preset row is open), any touch inside resets; thin shrinking bar; "Chiudi"; tap outside closes.
- [ ] Browser checks on Sala (group with rgb + ct members) and Cucina (two non-dimmable lights): slider traffic ≤ 4 msgs/s (count WS frames), presets apply in fake HA, auto-close timings. Commit.

### Task 11: Energia page

**Files:** Create `solution/public/energia.js`; Modify `panel.css`.

**Interfaces:** Consumes `view.energy` (instant) and `store.energy` (statistics). Meter card: "Al contatore adesso", kW one decimal, "{p}% di {l} kW", gauge to 120 % with a 100 % limit tick, `meterCopy` tiers (calm muted, watch pesca line, near pesca number+line no glow, over cream/plum inversion). Wide card: Oggi (+ "{±x} rispetto al solito" in pesca when > 0) · Questo mese ("{d} al giorno") · Garage (W now, kWh today); "Oggi, ora per ora" bars (≥ 60 % opacity; above-average > 30 % and > 0,2 kWh in pesca; current hour cream outline + "adesso"; future stubs), cream step line = `avgHourly`, gridline "1 kWh", x-labels "00 06 12 18" (15 px), legend "oggi · sopra la media · media ultimi {N} {giorno}". Right: "Chi consuma in casa" sorted by W with mini-bars (muted) + "Altro". Cards stretch to equal bottoms. Missing statistics → "—" and empty chart.
- [ ] Browser checks with fake data at 41 %, 78 %, 94 %, 149 % (garage 4 kW): tiers, copy, alignment of column bottoms (equal `getBoundingClientRect().bottom`). Commit.

### Task 12: Clima page

**Files:** Create `solution/public/clima.js`; Modify `panel.css`.

**Interfaces:** Consumes `store.climate` and `view.rooms[].climate`, `view.outside`. Chip strip: one chip per room with climate (colour bar, name, temperature, humidity with drop icon, check/visibility affordance; tap hides/shows its line) + "Fuori · {label}" chip (plain surface, non-interactive). Chart "Ultime 24 ore" with "Temperatura / Umidità" segmented switch; y labels on the right (1° / 5 % steps); ticks at real full hours every 4 h + "adesso"; drawn at real pixel size (no non-uniform scaling); outside not plotted. The chart element has `data-owns-drag`; press/drag → dashed cursor, dots with 2 px plum ring, cream tooltip (12 px radius) with time and values, flips below when lines are in the top third; disappears 4 s after release; pauses the idle timer while active.
- [ ] Browser checks: drag across the chart never changes page; tooltip values match the series; switch to Umidità; hide a room. Commit.

### Task 13: Settings page v2

**Files:** Modify `solution/public/settings.html`, `settings.js`, `settings-model.js`, `settings.css`; Test `tests/settings-model.test.js`.

**Interfaces:** Consumes `/api/entities` (incl. `domain=sensor&device_class=…`) and the Config v2 shape. New sections: per room "Sensore temperatura" / "Sensore umidità" (optional selects); "Fuori": temperature + humidity sensors + city label; "Energia": Totale potenza/energia, Garage potenza/energia, Sotto-misuratori (multi), "Limite contratto (kW)", "Giorni per la media"; "Colori": editable list of whites (nome + kelvin) and colours (nome + colour input), add/remove, max 12, id derived from the name (lowercase, `[a-z0-9_]`, unique); "Pannello": "Tempo per annullare (s)", "Ritorno a Casa dopo (s)", "Mostra pioggia". `buildPayload` round-trips every field. Validation errors from the server shown as today.
- [ ] Tests for new settings-model helpers (`slugId(name, taken)`, preset add/remove/limit, payload round-trip of all new fields). Browser check: change the undo time to 5 s and see the panel use it; add a preset and see it in the sheet. Commit.

### Task 14: Docs, cleanup and deploy prep

**Files:** Modify `README.md`, `CHANGELOG.md`, `CLAUDE.md` (if commands changed), `deploy/server/README.md` (if anything changed); delete obsolete frontend files replaced in Tasks 8–12 (old `panel.js` pieces) only if no longer referenced.

- [ ] `npm run test:all` green; `deploy.bat --dry-run` still valid; screenshots of the three pages at 1280×800 for the owner (not committed). Commit. The real deploy (`deploy.bat`), the Settings migration on the NAS and the tablet viewport check happen with the owner after the final whole-branch review.
