# Entrance Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A LAN-only "ingresso" Docker container (Node backend + plain HTML panel) deployed to the Synology NAS, plus the HA changes and the no-root tablet hardening from the spec.

**Architecture:** One Node 22 process holds the HA token, keeps one WebSocket to HA, caches only configured entities, and pushes a computed view to the panel over its own WebSocket; the panel sends intents that the backend checks against an allowlist. Config lives in `/data/config.json`. HA keeps the logic for "leaving"/"arriving" in two scripts. The repo follows `solution-deploy-layout`: `solution/` is the only thing shipped; `deploy.bat` pushes it over SSH/SFTP and runs it as a single container.

**Tech Stack:** Node 22 LTS (alpine), `ws` as the only runtime dependency, `node:test`, vanilla HTML/CSS/JS, Python 3 + paramiko for `deploy/server/deploy.py`, HA YAML, adb (platform-tools) from Windows.

**Spec:** `docs/specs/2026-12-14-entrance-panel-design.md`

## Global Constraints

- The container's only env is `HA_TOKEN` (+ optional `HA_URL`, default `http://192.168.1.10:8123`), from the gitignored `deploy/server/deploy.config.json`; publish `8125:8125`; volume `/volume1/docker/ingresso_state:/data`; restart `unless-stopped`.
- HA URL is never editable from `/settings`; `/settings` and `/api/settings` return 403 to `config.tabletIp`.
- Backend never offers a generic call-service path: every HA call comes from `resolveIntent()`.
- Panel copy (Italian, verbatim): "Esco di casa", "Esco · altri in casa", "Sono a casa", "Automazioni sospese", "Automazioni presenza sospese", "Altri in casa — nessuna azione", "Connessione persa — riprovo…", "N luci accese", "Tutte spente", "Tapparelle: N aperte", "Spegni tutte", "Apri tutte", "Chiudi tutte".
- Layout A, landscape 1280×800, no scroll; touch targets ≥ 64 px, chips ≥ 48 px; key numbers ≥ 40 px, labels ≥ 18 px, nothing < 14 px; state = colour + word; no running animations; all assets local.
- Stale data: no HA/backend connection for > 15 s → banner + greyed states.
- Presence: "home" means person state === `home`; members come from `group.residenti`.
- Weather: `weather.get_forecasts` (type `daily`) every 30 min.
- Every task ends with the `land` flow: `npm test` green, CHANGELOG `## Unreleased` + README updated, stage by path, `git commit -F <scratchpad msg>`, **no AI attribution** in commits, tags, or files. No remote yet → land locally on `main`.
- Releases only on the user's request via `cut-release` (`CHANGELOG.md` + `VERSION`, tag `vX.Y.Z`).
- Nothing is changed in HA, on the NAS, or on the tablet without the user's go-ahead at that task.

## Review Focus

- A configured entity becomes `unavailable`/`unknown` or is deleted → shown as "n/d", not counted as on/open, no crash (test in Task 3).
- HA restarts or the token is revoked (`auth_invalid`) → banner on the panel, reconnect with backoff capped at 30 s, no tight loop (test in Task 2).
- A person in another zone (e.g. `Lavoro`) or `unknown` → counted as not home (test in Task 3).
- Double tap on the presence button → the script runs once (3 s backend debounce, test in Task 4).
- `/data/config.json` missing or corrupt → seed defaults are used and logged; invalid saves are rejected with a message (test in Task 1).

---

### Task 1: Repo skeleton + config store
**Files:** `.gitignore` (`deploy/server/deploy.config.json`, `deploy/*.tar`, `node_modules/`, `.superpowers/`, `.env`), root `package.json` (`"test": "node --test tests/"`), `VERSION` (`0.0.0`), `CHANGELOG.md` (`## Unreleased` / "Next version: 0.1.0"), `README.md`, `CLAUDE.md` (test command, layout, no-attribution rule), `solution/package.json`, `solution/src/config.js`, `solution/src/default-config.js`, `tests/config.test.js`.
**Interfaces:** Produces `loadConfig(path): Config`, `saveConfig(path, cfg): void`, `validateConfig(cfg): string[]`. `Config = { tabletIp, weather, residentiGroup, leaveScript, arriveScript, presenceAutomations: string[], rooms: [{name, lights: string[], covers: string[]}] }`. Defaults = spec §7 + `script.esci`, `script.rientra`, `group.residenti`, `[automation.i_m_leaving_home, automation.i_m_coming_home]`.
- [ ] `git init` on `main`, then branch `feat/panel`. Tests: missing file → defaults; corrupt JSON → defaults; `validateConfig` flags a room without a name, a non-`light|switch` light id, a non-`cover` cover id.
- [ ] `npm test` → FAIL; implement; → PASS; land.

### Task 2: HA WebSocket client
**Files:** `solution/src/ha-client.js`, `tests/ha-client.test.js` (fake HA on `ws.WebSocketServer`).
**Interfaces:** Produces `class HaClient extends EventEmitter`: `new HaClient({url, token})`, `start()`, `getStates(): Promise<State[]>`, `callService(domain, service, {target, data, returnResponse}): Promise<any>`; events `connected`, `disconnected`, `auth_invalid`, `state_changed(entityId, newState)`.
- [ ] Tests: auth handshake; subscribe to `state_changed`; reconnect delays 1, 2, 4 … capped at 30 s; `auth_invalid` emits and retries only every 60 s. FAIL → implement → PASS → land.

### Task 3: View model (pure)
**Files:** `solution/src/view-model.js`, `tests/view-model.test.js`.
**Interfaces:** Produces `buildView(config, statesById, weatherSummary): View`, `View = { lights: {onCount, rooms: [{name, on, available}]}, covers: {openCount, items: [{entityId, name, state}]}, presence: 'leave'|'others'|'arrive'|'suspended', automationsOn: boolean, weather }`.
- [ ] Tests: 4 rooms on → onCount 4; `unavailable` light → not counted, `available:false`; residenti 1 home → `leave`, 2 → `others`, 0 → `arrive`; person at `Lavoro` → not home; either presence automation `off` → `suspended`. FAIL → implement → PASS → land.

### Task 4: Intents + allowlist
**Files:** `solution/src/intents.js`, `tests/intents.test.js`.
**Interfaces:** Produces `resolveIntent(config, view, intent): ServiceCall[]` (throws `IntentError`); intents `toggle_room`, `all_lights_off`, `cover {entityId, action}`, `all_covers {action}`, `presence_button`, `presence_automations {on}`; `createDebouncer(ms = 3000)`.
- [ ] Tests: entity not in config → `IntentError`; `presence_button`: `leave` → `script.turn_on script.esci`, `arrive` → `script.rientra`, `others`/`suspended` → `[]`; `switch.*` in a room → `switch` domain; second `presence_button` within 3 s → `[]`. FAIL → implement → PASS → land.

### Task 5: Weather summary
**Files:** `solution/src/weather.js`, `tests/weather.test.js`.
**Interfaces:** Produces `summarizeWeather(state, dailyForecast): {condition, temp, min, max, rainPct}`, `startWeatherPolling(ha, entityId, onUpdate, everyMs = 1800000)`.
- [ ] Tests on a recorded `weather.get_forecasts` response; empty forecast → min/max/rain `null`. FAIL → implement → PASS → land.

### Task 6: HTTP + panel WebSocket server
**Files:** `solution/src/server.js`, `solution/src/main.js`, `tests/server.test.js`.
**Interfaces:** Consumes Tasks 1–5. Produces `GET /`, `GET /healthz` (`{ha:'connected'|'down', lastEventAgeS, version}`), `GET /settings`, `GET|PUT /api/settings`, `GET /api/entities?domain=`, WS `/ws` (`{type:'view', view}`, `{type:'error', message}`; inbound `{type:'intent', ...}`). Version read from `VERSION` copied into the image at build (fallback `dev`).
- [ ] Tests: `/api/settings` from `tabletIp` → 403; PUT invalid → 400 + errors; a WS client gets `view` on connect and after a fake `state_changed`. FAIL → implement → PASS → land.

### Task 7: Panel frontend (Layout A)
**Files:** `solution/public/index.html`, `panel.css`, `panel.js`, `icons/*.svg` (local MDI subset).
- [ ] Build to spec §5 and the Global Constraints; optimistic press state reverting with a toast on `error`; stale banner after 15 s.
- [ ] Verify with a local backend in Chrome at 1280×800 and 960×600: no scroll, Italian labels exact, banner appears when the backend stops; screenshots to the user; land.

### Task 8: Settings page
**Files:** `solution/public/settings.html`, `settings.js`.
- [ ] Room editor (add/remove/reorder, pickers from `/api/entities`), weather + scripts pickers, read-only Residenti list linking to HA helpers, version in the footer. Verify: add a light → the panel updates without reload; land.

### Task 9: Docker image + deploy script (solution-deploy-layout)
**Files:** `solution/Dockerfile` (node:22-alpine, non-root, `HEALTHCHECK` on `/healthz`), `solution/.dockerignore`, `deploy/server/deploy.py`, `deploy/server/deploy.config.example.json`, `deploy/server/requirements.txt` (paramiko), `deploy/server/test_deploy.py`, `deploy.bat`.
**Interfaces:** Pure helpers `build_run_command(cfg) -> list[str]`, `mask_command(argv) -> list[str]` (masks `TOKEN|PASSWORD|KEY|SECRET`), `build_local_build_command(cfg)`, `build_load_command(cfg, tar)`, `detect_version(cfg) -> str | None`, `state_paths(cfg)`; CLI `--help --dry-run --probe --local-build --clear-data` (typed `GO`).
- [ ] pytest for the pure helpers (`HA_TOKEN` masked; version `None` → only `:dev`; `0.1.0` → dual tag + OCI label). FAIL → implement → PASS.
- [ ] With the user: fill in `deploy.config.json` (SSH user, `sftp_dir /docker/ingresso`, `remote_dir /volume1/docker/ingresso`, `docker /usr/local/bin/docker`, env `HA_TOKEN`), run `deploy.bat --probe`, then `--dry-run`, then a real deploy on a yes. Verify: `/healthz` is `connected` and the panel loads at `http://192.168.1.10:8125/` from the PC. Land.

### Task 10: Home Assistant changes (user applies or approves each)
**Files:** `deploy/ha/scripts.yaml` (`esci` with the Residenti guard, `rientra`), `deploy/ha/automations-presence.yaml` (triggers kept, call the scripts, `last_triggered` 10-min skip), `deploy/ha/watchdog.yaml`, `deploy/ha/README.md`.
- [ ] Create a dedicated token; create the `Residenti` group helper (person.marco); remove `cover.rolling_shutter_switch_1_window_covering` from `cover.tapparelle`.
- [ ] Verify in HA: `script.esci` with 2 people home does nothing, with 1 it runs; the watchdog reloads the tablet when its page is changed by hand. Land.

### Task 11: Tablet hardening (adb, no root)
**Files:** `deploy/tablet/01-inventory.ps1`, `02-debloat.ps1` (list approved by the user), `03-settings.ps1`, `restore.ps1`, `README.md` (Fully Kiosk + FRITZ!Box steps), `tablet-setup.bat`.
- [ ] Install platform-tools (ask before downloading); export Fully settings; inventory packages → show the debloat list → apply on a yes.
- [ ] Update WebView, then disable the Play Store; `wifi_sleep_policy 2`; whitelist Fully in deviceidle; fixed IP on the FRITZ!Box; Fully start URL `http://192.168.1.10:8125/`.
- [ ] Measure the real viewport in Fully (`innerWidth/innerHeight`, `devicePixelRatio`); adjust Task 7 sizes if it isn't 1280×800.
- [ ] Verify over 48 h: no Play pop-ups, Wi-Fi drops recovered by the watchdog (HA logbook), panel never stale > 1 min. Land.

### After Task 11
- Ask the user whether to cut `v0.1.0` with `cut-release`; on a yes, redeploy so the image carries `ingresso:0.1.0`.
- Optional (only if the user confirms a spare smart plug): battery charge automation, 80 % off / 30 % on.
