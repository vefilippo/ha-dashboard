# Opossum Tana — panel redesign

Date: 2026-12-14 · Status: draft for approval · Supersedes §5 (screen design) of `2026-12-14-entrance-panel-design.md`; everything else in that spec (backend, security, deploy, HA, tablet) still holds.

## 1. Intent

The first panel worked but looked like a generic dark admin template, with harsh colours (red/green/amber/blue), weak hierarchy and clunky chips. The owner wants it to become an **Opossum product**, *Opossum Tana* (`opossum.tana`), designed in the Opossum brand system (the Opossum brand kit, `BRAND.md`), and to feel warm and personal at the front door while staying readable in a few seconds.

## 2. Decisions taken with the owner (2026-12-14)

| Decision | Value |
|---|---|
| Product | Opossum Tana, lockup `opossum.tana`, Italian UI only |
| Mark | Parent head + roofline on the forehead (stroke 34, text-safe pesca); small build (≤ 48 px): solid roof triangle set higher. Approved: "yes" |
| Accent | pesca `#F3B489`; text-safe `#8E4F24` (8.11:1 vs plum, 5.83:1 on cream) |
| Mascot scene | "The little house" (approved pick): the approved *waiting* opossum, unchanged, sitting in the open door of a small house whose roof is the logo's roofline |
| Offline | the parent's approved *playing dead* opossum |
| Layout | Left column: mascot scene + presence line + big button + guests switch. Right: rooms as 2 × 4 cards, bulk actions below |
| Room cards | horizontal cards (2 columns × 4 rows), **20 px corner radius** (not pills); lit = dark card with pesca inset border + soft glow + filled pesca bulb; off = darker card, outline bulb in muted |
| Colour lights | presets, no colour wheel. White-temperature lights: Calda 2700 K, Naturale 4000 K, Fredda 6000 K. RGB lights: the three whites + Pesca, Rosa, Viola, Blu, Verde, Rosso tenue. In the "regola" sheet each colour-capable light (and "Tutte") has a 56 px swatch showing its current colour; tapping it opens the preset row under that light. The room card's bulb icon takes the real colour of the room's first lit colour light |
| Dimmable lights | tap card = on/off (restores last brightness, HA default — my call); dimmable rooms show "Accesa · NN%", a thin brightness bar and a 48 px "regola" button that opens a slider sheet (one "Tutte" slider + one per light, each with its own on/off button), auto-closes after 10 s idle |

Brand constraints applied: green and red are reserved for money, so no red/green buttons — states use plum/night surfaces, cream text and pesca. Pink never colours an error or destructive action. One mascot per screen. Mascot never in error states except the offline "playing dead" (allowed: offline banner).

## 3. Screen (1280 × 800 landscape, dark only)

```
┌───────────────────────────────────────────────────────────────────────────┐
│ [mark] opossum.tana                         ☁ -0,2° · min -1° max 6°  08:42│
├──────────────────────────┬────────────────────────────────────────────────┤
│                          │ ┌ Ingresso   ○ Spenta ┐ ┌ Sala  ● Accesa·60% [aperta][⚙]┐ │
│      (little house       │ ┌ Cucina     ● Accesa ┐ ┌ Studio ● Accesa  [aperta]    ┐ │
│       with opossum)      │ ┌ Camera ○ Spenta [chiusa]┐ ┌ Bagno ● Accesa [chiusa]  ┐ │
│                          │ ┌ Disimpegno ○ Spenta ┐ ┌ Terrazza ○ Spenta           ┐ │
│  Sei a casa, Marco.    │                                                    │
│  4 luci accese · 2 aperte│ ( Spegni tutte · 4 ) ( ▲ Apri tutte ) ( ▼ Chiudi tutte ) │
│  (    Esco di casa    )  │                                                    │
│  [●] Automazioni attive  │                                                    │
└──────────────────────────┴────────────────────────────────────────────────┘
```

- Theme: dark only (entrance panel, screen sleeps on no-motion; a light theme is a non-goal for now). Tokens = Opossum dark tokens: bg `#1D0F1D`, surface `#2A172A`, surface-2 `#3B1F3A`, border `#55354F`, text `#FBF4E9`, muted `#C4B2BD`, accent pesca `#F3B489`, on-accent `#1D0F1D`.
- Type: Bricolage Grotesque 600/800 (presence line, clock, sheet titles), Figtree 400/500/700 (everything else); `font-variant-numeric: tabular-nums` for clock, temperatures, counts, percentages. Font files are **bundled locally** (woff2, SIL OFL 1.1, from Google Fonts) — the panel makes no internet requests.
- Radius: cards 20 px; buttons, chips, switches pill.
- Sizes keep the original minimums: touch targets ≥ 48 px (≥ 64 px for the big button and bulk actions), labels ≥ 18 px except secondary state text (≥ 15 px — deliberate exception, was 18), key numbers ≥ 40 px.
- Header: small-build lockup `lockup-opossum-tana-small-on-dark.svg`, weather line, clock.
- Favicon/PWA icons from `brand/final/exports/web/`.

## 4. States (copy is Italian, written not translated)

| State | Presence line | Sub-line | Big button | Notes |
|---|---|---|---|---|
| leave (you're the only one home) | "Sei a casa, {nome}." | "{N} luci accese · {M} tapparelle aperte" / "Tutto spento" | **Esco di casa** (pesca) | {nome} = friendly name of the one resident at home |
| others (≥ 2 home) | "In casa siete in {n}." | "Esco: non tocco luci e tapparelle" | Esco · altri in casa (muted) | tap → toast "Altri in casa — nessuna azione" |
| arrive (nobody home) | "Eccoti a casa." | "Tutto spento, tapparelle chiuse" (or counts) | **Sono a casa** (pesca) | |
| guests ("Ospiti in casa" on) | "Ci sono ospiti." | "Automazioni di presenza in pausa" | normal button for the presence state (still works) | see §5c |
| unknown | "Non so chi c'è in casa." | "Controlla il gruppo Residenti" | n/d (muted, inert) | |
| offline / stale > 15 s | "Faccio il morto." | "Non sento Home Assistant. Riprovo da solo." | greyed | cream banner on top: "Niente rete: faccio il morto. Riprovo da solo."; mascot = playing dead; right side greyed and inert |

## 5. Backend changes (contract additions)

- **View**: each room gains `lights: [{entityId, name, on, brightness (0–100|null), dimmable}]`, `brightness` (average of the on, dimmable lights, null if none) and `dimmable` (any light dimmable). Light **groups** configured for a room (e.g. `light.luci_sala`) are expanded to their members (`attributes.entity_id`) for the slider sheet; members not themselves in the config are allowed only through their group (allowlist = config entities + members of configured groups). `dimmable` = `supported_color_modes` contains anything other than `onoff`.
- View also gets `residentName` (friendly name of the single resident at home, for "Sei a casa, {nome}.") and `homeCount` (already there).
- `lights[]` also carry `colorMode` (`'rgb'` if `supported_color_modes` has hs/rgb/rgbw/rgbww/xy, `'ct'` if only color_temp, else null) and `color` (current colour as `#rrggbb`, from `rgb_color`, or from `color_temp_kelvin` mapped to the nearest white preset).
- **Intents**: `light_color {entityId|room, preset}` (preset id from the presets saved in Settings — defaults: `calda|naturale|fredda` → `color_temp_kelvin` 2700/4000/6000; `pesca|rosa|viola|blu|verde|rosso` → `rgb_color`; `ct` lights accept only the three whites, `rgb` lights accept all nine; an unknown preset, or a colour preset on a `ct` light, → IntentError; with `room` it applies to every colour-capable light of the room that accepts the preset). `light_brightness {entityId, pct}` (0 → turn_off, 1–100 → `light.turn_on` with `brightness_pct`), `light_toggle {entityId}`; `entityId` must be a configured light or a member of a configured group; `room_brightness {room, pct}` sets all dimmable lights of the room. Existing intents unchanged.
- Debounce slider traffic: the frontend sends at most one brightness intent every 250 ms per light (and the final value on release).

### Settled during review (my calls)

- Config `lights` stay as today: `light.*` or `switch.*`. `switch.*` → `dimmable:false`. A room shows "regola" if any of its lights (or group members) is dimmable.
- The server already caches **all** HA states, so group members and `supported_color_modes` are available without new subscriptions.
- "Tutte" slider / `room_brightness`: acts on the room's **dimmable** lights only (pct > 0 turns them on at that level, including ones that were off; 0 turns them off). Non-dimmable lights are left alone; they have their own on/off button in the sheet.
- The 250 ms slider throttle is frontend-only; the backend's 3 s debouncer stays on `presence_button` only. No backend rate limit (LAN, allowlisted).
- `residentName` is null unless exactly one resident is home; the line then falls back to "Sei a casa."
- Staleness stays client-side (no message for > 15 s, or `haConnected:false`), as today.
- Art: `build_tana.py` also writes the "little house" scene (`tana/svg/scene-casetta-on-dark.svg`) into `brand/final`; the playing-dead mascot is copied from the parent brand files. The panel serves both as local SVGs.
- 960 × 600 is a sanity check only; the real viewport is measured on the tablet (tablet README step 7) and the layout tuned then.

## 5a. Temperature and humidity (revised 2026-12-14)

- **Room cards (variant V1, chosen):** rooms with sensors (today Sala, Camera, Studio) show a small badge in the card's **top-right corner**: "23,3°" (bold, one decimal) + drop icon "28%" (lighter). Muted on off cards, cream on lit cards. Rooms without sensors show nothing.
- **Header:** no outside temperature (owner disliked it there); it shows the weather icon and today's min/max, plus rain only if **"Mostra pioggia"** is on in Settings (default **off** — not all of the owner's weather sources provide it). Even when on, rain is omitted when the forecast has no precipitation value.
- **Third page "Clima" (layout B, chosen)**, reached by swiping like Energia (dots + page name after the dots):
  - A strip of chips, one per room with a sensor (colour bar, name, big temperature, humidity) plus a "Fuori · Roma" chip (outside temperature + humidity, from the configured outside sensors). Tapping a room chip hides/shows its line in the chart.
  - "Ultime 24 ore" chart: one line per visible room, colours matching the chips (Sala pesca, Camera rosa #E8A0C0, Studio cream — assigned in config order from a fixed palette); a **Temperatura / Umidità** segmented switch; y-axis labels on the right (1° or 5 % steps); **time axis** every 4 hours ("23:00 … 19:00 … adesso"). Outside is **not** plotted (its range would flatten the indoor lines).
  - **Touch:** press or drag on the chart → a dashed vertical cursor with dots on each line and a cream tooltip with the time ("14:20") and each room's value; the cursor disappears 4 s after release. No hint text under the chart (owner's choice).
  - Data: `recorder/statistics_during_period`, `period: 5minute` (or `hour` if 5-minute stats are unavailable), `types: [mean]`, for the configured temperature and humidity sensors over the last 24 h; refreshed every 5 minutes.
- **Settings:** per room an optional temperature sensor and humidity sensor (`sensor.*`, device_class temperature / humidity); outside temperature and humidity sensors. `/api/entities` also allows the `sensor` domain (filtered by device_class).
- Room cards use `grid-template-columns: minmax(0,1fr) minmax(0,1fr)`.

## 5b. Pages, energy and settings (added 2026-12-14)

- **Three pages**, swiped horizontally (or tapped via the dots + page name at the bottom): **Casa** (the screen above), **Energia** and **Clima** (§5a). After 60 s without touches the panel returns to Casa. Sockets and terrace awnings are deferred by the owner.
- **Energia** (prototype `tana-prototipo-v6`):
  - "Al contatore adesso": instant power = `Totale` + `Garage` power sensors, as kW with two decimals, against the **contract limit (default 4,5 kW, set in Settings)**, with a gauge and "NN% di 4,5 kW".
  - Colour coding by share of the limit (no green/red — brand rule; pesca + inversion instead):
    - < 70 %: gauge in muted cream, line "Tutto tranquillo."
    - 70–89 %: gauge pesca, line "Occhio: sei al NN%." in pesca.
    - 90–100 %: gauge, big number and line in pesca, card gets the pesca glow border: "Sei a 4,2 kW su 4,5. Aspetta prima di accendere altro."
    - > 100 %: the card inverts (cream background, plum text and gauge): "Oltre il limite: 4,7 kW su 4,5. Spegni qualcosa."
    - Messages never list appliances (owner's choice: keep it simple; the "Chi consuma in casa" list shows who). System messages, no jokes.
  - The wide card stretches so its bottom edge aligns with the "Chi consuma in casa" card.
  - Below the meter, **one wide card** (option A, chosen): a row of three figures — **Oggi** (kWh of Totale so far, plus "±X,X rispetto al solito" in pesca when above usual), **Questo mese** (kWh, daily average), **Garage** (W now, kWh today) — and under it **"Oggi, ora per ora"**: one bar per hour of today (future hours as empty stubs, current hour in pesca) with a cream **step line = average of the same hour over the last N same weekdays** (e.g. the last 8 Mondays if today is Monday; **N set in Settings, default 8**). Hours more than 30 % (and > 0,2 kWh) above their average are drawn in pesca. "Rispetto al solito" = today's kWh so far − the average of those N days up to the same hour. Legend: "oggi" / "media ultimi N lunedì" (weekday name in Italian).
  - "Chi consuma in casa": the sub-meters of Totale (configured list), sorted by current power with a small bar each, plus **Altro** = Totale − sum of sub-meters (never negative).
  - Daily/monthly kWh come from HA long-term statistics (`recorder/statistic_during_period` over the configured energy sensors, `change` since local midnight / first of the month), refreshed every 5 minutes; the hourly bars and the weekday averages use `recorder/statistics_during_period` with `period: hour` and `types: [change]` on the Totale energy sensor (today, and the N same weekdays before it). No new HA sensors.
- **Settings additions**: energy section — `Totale` power sensor + its energy (kWh) sensor, `Garage` power + energy sensors, sub-meter power sensors (multi-select), contract limit in kW (number, default 4.5), number of past same weekdays for the average (1–20, default 8); weather section — "Mostra pioggia" switch (default off); colour section — the white presets (name + kelvin, 1500–6500) and the colour presets (name + colour picker), editable, add/remove, max 12. The server only accepts preset ids that exist in the saved config.
- **Fonts**: the owner approved downloading Bricolage Grotesque and Figtree woff2 (SIL OFL 1.1) into `solution/public/fonts/` with their licence file.

## 5c. Review rulings (brand + UX review 2026-12-14, owner decisions)

Source: `.superpowers/brainstorm/…/review-fable.md`. These rules override anything above that conflicts. Prototype reference: `tana-prototipo-v22.html`.

**Owner decisions (2026-12-14)**
1. "Altri in casa": no big button. Presence line "In casa siete in {n}." + sub-line "Se esci, luci e tapparelle restano come sono."
2. Undo: "Esco di casa", "Sono a casa", "Spegni tutte", "Apri tutte", "Chiudi tutte" show an undo bar with a shrinking countdown and an "Annulla" button (≥ 48 px) for **10 s, configurable in Settings** ("Tempo per annullare", 3–30 s). How it applies:
   - "Esco di casa" / "Sono a casa" call the HA scripts chosen in Settings (default `script.esci` with `max_home: 1` / `script.rientra`). The scripts — not the panel — decide which lights, sockets and shutters are touched (one place, shared with the GPS automations). The panel **waits for the undo window and only then calls the script**; Annulla means the script is never called. The panel shows the expected outcome in the bar ("Esco: tra 10 s spengo e chiudo." / "Rientro: tra 10 s apro.") without predicting device by device.
   - "Spegni tutte" / "Apri tutte" / "Chiudi tutte" act on the configured rooms: lights change at once and are restored to their previous state on Annulla; shutter commands are only sent when the bar expires.
   - The delay is held in the backend (so a page reload or a second tap can't double-fire); a second tap on the same button during the window does nothing.
3. Energy alert on Casa: from 90 % of the limit a one-line strip under the header ("Sei a 4,2 kW su 4,5.", pesca); over 100 % it inverts to cream/plum ("Oltre il limite: 4,7 kW su 4,5. Spegni qualcosa."); tap opens Energia. Nothing below 90 %.
4. Neutral greeting: "Eccoti a casa." (no "Bentornato").
5. Lamp presets Verde and Rosso tenue are kept — recorded brand exception (they show the lamp's real colour, not money).

**Interaction**
- Pager: labelled segmented control "Casa · Energia · Clima" at the bottom (segments ≥ 120 × 48, current = cream on surface-2), ≥ 24 px clear above. Swipe also works anywhere (≥ 60 px, mostly horizontal; a swipe cancels the tap it started on) **except** inside the Clima chart, which owns horizontal drags.
- Return to Casa after **N s without touches (Settings "Ritorno a Casa dopo", 15–300 s, default 60)**; any touch resets it; paused while the chart cursor is active; not running when offline.
- **Visible idle timer** (owner request): on Energia and Clima a 4 px line runs around the panel's outer edge (inside the 22 px corner radius), starting at the top centre and filling clockwise in pesca over a `border`-coloured track, linearly over the N s. Any touch resets it to empty; when it closes the panel returns to Casa. Not shown on Casa, while the chart cursor is active, or offline.
- Room cards: the right-hand action zone (from the first button to the edge, full height) never toggles the room; buttons' hit areas span the card height.
- "regola" appears on rooms with more than one light **or** any dimmable light; non-dimmable lights in the sheet read "solo acceso/spento". Cards show partial state ("1 di 2 accese"). Counts are per **room** everywhere ("4 stanze accese", "Spegni tutte · 4").
- Pending/failed commands: optimistic change with a pending look (border at 50 %) until HA confirms; after 3 s without confirmation revert and toast "Non ha risposto. Riprova." (no mascot, no joke).
- Shutters: state chip "aperta / chiusa / a metà" (a metà when `current_position` is between 5 and 95); while moving "si apre… / si chiude…" with an animated icon; tap while moving = stop (`cover.stop_cover`, added to the intents allowlist). Shutter state always comes from the HA `cover.*` entity (`opening`/`closing`/`open`/`closed`, `current_position`), whoever moved it (script, panel, wall switch, automation). If a cover never reports `opening`/`closing`, a command sent **from the panel** shows "si apre… / si chiude…" until HA reports the new state (max 60 s); movements started elsewhere then show only the final state. Check the real covers' behaviour at first deploy.
- Sheet: auto-close after 10 s idle (any touch inside resets), 20 s while a preset row is open, shown as a thin shrinking bar; swatches are rounded squares (12 px), selected ring cream; "Tutte" swatch neutral when lights differ.

**Visual**
- Pesca budget: filled pesca only for the primary big button and data fills (slider, gauge, chart highlights). Lit rooms keep pesca border + glow + bulb. Open-shutter chip = surface-2 with cream icon/label. Switch on = cream knob on a pesca-outlined track; off = border-strong outline. Inert/secondary buttons are outline-only.
- Meter 90–100 %: no glow (that is the lit-room look) — thicker gauge with a 100 % limit tick, number and message in pesca. The gauge may run to ~120 %.
- Guests (owner decision 2026-12-14): the switch is "Ospiti in casa" (off by default). On → the two presence **automations** in HA are turned off (GPS leave/arrive no longer fire); presence line "Ci sono ospiti.", sub-line "Automazioni di presenza in pausa". **The big button keeps working** and shows what presence says ("Esco di casa" / "Sono a casa"; hidden in "others"/"unknown" as usual) — pressing it is an explicit choice, so it calls the script after the undo window even with guests on. Guests are not `person.*` entities, so the residenti guard in `script.esci` does not block it. Switching "Ospiti in casa" off re-enables the automations. Backend: `suspended` is no longer a presence state that disables the button — `view.presence` is computed from residenti only, and `automationsOn` is reported separately (code change in `view-model.js` / `intents.js`: `presence_button` must not return [] just because automations are off).
- Unknown: no big button; "Non so chi c'è in casa." / "Controlla il gruppo Residenti nelle impostazioni."
- Offline: the banner **pushes the layout down** (header and clock stay whole): "Non sento Home Assistant. Riprovo da solo."; headline "Faccio il morto." (the only joke); sub-line "Ultimo dato: HH:MM"; big button hidden; **all three pages** greyed and inert, Energia and Clima stamped "Ultimo dato: HH:MM".
- Legibility: informative text ≥ 15 px (the corner temperature badge is a deliberate arm's-length second tier); all secondary text and axis labels `text-muted` #C4B2BD; chart bars ≥ 60 % opacity; off cards get a 1 px `border` hairline; long room names truncate with an ellipsis.
- Energia hourly chart: x-labels "00 06 12 18" (15 px), one reference gridline "1 kWh", current hour = cream outline + "adesso", above-average hours pesca, legend "oggi · media ultimi N {giorno} · sopra la media"; more height.
- Clima chart: ticks at real full hours, drawn at real pixel size; tooltip flips below when lines are in the top third; series dots with a 2 px plum ring; "Fuori · Roma" chip on plain surface and non-interactive; humidity with the drop icon.
- Header: small lockup · weather icon + min/max (real minus sign "−1°") · date ("lunedì 14 dicembre", muted) + clock. No glyph icons (☁ ▲ ▼): all icons are inline monoline SVGs. Icon-only buttons have aria-labels ("Regola luci"). Decorative mascot SVGs are `aria-hidden` without `<title>`. Radii: sheet 20, tooltip 12. `tabular-nums` on every number.

**Brand bookkeeping**: Tana's `PRODUCT.md` (skills PR) records two approved exceptions: the always-on little-house mascot on Casa, and the Verde / Rosso tenue lamp presets.

## 6. Approaches considered (for the room cards)

| | Option | Outcome |
|---|---|---|
| A | Square tiles, glow border + bulb icon | colour treatment adopted |
| **B** | Horizontal cards, 2 × 4, bulb left, shutter button right | **structure adopted**, with A's colours and 20 px corners |
| C | "Windows of the house" | dropped (cute, less legible) |

## 7. Brand bookkeeping

- `brand/` in this repo is the source of truth for Opossum Tana (`python brand/tools/build_tana.py`).
- Record the product in the skills repo through a pull request (the skills repo, `skills/opossum-brand/products/tana/` from `_template`), with the owner's approval quotes and dates, the mark beside Split and Tally, light/dark/mono/small builds, favicons, lockups, contrast table, and the new mascot scene ("little house") as a product-specific mascot scene. **Pushing and opening the PR needs the owner's go-ahead.**

## 8. Non-goals

Light theme; a free colour wheel or arbitrary RGB (presets only); renaming rooms from the panel; animations beyond a ≤ 150 ms press feedback and the sheet slide-in.

## 9. Left to the builder

Preset RGB values (start from the prototype: Pesca #F3B489, Rosa #F6A3C0, Viola #B48CF0, Blu #7FA8FF, Verde #8FE3A8, Rosso tenue #FF8A80); exact icon drawings (bulb on/off, shutter open/closed, sliders) in the Opossum monoline style; slider component details (drag + tap-to-set, 56 px track); where the toast sits; exact spacing to fit 960 × 600 as well.
