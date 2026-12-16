# Entrance Panel — Design

Date: 2026-12-14 · Status: draft for approval

## 1. Intent

A dedicated wall tablet in the home entrance that answers one question in a few seconds on the way out (and in): *is the house in the state I want, and can I hand it over to automation?* It must run unattended for months: no Play Store pop-ups, no "connection lost", no walking over to fix it.

Today the tablet (AWOW CreaPad 1003 EEA, Android 11) runs Fully Kiosk Browser on the general-purpose HA dashboard `dashboard-principale`. It works "ok" but: Wi-Fi drops, Google Play error pop-ups appear, and responses are slow.

## 2. Goals, non-goals, anti-goals

**Goals**
- One screen, no scrolling, readable at ~1 m: clock, weather, lights status, shutters status, a presence-aware leave/arrive button.
- Instant feel on a low-end tablet.
- Entities are editable later (add a light, swap an entity) without touching code.
- Tablet self-heals: comes back by itself after Wi-Fi loss, browser hang, reboot, power cut.
- "Leave" routine never fires on people still at home.

**Non-goals**
- Root (explicitly deferred by the user).
- Remote/internet access to the panel or its settings — LAN only.
- Energy graphs, history, cameras, media control.
- Replacing `dashboard-principale` (stays as is for PC/phone).

**Anti-goals** (it "works" but has failed if…)
- The HA token can be read from the tablet or by anyone browsing the LAN.
- A guest at the door can reach settings or arbitrary HA entities.
- The screen silently shows stale states as if they were live.
- It is slower than today's dashboard.

## 3. Constraints

- Tablet: AWOW CreaPad 1003 EEA, Android 11, no root, landscape. Assumed 10.1″ 1280×800; actual CSS viewport (devicePixelRatio) to be measured on the device in Fully Kiosk before final sizing.
- HA runs in Docker on the user's Synology NAS at `192.168.1.10:8123`. HA UI is in Italian; panel UI in Italian.
- Router: FRITZ!Box 4060.
- The new app runs as a second Docker container on the same NAS.
- Fully Kiosk Browser stays as the kiosk shell; it is already integrated in HA (`*.creapad_1003_eea_*` entities: restart browser, restart device, screen on/off, brightness, battery, plugged-in, current page…).
- Existing HA automations to respect: `I'm Leaving Home` (zone leave of `person.marco`, 5-min delay, closes shutters…), `I'm Coming Home` (zone enter, waits for entrance motion, opens shutters, lights on), `Tablet ScreenOn` / `Tablet ScreenOff` (entrance motion → screen).

## 4. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| 1 | New lightweight HA (Lovelace) dashboard with HACS cards | Native auth, UI-editable; but heavy HA frontend on weak tablet, design limited |
| **2** | **Custom web app in its own Docker container talking to HA API** | Fastest, full design control, flexible; we own the code; token must be protected |
| 3 | Lovelace dashboard with one custom JS card | Keeps HA auth, but still loads full HA frontend *and* we maintain code |

**Chosen: 2** (user's choice — flexibility). The token-exposure risk is solved by keeping the token server-side in the container (backend-for-frontend), see §6.

## 5. Screen design (Layout "A", user-chosen)

Landscape, two equal columns, no scroll, dark theme.

```
┌──────────────────────────┬──────────────────────────┐
│ 08:42                    │ 💡 4 luci accese          │
│ Lunedì 14 dicembre       │ [Bagno][Sala][Cucina]…    │
├──────────────────────────┤ [   Spegni tutte   ]      │
│ 🌤 -0,2°  min -1 / max 6  ├──────────────────────────┤
│ Pioggia 10%              │ 🪟 Tapparelle: 2 aperte   │
├──────────────────────────┤ [Sala][Studio][Bagno]…    │
│                          │ [▲ Apri tutte][▼ Chiudi]  │
│   🚪 ESCO DI CASA         │                          │
│                          │                          │
└──────────────────────────┴──────────────────────────┘
```

**Left column**: clock + date; weather (icon, current temp, today min/max, rain probability); the big presence button (fills remaining height).

**Right column**:
- *Lights card*: headline = count of lights on ("4 luci accese" amber / "Tutte spente" green). One chip per room that has ≥1 light on is highlighted; tap a chip = toggle all lights of that room. "Spegni tutte" turns off every configured light.
- *Shutters card*: headline = count open; one chip per shutter (open = blue, closed = grey), tap chip = open if closed / close if open; "Apri tutte" / "Chiudi tutte".

**Presence button** — three states, driven by the configured persons:

| Persons at home (configured list) | Button | Colour | Action |
|---|---|---|---|
| exactly 1 (you, about to leave) or the rest are away | "Esco di casa" | red | run leave script |
| ≥ 2 | "Esco · altri in casa" | grey | leave script is **not** run; tapping shows a short note "Altri in casa — nessuna azione" |
| 0 | "Sono a casa" | green | run arrive script (fallback for when GPS is late) |
| any, **presence automations suspended** | "Automazioni sospese" | grey | nothing runs |

**Guests toggle ("Automazioni presenza")** — user's choice. Guests have no `person.*` entity, so presence alone can't protect them. A toggle under the presence button turns `automation.i_m_leaving_home` and `automation.i_m_coming_home` off/on in HA (exactly what the user does by hand today). While off: an amber banner "Automazioni presenza sospese" stays visible across the top of the left column, and the presence button is greyed. No automatic re-enable (my call — matches current habit; the banner is the reminder). State is read from the automations themselves, so turning them off/on from the HA app shows on the panel too.

The person-count guard (§8.2) stays for tracked people (family members added later as `person.*`).

**Tablet best practices applied**
- Touch targets ≥ 64 px (well above 48 dp guideline); chips ≥ 48 px tall.
- Type: clock/headline numbers ≥ 40 px; room names/labels ≥ 18 px; nothing below 14 px.
- State shown by colour **and** word (never colour alone).
- Optimistic UI: a tap gives immediate visual feedback (pressed/pending), then reconciles with HA state; reverts with a small error toast if the call fails.
- Staleness: if the live connection is lost > 15 s, a visible banner "Connessione persa — riprovo…" and states are greyed. Never show stale data as live.
- No continuous animations; no web fonts from the internet; all assets local.
- Night: screen on/off and brightness stay handled by the existing HA motion automations + Fully Kiosk.

## 6. Architecture

```
Tablet (Fully Kiosk)  ──HTTP/WebSocket──►  "ingresso" container (NAS)  ──WebSocket API + token──►  Home Assistant
  static page only                          • holds token                                         (unchanged)
                                            • allowlist of entities/actions
                                            • config in /data volume
PC browser ──► http://192.168.1.10:<port>/settings
```

- **Runtime**: Node.js LTS (alpine image), single process. Frontend: plain HTML/CSS/JS, no build step, no framework.
- **Container config** contains only: the HA token (env `HA_TOKEN`), the port mapping, and the `/data` volume — deployed by `deploy.bat` (see §10). Everything else lives in the app.
- **HA connection**: backend opens one WebSocket to HA (`ws://192.168.1.10:8123/api/websocket`, default; editable in settings), subscribes to `state_changed`, keeps a state cache of configured entities only, auto-reconnects with backoff.
- **Client protocol**: backend pushes a compact JSON snapshot + diffs to the page over its own WebSocket. Page sends intents: `toggle_room_lights(room)`, `all_lights_off`, `cover(entity, open|close)`, `all_covers(open|close)`, `presence_button`.
- Additional intent: `presence_automations(on|off)` → `automation.turn_on/turn_off` on the two presence automations (guests toggle, §5).
- **Allowlist**: backend only executes intents that resolve to entities/scripts present in the config. No generic "call any service" path.
- **Weather**: `weather.get_forecasts` (daily) called by the backend every 30 min (HA no longer exposes forecast as an attribute); current values from the entity state.
- **Presence logic** lives in the backend (count configured persons with state `home`) — the button decides which script to call; the scripts themselves are in HA (below).
- **Health**: `/healthz` endpoint (HA connected? last event age) for Docker healthcheck; container `restart: unless-stopped`.

### Settings page

- At `/settings`, LAN only, **not linked from the tablet UI** (no gesture to open it), no PIN (user's call: LAN is enough).
- Token-exfiltration guard (my call): the **HA URL is not editable in settings** — default `http://192.168.1.10:8123`, overridable only by an optional `HA_URL` env var in compose. Otherwise anyone on the LAN could repoint the backend at their own server and receive the token. `/settings` also refuses requests from the tablet's IP (fixed IP, §9.4). FRITZ!Box guest Wi-Fi is isolated from the LAN by default — keep guests on it.
- Simple form, pre-filled from §7:
  - persons to check: read-only view of `group.residenti` members (edited in HA, see §8.2)
  - rooms: name, order, lights (multi-select from `light.*` / `switch.*`), shutter(s) (from `cover.*`); add/remove/reorder rooms
  - weather entity
  - leave script, arrive script
- Entity pickers are fed live from HA (friendly name + entity id). Saved to `/data/config.json`; changes pushed to the tablet without reload.

## 7. Initial entity selection (picked with user)

| Room | Lights | Shutter |
|---|---|---|
| Ingresso | `light.switch_2_lightbulb` | – |
| Sala | `light.switch_1_lightbulb`, `light.luci_sala` (group: divano, tv, tavolo, switch_12) | `cover.rolling_shutter_switch_4_window_covering` |
| Cucina | `light.switch_7_lightbulb`, `light.switch_5_lightbulb` | – |
| Studio | `light.scrivania` (group: dx, sx, pc) | `cover.studio_tapparelle_studio` |
| Camera | `light.switch_8_lightbulb` | `cover.rolling_shutter_switch_3_window_covering` |
| Bagno | `light.switch_6_lightbulb`, `light.switch_9_lightbulb` | `cover.rolling_shutter_switch_2_window_covering` |
| Disimpegno | `light.switch_3_lightbulb` | – |
| Terrazza | `light.switch_10_lightbulb` | – |

- Studio wall switch `light.switch_4_lightbulb` removed (user).
- Weather: `weather.forecast_home`. Persons: `person.marco`.
- Excluded: currently unavailable entities (Soffitto Sala, Tavolo 1/2/3, Luce Soffitto Cucina, Luce Su/Giù, 3-gang switch) and the terrace awning switches.

## 8. Home Assistant changes

1. **Scripts** `script.esci` and `script.rientra`: move the actions of `I'm Leaving Home` / `I'm Coming Home` into them. Both automations then just call the scripts (keeping their triggers, the 5-min delay and the entrance-motion wait in the automation). One definition of "leaving" for GPS and button.
2. **"None of the others at home" guard** inside `script.esci`: abort if more than one configured person is home. Single source of truth for the person list (my call): a HA group helper `group.residenti`, which both the script and the panel read. Persons are added/removed in HA (Settings → Helpers → Residenti); the panel's settings page shows the current members read-only with a link to that helper. Guests are handled by the toggle in §5, not by this guard.
2b. **No double run** (my call): button and GPS automations call the same idempotent scripts (lights off, shutters close/open). The arrival automation adds a condition: skip if `script.rientra` ran in the last 10 minutes (`last_triggered`). The leaving automation has **no** cooldown (revised during build): `last_triggered` is set even when `script.esci` stops at the residenti guard, so a cooldown could skip a real departure; `script.esci` is idempotent, so a second run is harmless. `script.esci` takes `max_home` (0 from the GPS automation, 1 from the panel button).
3. **Dedicated long-lived token** for the panel (not the one shared with other apps), so it can be revoked alone.
4. Housekeeping: `cover.tapparelle` group references the non-existent `cover.rolling_shutter_switch_1_window_covering` — remove it.
5. **Watchdog automation** using the Fully Kiosk integration: if the tablet's `current_page` isn't the panel URL, or the device is unavailable for N minutes → `load_start_url` → `restart_browser` → `restart_device`, escalating; notify the user's phone if still down.

## 9. Tablet hardening (no root)

Done from the user's Windows PC with `adb` (Android platform-tools) over USB, then wireless.

1. **Inventory** installed packages; propose a debloat list to the user before acting. Disable with `pm disable-user --user 0` / `pm uninstall -k --user 0` (reversible with `cmd package install-existing`). Targets: AWOW extras, Google apps not needed, **Play Store** (after step 2), YouTube, etc. Keep: Android System WebView, Google Play Services only if Fully/WebView need it (verify).
2. **Update Android System WebView** once (newer engine = faster, fewer bugs), then disable Play Store auto-updates / Play Store itself → no more Play error pop-ups.
3. **Fully Kiosk Browser** (license assumed/checked): start URL `http://192.168.1.10:<port>/` (LAN IP — today it uses the external `synology.me` hostname, which routes every request out and back through the router); kiosk mode; launch on boot; auto-reload on network reconnect; reload on page error; "Keep screen on" off (screen managed by HA motion automations); disable status/nav bar. **No factory reset / no device-owner provisioning** (my call): `dpm set-device-owner` needs an account-free device, i.e. a wipe; debloat + Fully kiosk mode is enough to stop the pop-ups. Export Fully settings before touching anything.
4. **Wi-Fi drops** (separate issue from the URL): `settings put global wifi_sleep_policy 2` (never sleep), disable Android Wi-Fi power saving / "switch to mobile/better network" options, disable "Adaptive battery" and battery optimisation for Fully (`dumpsys deviceidle whitelist +de.ozerov.fully`); FRITZ!Box: fixed IP reservation, check band steering/mesh steering for this client, consider pinning it to 2.4 GHz; Fully option "Force Wi-Fi on/reconnect". Watchdog in §8 covers what remains.
5. **Battery health**: 24/7 at 100% risks swelling. Without root: a smart plug cycled by HA on `sensor.creapad_1003_eea_battery` (off at 80 %, on at 30 %). Requires a spare smart plug — **optional, not yet confirmed by the user; build only if one is available.**
6. **Backup**: export Fully Kiosk settings file and keep the adb command list in this repo so the tablet can be rebuilt from factory reset.

## 10. Repository layout (follows the user's `solution-deploy-layout` convention)

```
HA_Android_Dashboard/
  solution/                    THE Docker build context — only thing shipped to the NAS
    Dockerfile                 node:22-alpine, non-root, HEALTHCHECK /healthz
    package.json               runtime dep: ws
    src/                       backend (config, ha-client, view-model, intents, weather, server, main)
    public/                    panel + settings page (HTML/CSS/JS, local SVG icons)
  deploy/
    server/                    deploy.py (paramiko SFTP+SSH, single container), deploy.config.example.json,
                               deploy.config.json (gitignored: SSH creds + env {HA_TOKEN}), tests
    ha/                        HA YAML (scripts esci/rientra, presence automations, watchdog) + README
    tablet/                    Python adb tooling (deploy/tablet/tablet.py, Ruling R20: inventory, debloat, settings, restore) + Fully/FRITZ!Box README
  deploy.bat                   → python deploy/server/deploy.py  (supports --help, --dry-run, --probe, --local-build, --clear-data)
  tablet-setup.bat             → runs deploy/tablet scripts in order, each step confirmed
  tests/                       node:test suites for solution/src (not shipped)
  package.json (root)          dev-only: "test": "node --test tests/"
  docs/specs/                  this design
  CHANGELOG.md, VERSION, README.md, CLAUDE.md
```

- **"Docker config contains only the token"** is realised as: the container's only env is `HA_TOKEN` (+ optional `HA_URL`), set from the gitignored `deploy/server/deploy.config.json`. Everything else is in `/data/config.json` edited via `/settings`.
- **Orchestrator `container`** (single process, no sidecar). **Build `remote`** by default on the NAS; `--local-build` available (Windows Docker Desktop, `--provenance=false`, same amd64 arch — verify NAS arch with `--probe`).
- **Synology specifics** (from the skill's gotchas): `docker` at `/usr/local/bin/docker`; SFTP path (`/docker/ingresso`) ≠ shell path (`/volume1/docker/ingresso`) → `sftp_dir` vs `remote_dir`; persistent state on `/volume1/docker/ingresso_state:/data`, outside the build dir, never wiped by a redeploy; `--clear-data` requires typed `GO`.
- **Version stamping**: image tagged `ingresso:dev` + `ingresso:<VERSION>` and OCI label; version also shown in the settings page footer and `/healthz`.

## 12. Delivery & releases

- Git repo initialised at the start; work happens on a feature branch; each completed task lands through the user's **`land`** flow: full test suite (`npm test`) green, README/CLAUDE.md/CHANGELOG `## Unreleased` updated, stage by path, commit via `-F` message file, **no AI attribution anywhere** (the user's land rule overrides harness attribution).
- No git remote exists yet; push/merge/cleanup steps of `land` apply once the user adds one (e.g. a private GitHub repo) — until then landing is local (merge to `main`).
- **Releases** use the user's **`cut-release`** Markdown layout: `CHANGELOG.md` with `## Unreleased` + "Next version: 0.1.0", and a root `VERSION` file; annotated tags `vX.Y.Z`. A release is cut **only when the user asks** (planned: `v0.1.0` after the panel runs 48 h on the tablet). Release asset: none (the shipped artefact is the image built on the NAS by `deploy.bat`).

## 11. Left to the builder

- Exact WebSocket message shapes, reconnection timing, file structure inside `app/`.
- Docker network mode on Synology (port is 8125).
- Final pixel sizes after measuring the real viewport.
- Visual polish within Layout A (icons set — local SVG, e.g. Material Design Icons subset).
