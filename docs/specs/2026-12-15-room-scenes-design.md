# Casa: room scenes (design)

Date: 2026-12-15. Status: proposed, awaiting the owner's approval.
Builds on `2026-12-14-tana-redesign-design.md`.
Mockup: artifact "Scene per stanza – mockup" (source `.superpowers/mockups/scene.html`).
Owner's picks: T1=A, P2=A, D3=B, L4=A.

## Why

A tap on a room turns its lights on as they were last time. The owner wants a tap to give a
chosen look (Sala: "Soft", 3000 K at 75 %) and a few other named looks to pick from. Sala also
needs a switch-then-bulbs sequence (the BTicino switch powers the Tavolo bulbs) that only Home
Assistant can run reliably.

## Goals

1. Each room can list scenes: HA scripts or scenes, with a short name.
2. A tap on an off room runs its default scene. A tap on an on room turns it off, as today.
3. The room's light sheet shows the scenes as chips; a tap runs one.
4. The tile and the sheet show which scene was run last while it still applies.

Non-goals: scenes defined inside the panel (brightness, kelvin), editing scenes from the panel,
scenes across several rooms, changing the "Tutte"/per-light controls.

Anti-goals: a room with no scenes behaving differently from today; the panel running any script
or scene that is not in its settings.

## Approaches considered

- **HA scripts/scenes, referenced from settings (chosen, "A").** Logic stays in HA (Tavolo
  power-up), the owner's HA dashboard can use the same scripts.
- Scenes stored in the panel (brightness + palette colour). Quick to edit, but cannot do the Sala
  switch-then-bulbs sequence and HA would not know them.

## Design

### Settings

Per room, an optional `scenes` list: `{ entity, name }`, `entity` a `script.` or `scene.` id, `name`
up to 14 characters, at most 6 per room. The first one is the default (the order is editable in
the settings page with up/down, like other lists). Validation messages in Italian, same style as
`lightHold`. No scenes = today's behaviour.

### Tile (pick T1=A)

- Off room with scenes: tap runs the default scene (`script.turn_on` / `scene.turn_on`).
  Off room without scenes: `light.turn_on` as today. On room: turns off as today.
- While the room is on and a scene is "lit" (below), the sub-line shows a pesca outlined tag with
  the scene name, then the count: `[Soft] 4 di 4`. Otherwise the sub-line is unchanged.

### Sheet (picks P2=A, D3=B)

- A "Scene" row between the title and the light rows, one chip per scene, 52 px high.
- The default scene's chip carries a small dot; no other text and no hint line.
- Tap: the chip goes pending (dashed outline, spinner); it turns lit when HA reports the run, or
  shows "Non ha risposto. Riprova." after the usual timeout.
- Rooms without scenes show no row.

### Which scene is lit (pick L4=A)

HA has no "this scene is on". The panel lights the scene of the room whose last run (script
`last_triggered`, scene state timestamp) is the most recent, as long as:
- the room has stayed on since that run, and
- no light of the room was changed from the panel after that run.
Changes made outside the panel (HA dashboard, wall switch) clear it only when they turn the room
off. Scripts run from HA count, so the owner's HA dashboard button lights "Soft" too.

### Allowlist and safety

The intent carries the room and the scene entity; the backend accepts it only if that entity is in
that room's configured scenes. Same undo/coalescing rules as other light intents.

### HA side (`deploy/ha`)

- New `script.sala_soft` (turn on only, `mode: restart`): `switch_12` on, wait until the three
  Tavolo bulbs are reachable (timeout 5 s), then `light.luci_sala` at 3000 K, 75 %.
- Recommended, not required: set the Tavolo bulbs' `power_on_level` 191 and
  `start_up_color_temperature` 333 so they come up soft even without the wait.
- The existing automation "Configura Luci Sala - Soft" is left alone; the owner may later point the
  HA dashboard button at `script.sala_soft` (plus the off-order fix from the review).
- Applied to HA only after the owner's go.

## Left to the builder

Chip and tag styling within the Tana tokens (outline pesca, never filled); short-screen layout
(chips wrap; at 960×600 the sheet scrolls); tests for config validation, the allowlist, the
lit-scene rule and the tile tap.
