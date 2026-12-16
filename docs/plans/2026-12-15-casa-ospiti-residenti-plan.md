# Casa guests scene, guests control and residents list — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Guests mode lights up the Casa house scene, the "Ospiti in casa" switch becomes a clear button/box, and a Residenti group of two or more people is listed person by person.

**Architecture:** The brand build draws a second casetta scene (guests) next to today's one; the panel swaps the `<img>` source. The server view gains `residents`; the Casa page's pure model decides scene, control state and list, and `casa.js` renders them.

**Tech Stack:** Python brand build (`brand/tools`), Node 22 ESM backend, plain ES-module frontend, `node:test`.

**Spec:** `docs/specs/2026-12-15-casa-ospiti-residenti-design.md`

## Global Constraints

- Chromium ≥ 90 on the tablet; no build step, no libraries; no `inert`, `:has()` or container queries.
- Layout must fit 1280 × 800 and 960 × 600.
- One mascot per screen; decorative images `alt="" aria-hidden="true"`.
- No green or red for presence (reserved for money); filled pesca only for the primary button and data fills.
- Italian copy exactly as in the spec: "Ho ospiti", "Ospiti in casa", "Automazioni di presenza in pausa", "Fine", "a casa", "fuori".
- Panel colours via `panel.css` tokens, never raw hex in JS.
- Commits never mention Claude; stage by path; commit with `-F <file>`.

## Review Focus

1. A resident whose state is `unavailable`/`unknown` or missing from HA: listed as "fuori", never breaks the list.
2. Residenti group with exactly one member: no list (today's look).
3. Offline: list and guests control hidden, playing-dead mascot shown (as today).
4. Tapping "Ho ospiti" switches the scene and control at once (optimistic) and reverts both after 3 s without confirmation.
5. No presence automation found in HA (`automationsConfigured: false`): guests control hidden, scene stays "alone".

---

### Task 1: Guests scene in the brand build

**Files:**
- Modify: `brand/tools/final_svgs.py` (`tana_casetta`, `build`)
- Modify: `tools/sync-brand.js` (`SVGS`)
- Generated: `brand/final/tana/svg/scene-casetta*.svg`, `solution/public/img/scene-casetta-on-dark.svg`, `solution/public/img/scene-casetta-ospiti-on-dark.svg`
- Test: `tests/assets.test.js`

**Interfaces:**
- Produces: `solution/public/img/scene-casetta-ospiti-on-dark.svg` (viewBox 0 0 800 520, no `<title>`), used by Task 3.

- [ ] **Step 1: Extend the asset test.** In `brand SVGs and web icons are present and SVGs carry no <title>`, add `'scene-casetta-ospiti-on-dark.svg'` to the list, and add a test `casetta scenes: both have the two windows, only the guests one has the light string` asserting each scene contains two `<rect x="228"`/`<rect x="516"` windows and that `id="garland"` appears in the guests file only.
- [ ] **Step 2: Run** `node --test tests/assets.test.js` → FAIL (file missing).
- [ ] **Step 3: Implement `tana_casetta(B, dark, guests=False)`.**
  - Both: two windows, `x=228` and `x=516`, `y=282`, `56 × 62`, `rx=10`, each with a 4-unit vertical mullion at its centre (plum `#3B1F3A`). Alone: window fill = the door colour.
  - Guests: windows filled with a radial gradient cream → pesca (unique gradient id via `uid`), a pesca halo rect behind each window at opacity 0.18, the doorway overlaid with pesca at opacity 0.30 plus an inner arch (`M322 480V334A78 78 0 0 1 478 334V480Z`) at 0.22, and `<g id="garland">`: two sagging strokes `M196 262Q298 300 400 128` and its mirror (stroke `#C4B2BD`, width 3, opacity 0.7) with 12 dots r=9 cycling cream / nose-pink / pesca at the points (214,284) (246,291) (280,286) (314,267) (345,237) (372,194) and their mirrors (800−x).
  - Draw order: wall, windows, roof, door, door glow, garland, ground line, opossum (pose unchanged).
  - In `build`: add `tana/svg/scene-casetta-ospiti-on-dark.svg` and `tana/svg/scene-casetta-ospiti.svg` (light build uses the same structure with its light colours).
- [ ] **Step 4: Add** `[tana, 'scene-casetta-ospiti-on-dark.svg']` to `SVGS` in `tools/sync-brand.js`; run `python brand/tools/build_tana.py --no-raster` then `node tools/sync-brand.js`.
- [ ] **Step 5: Run** `node --test tests/assets.test.js` → PASS. Open both on-dark SVGs in a browser and compare with the mockup (`presence-v6.html`, scene B).
- [ ] **Step 6: Commit** brand tools, generated SVGs, `tools/sync-brand.js`, `tests/assets.test.js`: `brand: guests casetta scene (lit windows, light string)`.

### Task 2: Residents in the view

**Files:**
- Modify: `solution/src/view-model.js` (`presenceOf`, `buildView`)
- Test: `tests/view-model.test.js`

**Interfaces:**
- Produces: `view.residents: Array<{ name: string, home: boolean }>` in group order; `[]` when the group is missing/unavailable. `presence`, `homeCount`, `residentName` unchanged.

- [ ] **Step 1: Write tests** `residents: one entry per group member in order, home only for state "home"` (members `person.a` home with friendly_name "Alice", `person.b` not_home without friendly_name, `person.c` missing from states → `[{name:'Alice',home:true},{name:'person.b',home:false},{name:'person.c',home:false}]`) and `residents: [] when the group is missing or unavailable`.
- [ ] **Step 2: Run** `node --test tests/view-model.test.js` → FAIL.
- [ ] **Step 3: Implement** in `presenceOf`: return `residents` built from `members`; add it to `buildView`'s result.
- [ ] **Step 4: Run** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat: residents list in the view`.

### Task 3: Casa page — scene swap, guests control, residents chips

**Files:**
- Modify: `solution/public/format.js` (`presenceCopy`)
- Modify: `solution/public/casa-model.js` (`guestsModel`, new `sceneArt`, new `residentsModel`)
- Modify: `solution/public/casa.js` (hero and control markup, `draw`)
- Modify: `solution/public/panel.css` (remove `.sw` rules; add `.guests`, `.g-on`, `.g-box`, `.g-end`, `.casa-res`, `.res`)
- Test: `tests/casa-model.test.js`, `tests/format.test.js`

**Interfaces:**
- Consumes: `view.residents` (Task 2), `img/scene-casetta-ospiti-on-dark.svg` (Task 1).
- Produces:
  - `guestsModel(view, pending) -> { on, pending, hidden }` (`hidden` replaces `disabled`: true when `view.automationsConfigured === false`).
  - `sceneArt(presence, guests) -> 'casa' | 'ospiti' | 'dead'`: `'dead'` when `presence.art === 'dead'`, `'ospiti'` when `guests.on && !guests.hidden`, else `'casa'`.
  - `residentsModel(view, offline) -> null | Array<{ name, home, text }>`: null when offline, no view, or fewer than 2 residents; `text` is `'a casa'` / `'fuori'`.

- [ ] **Step 1: Write tests.**
  - format: with `automationsOn: false`, line `'Ci sono ospiti.'` and `sub === countsLine(view)` (update the existing assertion that expected "Automazioni di presenza in pausa").
  - casa-model: `guestsModel` hidden when `automationsConfigured: false`, optimistic `on` from a pending entry; `sceneArt` for dead / guests on / guests hidden / alone; `residentsModel` null for 0, 1 resident and offline, two entries with `'a casa'`/`'fuori'` for 2.
- [ ] **Step 2: Run** `node --test tests/casa-model.test.js tests/format.test.js` → FAIL.
- [ ] **Step 3: Implement the models and copy.**
- [ ] **Step 4: Markup and rendering in `casa.js`.**
  - Hero: add `<img class="art-ospiti" src="img/scene-casetta-ospiti-on-dark.svg" alt="" aria-hidden="true" hidden>` next to `.art-casa`; after `.casa-sub` add `<div class="casa-res" hidden></div>`.
  - Control (replaces the `.sw` button): `<div class="guests"><button class="g-on" type="button" aria-pressed="false">Ho ospiti</button><div class="g-box" role="group" aria-label="Ospiti in casa" hidden><div class="g-txt"><b>Ospiti in casa</b><small>Automazioni di presenza in pausa</small></div><button class="g-end" type="button">Fine</button></div></div>`. Both buttons call the existing `onGuests`.
  - `draw`: show exactly one of the three images by `sceneArt`; `.guests` hidden when `g.hidden` or offline; `.g-on` shown when `!g.on`, `.g-box` when `g.on`; `.pend` class on `.guests` while pending; chips rebuilt via `textContent` (names from HA never go through `innerHTML`): `<span class="res[ home]"><i></i><span class="res-n"></span><em></em></span>`.
- [ ] **Step 5: Styles in `panel.css`** (tokens only): `.g-on` outline pill (border `--border-strong`, text `--text`, min-height 56px, padding 0 28px); `.g-box` cream box (`background: var(--text)`, `color: var(--on-accent)`, radius `--r-control`, full column width, padding 14px 16px, flex row; `small` in `--on-text-muted`); `.g-end` outline button on cream (border 1.5px `--on-accent`, min-height 48px, radius `--r-pill`); `.guests.pend { opacity: 0.6 }`; `.casa-res` flex-wrap centred gap 8px; `.res` chip (border `--border`, `--muted` text, radius `--r-pill`, name max-width 140px with ellipsis), `.res i` 10px ring, `.res.home` text `--text` and filled dot `--text`. Short-screen block (960 × 600): chips 14px, `.g-box` padding 10px 14px.
- [ ] **Step 6: Run** `npm test` → PASS. Visual check with `npm run dev` (use `PORT=8131 FAKE_HA_PORT=8132`): 1280 × 800 and 960 × 600, alone / guests / offline, with `DEV_RESIDENTS=2` if the fake supports it (otherwise add a second person to `tools/fake-ha.js` behind that env var). Stop the dev server afterwards.
- [ ] **Step 7: Commit** `feat: Casa guests scene, guests button and residents chips`.

### Task 4: Docs and release notes

**Files:**
- Modify: `CHANGELOG.md` (Unreleased), `README.md` (Casa section, if it describes the switch)

- [ ] **Step 1:** Add one Unreleased line covering scene, control and residents list; update any README text that mentions the "Ospiti in casa" switch.
- [ ] **Step 2: Run** `npm run test:all` → PASS.
- [ ] **Step 3: Commit** `docs: guests scene, guests control and residents list`.
