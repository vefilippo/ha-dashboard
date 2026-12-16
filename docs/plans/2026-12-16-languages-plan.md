# Languages and Empty First Install Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One interface language per install (English and Italian shipped, more by adding a JSON file), chosen in Settings. A new install starts empty and explains itself, and the owner's Italian install stays unchanged.

**Architecture:**
- `solution/public/i18n/<code>.json` hold every text.
- `solution/public/i18n.js` holds the translator. It is a pure `createTranslator` plus a module-level active translator `t()`, and the panel, Settings, the models and the server all import it.
- The server lists the languages, puts `language` in the view, and turns validation errors into `{code, params}`.
- The browser loads the active file before its first render and reloads when `view.language` changes.
- The owner's house moves from `defaultConfig()` to `tools/sample-config.js`.

**Tech Stack:** Node 22 ESM, `node:test`, plain browser ES modules, `Intl.PluralRules`, `Intl.NumberFormat` and `Intl.DateTimeFormat`. No new dependencies.

**Spec:** `docs/specs/2026-12-16-languages-design.md` (approved 2026-12-16)

## Global Constraints

- No new runtime or dev dependency, no build step. The only runtime dependency stays `ws`.
- **Italian must read exactly as today.** Every existing test that asserts Italian panel text keeps asserting the same text, with the `it` catalog active.
- **English is written, not translated.**
  - Order: what happened → what to do next → at most one light touch, only where nothing is at risk.
  - No humour in errors or validation.
  - "I" only for the mascot's own moments (offline, empty states).
  - Fixed lines: offline `No signal. I'm playing dead.`; greeting `You're home, {name}.`; timeout `No answer. Try again.`
- **Language codes** are lowercase ISO 639-1 file names. `_meta` has `name` (the language's own name) and `locale` (`en-GB`, `it-IT`).
- **Clock:** 24-hour in every language.
- **Units** stay `kW`, `kWh`, `°`, `%`.
- **Defaults:**
  - new install: `language: 'en'`;
  - a file without `language`: `'it'`;
  - unreadable or invalid file: a valid `language` in the raw file, else `'it'` if a file existed, else `'en'`.
- **Not translated:**
  - HA entity and person names;
  - user-typed names (rooms, scenes, presets, outside label);
  - `deploy/ha` YAML, server logs, deploy and tablet tools.
- **Repo rules (CLAUDE.md):**
  - stage by path, `git commit -F <file>`, no Claude attribution;
  - no real names, IPs or city: examples are Marco/Anna, `192.168.1.10`, `192.168.1.50`, Roma;
  - green = `npm run test:all`.

## Review Focus

1. A pre-change config file (complete, no `language`) loads as exactly that file plus `language: 'it'`, taking nothing from the new empty defaults. Pinned in Task 2.
2. An empty config (no rooms, no scripts, no group, no weather, no sensors) renders every page without a thrown error, and every bulk intent is a no-op. Pinned in Tasks 2 and 6.
3. A language file missing a key, using a different placeholder, or lacking a plural form the locale needs must fail `npm test`, not show a raw key on the wall. Pinned in Task 1.
4. Saving a new language makes an already-open panel reload exactly once, with no reload loop when the language is unchanged. Pinned in Task 3.
5. English strings must fit the Italian's space at 1280 × 800 (buttons, card states, chips, pager). Pinned by the screenshot step in Task 7.

---

## File Structure

| File | Responsibility |
|---|---|
| `solution/public/i18n.js` (new) | `createTranslator`, active-translator wrappers `t`, `fmtNumber`, `fmtDateTime`, `setTranslator`, `renderErrors`, `loadLanguage` |
| `solution/public/i18n/en.json`, `it.json` (new) | catalogs |
| `solution/src/languages.js` (new) | `listLanguages(dir)`, `readCatalog(dir, code)` for the server |
| `tools/sample-config.js` (new) | today's house (generic values), `language: 'it'` |
| `tests/i18n.test.js` (new) | translator, catalog completeness, error-code coverage |
| `tests/helpers/lang.js` (new) | `useLanguage(code)` for tests: reads the JSON and calls `setTranslator` |
| existing `solution/src/{config,default-config,server,view-model}.js` | language field, empty defaults, error codes, view |
| existing `solution/public/*.js`, `*.html` | strings through `t()` |

---

### Task 1: Translator, catalogs and completeness test

**Files:**
- Create: `solution/public/i18n.js`, `solution/public/i18n/en.json`, `solution/public/i18n/it.json`, `solution/src/languages.js`, `tests/i18n.test.js`, `tests/helpers/lang.js`

**Interfaces:**
- Produces:
  - **`createTranslator({ code, catalog, fallback })`:**
    - takes `code` (a string), `catalog` (an object) and `fallback` (an object, the English catalog);
    - returns a function `tr(key, params = {})` that gives back a string;
    - the function also carries `tr.code`, `tr.locale` (from `catalog._meta.locale`) and `tr.has(key)`;
    - plural values are objects keyed by `Intl.PluralRules(locale).select(params.count)`, falling back to `other`;
    - a missing key uses `fallback`, then the key itself;
    - `{name}` placeholders are filled from `params`, and an unknown placeholder stays literal.
  - **`setTranslator(tr)`** sets the active translator (no return value).
  - **`t(key, params)`** calls the active translator. Before any `setTranslator` call it returns the key.
  - **`fmtNumber(value, { decimals })`:** `Intl.NumberFormat(active locale, {minimumFractionDigits: decimals, maximumFractionDigits: decimals})`.
  - **`fmtDateTime(date, options)`:** `Intl.DateTimeFormat(active locale, { hourCycle: 'h23', ...options })`.
  - **`renderErrors(errors, tr = active)`:** returns a string; each `{code, params}` becomes `tr('errors.' + code, params)`, joined with `; `. It lives here, so the server and Settings share it.
  - **`loadLanguage(code)`:** async, browser only. It fetches `/i18n/<code>.json` and `/i18n/en.json`, then calls `setTranslator`, and resolves to the translator.
  - **`listLanguages(dir)`:** returns `[{ code, name, locale }]`, sorted by `name`, for every `<code>.json` whose `_meta` is valid.
  - **`readCatalog(dir, code)`** returns the catalog object, or `null`.
  - **`useLanguage(code)`** (test helper) returns the translator and sets it active.

- [ ] **Step 1: Write the failing tests** in `tests/i18n.test.js`:

```js
test('translator: lookup, placeholders, unknown placeholder kept', () => {
  const tr = createTranslator({ code: 'en', catalog: { _meta: { name: 'English', locale: 'en-GB' }, a: 'Hi {name} {x}' }, fallback: {} });
  assert.equal(tr('a', { name: 'Anna' }), 'Hi Anna {x}');
});
test('translator: plural by Intl.PluralRules, other as fallback form', () => {
  const tr = createTranslator({ code: 'it', catalog: { _meta: { name: 'Italiano', locale: 'it-IT' }, n: { one: '{count} luce', other: '{count} luci' } }, fallback: {} });
  assert.equal(tr('n', { count: 1 }), '1 luce');
  assert.equal(tr('n', { count: 3 }), '3 luci');
});
test('translator: missing key -> English fallback -> key', () => {
  const tr = createTranslator({ code: 'it', catalog: { _meta: { name: 'Italiano', locale: 'it-IT' } }, fallback: { b: 'B en' } });
  assert.equal(tr('b'), 'B en');
  assert.equal(tr('zzz'), 'zzz');
});
test('fmtNumber and fmtDateTime follow the active locale; clock is 24 h', () => {
  useLanguage('en');
  assert.equal(fmtNumber(4.2, { decimals: 1 }), '4.2');
  assert.equal(fmtDateTime(new Date(2026, 11, 16, 15, 5), { hour: '2-digit', minute: '2-digit' }), '15:05');
  useLanguage('it');
  assert.equal(fmtNumber(4.2, { decimals: 1 }), '4,2');
});
test('catalogs: every language has exactly the keys of en.json, the same placeholders, and every plural form its locale needs', () => { /* loop over listLanguages(dir); collect problems as "<code>: <key>: <problem>"; assert.deepEqual(problems, []) */ });
test('listLanguages: sorted by own name, files without valid _meta skipped', () => { /* temp dir with en.json, it.json, broken.json -> [English, Italiano] */ });
```

- [ ] **Step 2: Run them**

  Run: `node --test tests/i18n.test.js`

  Expected: FAIL, "Cannot find module …/i18n.js".

- [ ] **Step 3: Implement** `i18n.js`, `languages.js` and `tests/helpers/lang.js`, and create the catalogs:
  - `en.json`: `{"_meta":{"name":"English","locale":"en-GB"}}`
  - `it.json`: `{"_meta":{"name":"Italiano","locale":"it-IT"}}`

  The completeness test compares placeholders as the set of `{…}` names per key; for plural objects it takes the union over forms. Plural forms needed: the categories `Intl.PluralRules(locale)` returns for the integers 0–200.

- [ ] **Step 4: Run** `npm test`

  Expected: all pass, including the 6 new tests.

- [ ] **Step 5: Commit** `feat: translator and language files`

---

### Task 2: Config: language, empty defaults, sample house, error codes

**Files:**
- Modify: `solution/src/default-config.js`, `solution/src/config.js`, `tests/config.test.js` and every test or tool that means the owner's house
- Create: `tools/sample-config.js`
- Modify: `tools/dev.js`, `tools/fake-ha.js`

**Interfaces:**
- Consumes: `listLanguages`, `readCatalog`, `createTranslator`, `renderErrors` (Task 1).
- Produces:
  - **`defaultConfig()`:** the empty install below.
  - **`sampleConfig()`** in `tools/sample-config.js`: today's `DEFAULTS` plus `language: 'it'`.
  - **`validateConfig(cfg, { languages })`:** returns `Array<{ code: string, params: object }>`. The `languages` option is an array of codes; when omitted, any `/^[a-z]{2}$/` passes.
  - **`loadConfigWithStatus(file, opts)`:** keeps its return shape. `configError.message` is replaced by `configError.errors`, an array of `{code, params}`, plus `configError.backup`.
  - **`saveConfig`:** throws `Error('Invalid configuration: ' + renderErrors(errors, english))`.

- [ ] **Step 1: Move the sample house.**
  - Create `tools/sample-config.js` exporting `sampleConfig()`: today's `DEFAULTS` plus `language: 'it'`.
  - Point `tools/dev.js` and `tools/fake-ha.js` at it.
  - Replace `defaultConfig()` with `sampleConfig()` in every test whose fixture means the sample house. That is nearly all 129 calls; leave the ones that test defaults.
  - Run `npm test`. Expected: all pass, since nothing has changed in behaviour yet.
  - Commit: `refactor: the sample house moves to tools/sample-config.js`.

- [ ] **Step 2: Write the failing config tests:**

```js
test('new install: defaultConfig is empty and English', () => {
  const d = defaultConfig();
  assert.equal(d.language, 'en');
  assert.deepEqual(d.rooms, []);
  assert.deepEqual(d.presenceAutomations, []);
  for (const k of ['weather', 'leaveScript', 'arriveScript', 'residentiGroup', 'tabletIp']) assert.equal(d[k], null);
  assert.deepEqual(d.outside, { temperature: null, humidity: null, label: '' });
  assert.equal(d.energy.limitKw, 3);
  assert.deepEqual(d.presets.whites.map((w) => [w.id, w.name, w.kelvin]), [['calda', 'Warm', 2700], ['naturale', 'Neutral', 4000], ['fredda', 'Cool', 6000]]);
  assert.deepEqual(d.presets.colors.map((c) => c.name), ['Peach', 'Pink', 'Violet', 'Blue', 'Green', 'Soft red']);
  assert.deepEqual(validateConfig(d), []);
});
test('legacy file: a complete pre-change file loads as itself plus language it', () => { /* write sampleConfig() minus language to a temp file; loadConfigWithStatus(file).config deep-equals {...file, language: 'it'} */ });
test('invalid file keeps a valid language from the raw file, else it; no file -> en', () => { /* raw {"language":"en","rooms":"x"} -> en; raw garbage text with "language": "it" -> it; raw {} invalid -> it; missing file -> en */ });
test('language must be one of the available codes', () => {
  const c = defaultConfig(); c.language = 'xx';
  assert.deepEqual(validateConfig(c, { languages: ['en', 'it'] }), [{ code: 'language.unknown', params: { value: 'xx' } }]);
});
test('weather, scripts and group are optional but must be the right domain when set', () => {
  const c = defaultConfig(); c.leaveScript = 'light.x';
  assert.deepEqual(validateConfig(c), [{ code: 'entity.domain', params: { field: 'leaveScript', domain: 'script' } }]);
});
```

  Convert every existing `validateConfig` assertion in `tests/config.test.js` from Italian text to `{code, params}`. The code names are the builder's choice and must be namespaced: `room.*`, `scene.*`, `entity.*`, `energy.*`, `preset.*`, `ui.*`, `language.*`, `config.*`.

- [ ] **Step 3: Run** `node --test tests/config.test.js`

  Expected: FAIL on the new tests and the converted assertions.

- [ ] **Step 4: Implement.**
  - Empty `DEFAULTS` per the spec.
  - Drop the "obbligatorio" rule for the four fields.
  - `language` validation, the legacy `'it'` rule applied in `withDefaults` only when the input lacks `language`, and a `salvageLanguage` next to `salvageTabletIp`.
  - Error codes everywhere in `config.js`, and `renderErrors`.
  - Add every `errors.<code>` key to both catalogs: the Italian text is today's wording, the English is new.
  - Note: `withDefaults(body)` on a `PUT` without `language` would also yield `'it'`. The Settings page always sends `language` (Task 5), so that's intended legacy behaviour.

- [ ] **Step 5: Add the error-code coverage test** to `tests/i18n.test.js`:
  - Collect every code string literal in `solution/src/config.js` and `solution/public/settings-model.js` with the regex `/code: '([a-z.]+)'/g`.
  - Assert that `en.json` and `it.json` each have `errors.<code>`.

- [ ] **Step 6: Run** `npm run test:all`

  Expected: all pass.

- [ ] **Step 7: Commit** `feat: empty first install, language setting, validation codes`

---

### Task 3: Server: languages, view language, 403 text, panel reload

**Files:**
- Modify: `solution/src/server.js`, `solution/src/view-model.js`, `solution/public/shell-model.js`, `solution/public/app.js`, `solution/public/index.html`
- Test: `tests/server.test.js`, `tests/view-model.test.js`, `tests/shell-model.test.js`

**Interfaces:**
- Consumes: Task 1 and Task 2.
- Produces:
  - **The view:** `view.language` (string).
  - **`GET /api/settings`:** adds `languages: [{code, name, locale}]`, and `configError` becomes `{ errors, backup }`.
  - **`PUT /api/settings` 400:** `{ errors: [{code, params}] }`.
  - **`languageCheck(loaded, viewLanguage)`** in `shell-model.js`: returns `{ reload: boolean }`, true only when both are strings and they differ.
  - **The 403 for a foreign Host:** text `t('server.hostRejected', { example: 'http://192.168.1.10:8125/' })` in the active language.

- [ ] **Step 1: Failing tests.**
  - `view-model`: `buildView(cfg, {}, null).language === cfg.language`.
  - `shell-model`: `languageCheck('it','it')` gives `{reload:false}`; `('it','en')` gives `{reload:true}`; `(null,'en')` gives `{reload:false}`.
  - `server`:
    - `PUT` with `language:'en'` broadcasts a view whose `language` is `'en'`;
    - `GET /api/settings` lists `en` and `it`;
    - `PUT` `language:'xx'` gives 400 `[{code:'language.unknown', …}]`;
    - the Host-guard test expects the `it` text with the sample config, and the `en` text after switching.
- [ ] **Step 2: Run** the three files. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The server reads `solution/public/i18n` once at start-up and passes `languages` to `validateConfig`.
  - `app.js`: on the first view, `await loadLanguage(view.language)`, then render. On later views, `languageCheck(loaded, view.language).reload` means `location.reload()`.
  - `index.html` `<html lang>` is set from the active code.
- [ ] **Step 4: Run** `npm run test:all`. Expected: all pass.
- [ ] **Step 5: Commit** `feat: the server and panel follow the configured language`

---

### Task 4: Panel text through `t()`

**Files:**
- Modify: `solution/public/format.js`, `casa-model.js`, `energia-model.js`, `clima-model.js`, `sheet-model.js`, `shell-model.js`, `casa.js`, `energia.js`, `clima.js`, `sheet.js`, `app.js`, `index.html`, `icons.js` (weather aria-label only); both catalogs
- Test: the existing `tests/*-model.test.js`, `format.test.js`, `shell-model.test.js`

**Interfaces:**
- Consumes: `t`, `fmtNumber`, `fmtDateTime` (Task 1).
- Produces: no signature changes. The models read the active translator.

- [ ] **Step 1: Make the existing tests language-explicit.**
  - Add `useLanguage('it')` at the top of every panel-model and format test file.
  - Then add one English twin per module, each asserting the English text of its most visible output:
    - `fmtDate` gives `Wednesday 16 December`;
    - `presenceCopy` for one resident at home gives `You're home, Marco.`;
    - `roomStateText` for 1 of 2 lit gives `1 of 2 on`;
    - `fmtKw(4.2)` gives `4.2`;
    - the `meterCopy` over-the-limit line;
    - `errorToast` gives `No answer. Try again.`;
    - the offline line gives `No signal. I'm playing dead.`
- [ ] **Step 2: Run** `npm test`. Expected: the English twins FAIL; every Italian assertion passes.
- [ ] **Step 3: Move every string** in the files above into both catalogs and replace it with `t(...)`.
  - `fmtDec`, `fmtClock` and `fmtDate` use `fmtNumber` and `fmtDateTime`, dropping the hand-written `WEEKDAYS` and `MONTHS`.
  - Static text in `index.html` gets `data-i18n="<key>"`, which `app.js` fills after `loadLanguage`. Attributes use `data-i18n-aria-label`.
  - The weather icon's `aria-label` is `t('weather.' + condition)`, with keys for the 15 HA conditions listed in the spec.
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5: Leftover check.** Grep `solution/public/*.js` and `index.html` for Italian outside the catalogs:
  - Run: `git grep -n -E "[àèéìòù]|\b(casa|luci|accesa|spenta|tutte|Riprova|oggi)\b" -- solution/public ':!solution/public/i18n'`
  - Expected: only comments, or identifiers such as `casa-model`.
- [ ] **Step 6: Commit** `feat: panel text from the language files`

---

### Task 5: Settings text through `t()`, client codes, language select

**Files:**
- Modify: `solution/public/settings.html`, `settings.js`, `settings-model.js`; both catalogs
- Test: `tests/settings-model.test.js`

**Interfaces:**
- Consumes: Tasks 1–3 (`languages` and `configError.errors` from `GET /api/settings`).
- Produces:
  - **`validateState(state)`:** returns `Array<{code, params}>`. Params carry `room` as the room's 0-based index wherever an error belongs to a room.
  - **`roomsWithErrors(state)`:** reads `params.room` instead of matching message prefixes.
  - **`configErrorText(configError)`:** returns `t('settings.configInvalid', { errors: renderErrors(errors), backup })`.
  - **`configToState` and `buildPayload`:** carry `language`.

- [ ] **Step 1: Failing tests.**
  - `validateState` returns codes. Convert the existing assertions, keeping one Italian rendering check through `t`.
  - `roomsWithErrors` still marks the right rooms for a blank name, a duplicate name and a bad `lightHold`.
  - `buildPayload(configToState(c)).language === c.language`.
- [ ] **Step 2: Run** `node --test tests/settings-model.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Settings strings through `t()`, with `data-i18n` in `settings.html`.
  - Settings loads the language from the `GET /api/settings` config before its first render.
  - **Pannello section:** a `Language` select with options from `languages`, as `name` / `code`.
  - **After a save:** if `language` changed, `location.reload()`.
  - `<html lang>` is set from the active code.
- [ ] **Step 4: Run** `npm run test:all`. Expected: all pass.
- [ ] **Step 5: Browser check** on the dev server (`PORT=8126 node tools/dev.js`, sample config in Italian):
  1. Every Settings section reads as today.
  2. Switch to English, then Save: Settings reloads in English, and an open panel tab reloads once into English.
  3. Switch back: Italian again.
  4. No console errors.
- [ ] **Step 6: Commit** `feat: settings text from the language files and a language select`

---

### Task 6: Empty states for an empty install

**Files:**
- Modify: `solution/public/casa.js`, `casa-model.js`, `energia.js`, `energia-model.js`, `clima.js`, `clima-model.js`, `app.js`, `panel.css`; `solution/src/view-model.js`, `intents.js` if needed; both catalogs
- Test: `tests/casa-model.test.js`, `energia-model.test.js`, `clima-model.test.js`, `view-model.test.js`, `intents.test.js`

**Interfaces:**
- Produces:
  - **`casaEmptyModel(view, panelUrl)`:** returns `null`, or `{ title, line, art: 'waiting' }` when `view.rooms.length === 0`.
  - **`presenceModel`:** with no `residentiGroup`, returns no chips, a neutral headline, and `button: null`.
  - **`energiaEmpty(view)` and `climaEmpty(view)`:** return a boolean, true when no sensor of that page is configured.

- [ ] **Step 1: Failing tests.**
  - `buildView(defaultConfig(), {}, null)` does not throw, and returns `rooms: []` and `weather: null`.
  - `resolveIntent` with `all_lights_off`, `all_covers` and `presence_button` on the empty config returns `[]`.
  - `casaEmptyModel` gives the English and Italian `title`.
  - `presenceModel` without a group gives `button === null` and `chips.length === 0`.
  - `energiaEmpty` and `climaEmpty` are true on the empty config and false on the sample.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **Casa, no rooms:** the empty state uses the `mascot-waiting` art (copy `brand/final/parent/svg/mascot-waiting-on-dark.svg` to `solution/public/img/` via `tools/sync-brand.js` if it is not served yet). The line names Settings and shows `location.origin + '/settings'`. The bulk buttons hide.
  - **No weather:** the header shows date and clock only.
  - **Energia and Clima:** an empty-state panel when nothing is configured; Casa's energy strip never shows.
  - **Copy:** English in the voice rules; Italian in the existing voice, e.g. `Nessuna stanza, per ora.`
- [ ] **Step 4: Run** `npm run test:all`. Expected: all pass.
- [ ] **Step 5: Browser check:**
  - Start the dev server with an empty config. Add `DEV_EMPTY=1` to `tools/dev.js`, which starts from `defaultConfig()`, and document it in `docs/guide.md`.
  - All three pages show their empty states in English at 1280 × 800, with no console errors.
- [ ] **Step 6: Commit** `feat: empty states for a new install`

---

### Task 7: English copy pass, fit check and docs

**Files:**
- Modify: `solution/public/i18n/en.json`, `README.md`, `docs/guide.md`, `CHANGELOG.md`, `docs/images/*.png`

- [ ] **Step 1: Read `en.json` start to finish** against the voice rules in Global Constraints:
  - no word-for-word Italian;
  - no humour in `errors.*`;
  - "I" only in the offline and empty-state keys.
- [ ] **Step 2: Fit check.** With the sample config switched to `en` on the dev server at 1280 × 800, screenshot:
  - Casa (two rooms on), the light sheet, Energia, Clima;
  - Settings at 1280 × 800 and 390 × 844.

  Every English label fits the space the Italian used (no wrapping on buttons, card states or chips, nothing truncated that wasn't before). Shorten copy where it doesn't.
- [ ] **Step 3: Docs.**
  - **README:** English screenshots replace the Italian ones in `docs/images/`, and the "Why" line about Italian becomes "English and Italian, more welcome".
  - **`docs/guide.md`:** the language setting, `DEV_EMPTY`, the empty first start, and "Add a language" (copy `en.json`, set `_meta`, translate, `npm test`, pull request).
  - **CHANGELOG** Unreleased:
    - Languages: English and Italian, chosen in Settings → Pannello.
    - A new install starts empty.
    - Settings files saved before this change stay Italian.
- [ ] **Step 4: Run** `npm run test:all`. Expected: all pass.
- [ ] **Step 5: Commit** `docs: languages, empty first start, English screenshots`
