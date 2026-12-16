# Guide

The full reference: what each page does, running it locally, Settings, deploy and tests. Start with the [README](../README.md) for the overview.

## The panel

Three pages, switched by the "Casa · Energia · Clima" pager or a horizontal swipe; after the configured idle time (default 60 s) the panel returns to Casa. The header shows the weather, date and clock. Nothing is loaded from the internet: fonts, icons and artwork are local files.

- **Casa**: house scene (lit, with a light string, while guests are in), presence line, one chip per resident (home / away) when the Residenti group has two or more people, "Esco di casa" / "Sono a casa" button, "Ho ospiti" button that pauses the presence automations and becomes an "Ospiti in casa · Fine" box (hidden when no presence automation is configured), 2 × 4 room cards (tap toggles the room's lights, or turns an off room on with its default scene; the last scene run shows as a tag; shutter chip opens/closes/stops; the light sheet shows the room's scenes as chips), "Spegni tutte", "Apri tutte", "Chiudi tutte", and an energy strip from 90 % of the contract limit.
- **Regola** sheet: "Regola luci" on a room card opens a sheet with a brightness slider, colour presets and on/off for each light, plus a "Tutte" row.
- **Energia**: power at the meter against the contract limit, today / this month / garage, today's hourly chart against the same-weekday average, and the sub-meters ("Chi consuma in casa"). After midnight, until fresh statistics arrive, today's figures read "—" and the chart is empty (and "Questo mese" too on the 1st) instead of showing yesterday as today.
- **Clima**: room temperature and humidity chips plus the outside values, and a 24 h chart (Temperatura / Umidità) with a touch cursor.

Undo window: "Esco di casa", "Sono a casa", "Spegni tutte" and "Apri/Chiudi tutte" run after a countdown (default 10 s) shown in an undo bar on every panel; "Annulla" from any panel cancels it (lights turned off at once are turned back on). The countdown runs on the server's clock (the tablet's offset is measured from each undo message). The big button names what it does: if presence changed between showing "Esco di casa" and the tap, the server refuses and nothing runs. Taps are optimistic and revert with "Non ha risposto. Riprova." when HA does not confirm within 3 s (shown once: the server's later answer for the same failure is not toasted again). The panel reloads itself when it reconnects to a backend with another version (after a deploy). Without data for 15 s, or when HA is down, the panel goes offline ("Faccio il morto.") and greys out its controls.

Energy and climate statistics come from the HA recorder (read-only): fetched after each HA connect, every 5 minutes and on settings save.

## Languages

The panel and the Settings page speak one language per install, chosen in Settings → Pannello ("Language"). English and Italian ship; saving another language reloads every open panel in it within a few seconds. Names that come from Home Assistant (entities, people) and names you type (rooms, scenes, presets, the city) are shown as they are.

- A new install (no config file) starts in English. A config file saved before languages existed has no `language` and loads as Italian, so an existing install does not change.
- Texts live in `solution/public/i18n/<code>.json`: a `_meta` block (`name` in the language itself, `locale` for number and date formatting, e.g. `en-GB`) and one key per text. `{placeholders}` are filled in; a text that depends on a number is an object of plural forms (`one`, `other`, and `few`/`many` where the language needs them). A key missing from a language falls back to English.
- Validation errors travel as codes (`{ code, params }`, keys `errors.<code>`); the browser words them, logs word them in English.
- The clock is 24-hour in every language.

### Add a language

1. Copy `solution/public/i18n/en.json` to `<code>.json`, where `<code>` is the two-letter ISO 639-1 code (`de`, `fr`…).
2. Set `_meta.name` (the language's own name, as the picker shows it) and `_meta.locale` (`de-DE`, `fr-FR`…).
3. Translate every value. Keep each `{placeholder}`; give plural texts every form your language uses.
4. Run `npm test`: it lists any missing key, extra key, changed placeholder or missing plural form.
5. Open a pull request. The new language appears in Settings after a restart.

Write the copy, don't translate it word for word: short labels (they share the space the English and Italian use on a 1280 × 800 screen), what happened before what to do next, no jokes in errors.

## A new install

A new install has no rooms, no presence scripts, no weather and no sensors. Until they are set in Settings, the panel says so instead of showing empty widgets: Casa shows "No rooms yet" with the Settings address, the presence button and the weather stay hidden, and Energia and Clima show what they would show and where to set them up.

## Layout

- `solution/` Docker build context (backend `src/`, frontend `public/`, `package.json`)
- `deploy/` server deploy (`server/`), HA YAML (`ha/`), tablet adb tooling (`tablet/`, run via `tablet-setup.bat`, see `deploy/tablet/README.md`)
- `tests/` node:test suites for `solution/src` and the pure frontend models in `solution/public` (not shipped)
- `tools/` dev-only helpers (`dev.js`, `fake-ha.js`, `sync-brand.js` to recopy brand assets from `brand/final/`, `fetch-fonts.js` to re-download the bundled fonts; not shipped)
- `brand/` Tana brand assets and generators
- `docs/specs/` design; `CHANGELOG.md`, `VERSION`

## Run locally

From `solution/` (needs `npm install` there):

    HA_TOKEN=... CONFIG_PATH=./data/config.json npm start

Optional: `HA_URL` (default `http://192.168.1.10:8123`), `PORT` (default 8125).

Without Home Assistant (from the repo root, after `npm install`):

    npm run dev

starts a fake HA (`tools/fake-ha.js`, seeded with the default config's entities plus fake power, energy, temperature and humidity sensors with recorder statistics) and the backend on http://localhost:8125/, with a temporary config pointing energy and climate at the fake sensors. Taps on the panel change the fake states live; stop it with Ctrl+C. Environment variables:

- `PORT` (default 8125) and `FAKE_HA_PORT` (default: a free port).
- `FAKE_HA_SILENT_COVERS=1`: the fake shutters report only `open`/`closed` (never `opening`/`closing`), like some real integrations.
- `DEV_CLIMATE_ROOMS=Sala,Camera,Studio`: only those rooms get fake temperature/humidity sensors (default: every room).
- `DEV_INVALID_CONFIG=1`: start from an invalid config file, to see the backup and the Settings warning.
- `DEV_EMPTY=1`: start with no config file, like a new install (empty, English), to see the "not set up yet" states of Casa, Energia and Clima.

Settings are edited from a browser on a PC or phone at `http://<host>:8125/settings` (http://localhost:8125/settings in dev); the tablet IP is blocked from it. Weather, the two presence scripts and the Residenti group are optional ("— none —"). One section at a time (left menu from 900 px wide, tabs below; the address keeps the place, e.g. `#stanze/2`, `#energia`): Stanze (a list of rooms with a summary, one room open: its lights, each with its wait in seconds, added from a search; one shutter; scenes — HA scripts or scenes, at most 6, the first runs on a tap; "Spegni con", an optional script that turns the lit room off instead of a plain turn-off, also used by "Spegni tutto"; temperature and humidity sensors; a room with a problem is marked "!"), Luci (white and colour presets, at most 12), Energia (total and garage power/energy sensors, sub-meters, contract limit 0,5–30 kW, weekdays for the average 1–20), Casa (Fuori: outside sensors and city; Meteo; Presenza: scripts, automations, Residenti group), Pannello (language, undo 3–30 s, return to Casa 15–300 s, "Mostra pioggia", tablet IP). At most 8 rooms (the Casa grid is 2 × 4) and one shutter per room. Config files from before the redesign are filled with defaults on load.

An existing config file that cannot be parsed or fails validation is copied to `config.json.invalid-YYYYMMDD-HHMMSS` next to it (only once per distinct content; the path is logged) and the server runs on the defaults, keeping the file's tablet IP when it is a valid IPv4 (so the tablet stays locked out of Settings). The Settings page then shows a warning with the backup path until a valid save replaces the file.

Open the panel by IP address (e.g. `http://192.168.1.10:8125/`), not by a DNS name such as `nas.home.arpa`: the server rejects foreign hostnames (DNS-rebinding guard, 403 "Host non consentito"). IP literals, `localhost`, single-label names and `*.local` work.

## Deploy

Target: Synology NAS (Container Manager), single container with host networking on port 8125. Copy `deploy/server/deploy.config.example.json` to `deploy/server/deploy.config.json` (gitignored), fill it in, then:

    deploy.bat --probe
    deploy.bat --dry-run
    deploy.bat

Details, Synology notes and `--clear-data`: `deploy/server/README.md`.

## Tests

    npm install
    npm test                      # node:test suites (backend + frontend helpers)
    pip install -r deploy/server/requirements.txt -r deploy/ha/requirements.txt pytest
    python -m pytest deploy -q    # deploy scripts, HA YAML, tablet tooling
    npm run test:all              # both
