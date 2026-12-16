# Settings: sections and one room at a time (design)

Date: 2026-12-16. Status: approved by the owner on 2026-12-16.
Builds on `2026-12-14-entrance-panel-design.md` (Settings) and `2026-12-15-room-scenes-design.md`.
Mockup: artifact "Impostazioni: nuova struttura" (source `.superpowers/mockups/settings.html`).
Owner's picks: S1=A, R2=A, S3=A, W4=A.

## Why

The owner edits Settings from a computer and, since 2026-12-16, from a phone. The page is one
long column: about 7,400 px on a computer and 13,700 px on a phone. The 8 rooms are 4,400 px of
it, because every room is always open and lists every light and shutter in Home Assistant, and
the "Attesa luci" list repeats every room light. The owner said: too much scrolling, on the
phone and on the computer.

## Goals

1. One section on screen at a time, reachable in one tap.
2. One room open at a time; a room shows only what it uses.
3. A typical room or section fits in about one to one and a half screens, phone and computer.
4. Same data, same saved file, same checks: only the page changes.

Non-goals: new settings, changes to the saved config or `PUT /api/settings`, the panel itself.

Anti-goals: losing unsaved edits when switching sections or rooms; a room's problem hidden
because the room is closed; anything wider than the screen.

## Approaches considered

- **Sections + room list + room editor (chosen, S1=A, R2=A).** Computer: menu on the left;
  Stanze shows the room list on the left and the open room on the right. Phone: tabs at the top;
  Stanze shows the list, a tap opens the room, "‹ Stanze" goes back.
- One page, folded sections (S1=B). Fewer moves, but the open section still grows long and the
  computer wastes width.
- Room grid like Casa (R2=B). Familiar, but tiles carry less summary and the editor has to open
  below the grid.

## Design

### Sections

Five sections, Italian names, in this order:

| Section  | Contains (today's blocks)                                   |
|----------|-------------------------------------------------------------|
| Stanze   | Stanze (+ Attesa luci, now per light inside the room)      |
| Luci     | Colori                                                      |
| Energia  | Energia                                                     |
| Casa     | Fuori, Meteo, Presenza                                      |
| Pannello | Pannello, Tablet                                            |

- Computer (wider than 900 px): a sticky menu on the left, current section marked (pesca
  outline). Phone and narrow windows: a sticky row of tabs under the header, scrollable sideways
  if it does not fit.
- The address keeps the place: `#stanze`, `#stanze/3` (room 3, counting from 1), `#luci`,
  `#energia`, `#casa`, `#pannello`. Reload and the browser Back button work; on the phone Back
  from a room returns to the list. Unknown or out-of-range addresses fall back to `#stanze`.
- Without an address: computer opens Stanze with the first room; phone opens the Stanze list.
- All sections stay in the page (hidden, not rebuilt), so unsaved edits survive switching.
  "Salva", "Modifiche non salvate" and the warning boxes stay in the sticky header area for
  every section. The page still warns before leaving with unsaved edits.

### Stanze

- **Room list.** One row per room: order number, name, a summary ("2 luci · tapparella ·
  3 scene"; "nessuna luce" when empty), and `›`. The open room is marked. Below: "+ Aggiungi
  stanza" and the 8-room note. Adding a room opens it.
- **Room editor**, top to bottom:
  1. Name, ▲ ▼ (move), delete (bin icon with label "Elimina stanza"). Deleting opens the
     previous room (computer) or the list (phone).
  2. **Luci**: one row per chosen light: name, entity id, "attesa [n] s", ×. Under the title:
     "Attesa: secondi che un nuovo stato deve durare prima che il pannello lo mostri. 0 = subito."
     Then "+ Aggiungi luce": opens a search box with the light and switch entities not yet in
     the room (name or id contains the text); a tap adds one and closes it; Esc or "Chiudi" closes.
     A configured id missing from HA shows "(non trovato)".
     The wait is the existing `lightHold` value of that light (shared if the same light is in two
     rooms, as today). The separate "Attesa luci" block goes away.
  3. **Tapparella**: one select, "— nessuna —" plus every cover (max 1 per room already).
  4. **Scene**: as today, one row per scene; on narrow widths the script select takes its own line.
  5. **Sensori**: temperature and humidity selects (side by side when there is room).
- A room with a check error is marked in the list ("!" and the outline), so closed rooms do not
  hide problems; the error list at the top stays as today.

### Other sections

- **Luci**: whites and colours as a grid of compact tiles (3 across on a computer, 1–2 on a
  phone): swatch (colour picker for colours), name, kelvin for whites, ×. "+ Bianco",
  "+ Colore", and the "9 di 12" count.
- **Energia**: the four sensor selects (2 × 2 on a computer); sub-meters as chosen rows plus
  "+ Aggiungi" with the same search as lights (max 20); limit and days on one line each.
- **Casa**: Fuori (temperature, humidity, city), Meteo, Presenza (scripts, group, residents,
  link to HA); presence automations as chosen rows plus "+ Aggiungi".
- **Pannello**: the three panel settings, then tablet IP with its note.

### Look

Same Tana tokens and fonts as today. Touch rules from 2026-12-16 stay (44 px targets on touch,
16 px field text). Icons are inline SVG (no emoji).

## Code shape (builder's call within this)

- Pure helpers in `settings-model.js`, unit-tested: `roomSummary(room)`, `parseRoute(hash,
  roomCount, wide)` → `{ section, room }`, `routeHash(route)`, `pickerMatches(items, chosen,
  query)`, `setCover(room, idOrNull)`, `roomsWithErrors(state)`.
- `settings.html` and `settings.js` restructured around the sections; one shared
  "chosen + add" picker used by lights, sub-meters and presence automations.
- No server change. Visual checks at 390 × 844 (touch) and 1280 × 800.

## Left to the builder

Exact spacing, tile sizes, wording of small labels not quoted here, and whether the picker
closes on outside click.
