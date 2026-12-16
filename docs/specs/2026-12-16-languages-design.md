# Languages and an empty first install — design

Status: draft for the owner's review, 2026-12-16.

## Why

The panel is now a public repo (`vefilippo/ha-dashboard`), but it only speaks Italian, and a new install starts with the owner's own house built in: eight Italian room names wired to his entity ids. Someone who finds it on GitHub can't use it as it is. This work makes it usable by others. It adds an interface language chosen in Settings, and a first install that starts empty and asks you to set it up.

The owner keeps using it in Italian. His running install must not change when this is deployed.

## Goals

1. **One language per install, chosen in Settings.** It covers the wall panel and the Settings page alike. Changing it and saving switches every open panel within a few seconds, with no other step.
2. **Ships with English and Italian.** Italian stays exactly as it reads today. English is written fresh in the Opossum voice, not translated word for word (rules below).
3. **Adding a language = adding one file.** A contributor copies `en.json`, translates it and opens a pull request, without touching code. A test tells them what's missing.
4. **A new install starts empty:** no rooms, no presence scripts, no weather, no sensors. Every part of the panel that has nothing configured either hides or shows a clear "not set up yet" state.
5. **The owner's install keeps working unchanged:** still Italian, same rooms and behaviour, with no manual migration.

## Non-goals

- Translating names that come from Home Assistant (entity and person names) or that the user types (rooms, scenes, presets, the outside label). They show as stored.
- Different languages on different devices, or the browser's language deciding. One setting per install.
- Right-to-left languages.
- A 12-hour clock. The clock stays 24-hour in every language.
- Translating the HA example YAML in `deploy/ha/`, server logs, or the deploy and tablet tools, which are developer-facing.
- Any language beyond English and Italian in this work.

## Anti-goals (a failure even if it works)

- A new dependency or a build step in the browser code: the panel is plain ES modules with `ws` as its only runtime dependency, and stays that way.
- The owner's NAS showing English (or anything changed) after the deploy.
- English copy that reads like machine-translated Italian.
- A language file that silently misses texts and shows raw keys on the wall.

## Approaches (chosen: A)

- **A. One JSON file per language plus a small built-in translator. Chosen by the owner.** Texts live in `solution/public/i18n/<code>.json`. A small helper looks up a key, fills in `{placeholders}` and picks plural forms with the browser's `Intl.PluralRules`. Dates and numbers use `Intl.DateTimeFormat` and `Intl.NumberFormat`. Server-side messages become codes the page translates. Contributors edit JSON only.
- **B. One JavaScript module per language.** Grammar can be handled by functions, but contributors must edit code. It's harder to review and easier to break. Rejected.
- **C. A library (i18next or similar).** It would bring the first browser dependency and likely a build step, against how the project is built. Rejected.

## The language files

- **Location and names:** `solution/public/i18n/en.json` and `it.json`, served as static files. The language code is the file name: a lowercase ISO 639-1 code (`en`, `it`, `de`…).
- **`_meta` block:**
  - `name`, the language's own name, shown in the picker ("English", "Italiano");
  - `locale`, used for `Intl` formatting (`en-GB`, `it-IT`).
- **Texts:**
  - Keys are flat, dotted strings grouped by screen (`casa.leave.button`, `settings.rooms.addLight`, `errors.room.sceneTooMany`…). The builder picks the exact keys.
  - Values are strings with named `{placeholders}`.
  - A text that depends on a count is an object of plural forms named as `Intl.PluralRules` names them (`one`, `other`, plus `few` or `many` where a language needs them), each with `{count}` available.
- **Fallback:** a key missing from the chosen language falls back to English, then to the key itself. The completeness test keeps that from ever happening in shipped languages.
- **Discovery:** the server lists the available languages by reading the folder at start-up. A new file is picked up after a restart, with no code change.

## Where text comes from

- **Browser:**
  - The panel and Settings load the active language file before they first render.
  - Static text in `index.html` and `settings.html` is filled from the file at load, by an attribute that names the key. Until the language is loaded, nothing shows untranslated: the pages already wait for their first data.
  - `<html lang>` is set to the active code.
- **Server:**
  - **Validation errors:** messages from `validateConfig` and the settings API become `{ code, params }`, which Settings translates. Codes that are new to the client fall back to a generic "invalid setting" text naming the field.
  - **Codes everywhere** (builder's call): `validateConfig` returns code objects, and so do the `configError` the Settings warning shows and the 400 answer of `PUT /api/settings`. Text appears only at the edge:
    - Settings translates the codes;
    - log lines and thrown `Error` messages (for example from `saveConfig`) render them in English with the same files.
    - Tests assert codes, not prose.
  - **The plain-text 403 for a foreign host name:** written in the active language, using the same files read on the server.
  - **Logs:** stay in English.
- **Formatting:**
  - Number formatting follows the language's `locale`: `4,2 kW` in Italian, `4.2 kW` in English.
  - Weekday and month names, and the date in the header, follow it too.
  - The clock is 24-hour everywhere.
  - Units stay as they are (`kW`, `kWh`, `°`, `%`).
- **Weather:** the header's condition text comes from the file, one key per HA weather condition. An unknown condition falls back to showing HA's condition name.
  - The server already sends HA's raw condition code, so the translation happens in the browser.
  - The keys cover HA's documented set: `clear-night`, `cloudy`, `exceptional`, `fog`, `hail`, `lightning`, `lightning-rainy`, `partlycloudy`, `pouring`, `rainy`, `snowy`, `snowy-rainy`, `sunny`, `windy`, `windy-variant`.
- **Server-built text in the view:** the server builds none beyond the 403 and the validation errors. The view carries data and codes, such as presence state and the `no_response` error; the browser words them. If the builder finds a server-built display string, it becomes a code too.
- **Settings structure:** unchanged. The five sections (Stanze, Luci, Energia, Casa, Pannello in Italian) stay. The language select goes in Pannello.

## The setting

- **Field:** the config gets `language`, a code that must match one of the available files. An unknown code is a validation error.
- **Settings UI:**
  - Pannello → a "Language" select (label in the current language).
  - Options are listed in their own names and sorted by them.
  - Saving a different language makes every connected panel and the Settings page reload in it. The panel already reloads when the backend version changes; this follows the same path.
- **Defaults:**
  - **New install** (no config file): `language` is `en`.
  - **Config file without the field** (every file saved before this work): `language` is `it`. This is a load-time rule for that one field, so the owner's NAS stays Italian. The rest of the defaults-filling is unchanged.

**Why emptying the defaults can't strip the owner's install** (builder's call, from the code):
- Every save through Settings writes the whole config: the server fills defaults, then saves that complete object.
- The owner's file was last saved that way on 2026-12-16, so it holds every field and gains only `language`.
- A test loads a realistic complete pre-change file (the sample config without `language`). It checks that the loaded config equals the file plus `language: 'it'`, with nothing taken from the new empty defaults.

**Unreadable or invalid file:**
- Today the server falls back to the defaults and keeps a valid `tabletIp` from the raw file. It now keeps `language` the same way.
- **Language in the raw file is a known code:** use it.
- **The file exists but has no usable `language`:** use `it`, the legacy rule.
- **No file at all:** use `en`.
- The panel still shows its existing "settings invalid" warning, in that language.

**How open pages learn about a change:**
- The view the server sends to every panel carries `language`. The server already broadcasts a new view after each settings save.
- A panel whose loaded language differs from `view.language` reloads, as it already does for a new backend version.
- The Settings page reloads itself only after a successful save that changed the language. At that moment nothing is unsaved.

## English copy: the voice

English is written, not translated. The rules come from the Opossum brand:
- **Order:** what happened, then what to do next, then at most one light touch, and only where nothing is at risk.
- **No humour** in errors, failed actions or settings validation.
- **"I" only in the mascot's own moments:** offline, empty states.
- **Known lines:** offline is "No signal. I'm playing dead."; the greeting is "You're home, {name}."; a timeout is "No answer. Try again."
- **Same length as the Italian:** labels on the wall (buttons, card states, chips) must fit the space the Italian uses at the tablet's size (1280 × 800 CSS px). The builder checks the longest English strings on screen.

## The empty first install

**New `defaultConfig()`:**
- `language: 'en'`, `rooms: []`, `presenceAutomations: []`, `tabletIp: null`;
- `weather`, `leaveScript`, `arriveScript` and `residentiGroup` set to `null`;
- `outside` with `null` sensors and an empty label;
- `energy` with `null` sensors, no sub-meters, and `limitKw 3` (a common contract; the user changes it);
- `ui` and `lightHold` as today;
- presets keep today's kelvin and RGB values with English names ("Warm", "Neutral", "Cool", "Peach", "Pink", "Violet", "Blue", "Green", "Soft red"), and the same ids.

**Validation:**
- `weather`, `leaveScript`, `arriveScript` and `residentiGroup` become optional: `null` or a valid entity of their domain. They are no longer required.
- Zero rooms stays valid.

**Panel behaviour when a part is not set:**
- **No rooms:** Casa shows an empty state in place of the grid, with the "waiting" mascot pose, one line saying there are no rooms yet, and where to add them: Settings on a PC or phone, with the panel's own address. The bulk buttons ("Spegni tutte", "Apri/Chiudi tutte") hide.
- **No weather:** the header shows date and clock only.
- **No Residenti group:**
  - no resident chips;
  - a neutral headline with no name;
  - the leave/arrive button hides, because presence can't be known.
- **No script for the button's current direction:** that button hides. This rule already exists; keep it.
- **No presence automations:** "Ho ospiti" hides (already the case).
- **No energy sensors at all:** the Energia page shows an empty state: what it would show, and where to set it up. Casa's energy strip never appears. Partial setups keep today's behaviour.
- **No climate sensors at all:** the same for the Clima page.
- **Pager:** keeps all three pages, so the empty states explain what's possible.

**The owner's house moves out of `src`.** Today's `DEFAULTS` become a sample config in `tools/` (generic values already, Italian names, `language: 'it'`), used by the dev server, the fake HA and the tests. Tests that call `defaultConfig()` for the sample house switch to the sample. Tests about the real defaults use the new empty `defaultConfig()`.

## Tests the builder must add

- **Completeness:** every shipped language file has exactly the keys of `en.json`.
  - Every value uses the same set of `{placeholders}` as English.
  - Plural objects contain every form `Intl.PluralRules(locale)` can return.
  - `_meta.name` and `_meta.locale` are present and the locale is accepted by `Intl`.
- **Translator:** lookup, placeholders, plural choice, fallback to English, then to the key.
- **Formatting:** number and date formatting for `en` and `it`, including the 24-hour clock.
- **Config:** new install → `en` and empty; file without `language` → `it`; unknown language → error; the four fields optional; empty rooms valid.
- **View and intents with an empty config:** nothing throws; bulk intents with nothing configured do nothing (already true for covers; check lights).
- **Server validation codes:** the Settings page translates each code. A test lists every code `validateConfig` can produce and checks both files have a text for it.
- **Every existing test still passes,** moved to the sample config where it means the sample house.

## Docs

- **README:** a "Languages" line in the features list, and English screenshots of the panel (the Italian ones can stay in the guide).
- **`docs/guide.md`:** the language setting, the empty first start, and an "Add a language" section: copy `en.json`, translate, set `_meta`, run `npm test`, open a pull request.
- **`CHANGELOG.md`:** under Unreleased.

## Left to the builder

- Exact key names and grouping, and the translator's file and function names.
- How static HTML text is marked for translation.
- The empty-state wording in Italian, in the existing Italian voice.
- Where the language list is exposed to the browser: in the `/api/settings` answer or its own endpoint.
