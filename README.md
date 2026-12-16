<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/final/tana/svg/lockup-opossum-tana-on-dark.svg">
    <img src="brand/final/tana/svg/lockup-opossum-tana.svg" alt="opossum.tana" width="340">
  </picture>
</p>

<p align="center">
  <b>A calm Home Assistant wall panel for the front door.</b><br>
  Lights, shutters, “I’m leaving” and the energy meter at a glance, on a cheap Android tablet.
</p>

<p align="center">
  <a href="https://github.com/vefilippo/ha-dashboard/actions/workflows/tests.yml"><img alt="tests" src="https://img.shields.io/github/actions/workflow/status/vefilippo/ha-dashboard/tests.yml?branch=main&label=tests&style=flat-square&labelColor=3B1F3A&color=F3B489"></a>
  <img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-F3B489?style=flat-square&labelColor=3B1F3A">
  <img alt="Node 22" src="https://img.shields.io/badge/node-22-F3B489?style=flat-square&labelColor=3B1F3A">
  <img alt="Docker" src="https://img.shields.io/badge/docker-one%20container-F3B489?style=flat-square&labelColor=3B1F3A">
  <img alt="Home Assistant" src="https://img.shields.io/badge/Home%20Assistant-WebSocket%20API-F3B489?style=flat-square&labelColor=3B1F3A">
  <img alt="LAN only" src="https://img.shields.io/badge/network-LAN%20only-F3B489?style=flat-square&labelColor=3B1F3A">
</p>

<p align="center">
  <img src="docs/images/casa.png" alt="The Home page: the opossum at home, the I'm leaving button and eight room cards" width="860">
</p>

---

## Why

A Lovelace dashboard on a wall tablet works, but it's a general tool doing a specific job. This panel does one job: it's the thing you look at on the way out.

- **One glance:** which rooms are lit, which shutters are open, whether you're about to trip the meter.
- **One tap:** to leave or arrive, with a few seconds to change your mind.
- **No token on the tablet:** the tablet only shows a page. A small backend on your server holds the Home Assistant token.

The interface speaks **English and Italian**, chosen in Settings. Every text lives in one JSON file per language, so adding yours means copying `en.json` and translating it: see [Add a language](docs/guide.md#add-a-language).

## What's on the wall

|  |  |
|---|---|
| <img src="docs/images/energia.png" alt="Energy page"> | <img src="docs/images/clima.png" alt="Climate page"> |
| **Energy**: power at the meter against your contract limit, colour-coded as you get close; today vs. the same weekday's average, hour by hour; who's using it. | **Climate**: every room's temperature and humidity, the outside values, and 24 hours of history you can scrub with a finger. |
| <img src="docs/images/regola.png" alt="Room sheet with scenes and sliders"> | <img src="docs/images/settings-desktop.png" alt="Settings on a computer"> |
| **Adjust lights**: per-room scenes (any HA script or scene), brightness, white and colour presets, one light at a time or all together. | **Settings**: from a PC or phone, never from the tablet. Rooms, lights, scenes, sensors, energy, presence. |

**The Home page**

- **Presence-aware button.** "I'm leaving" when you're home, "I'm home" when you're not. Each runs a Home Assistant script you choose.
- **Undo window.** Leaving, arriving, "close all shutters" and "all lights off" wait a few seconds (10 by default), with an *Undo* bar on every screen.
- **Guests mode.** "Guests over" pauses your presence automations, and the house scene lights up. Several residents? Each one gets a chip showing home or away.
- **Rooms that know their order.** A room can turn *on* through a scene and turn *off* through a script. That's useful for smart bulbs behind a wall switch, which must go dark before the switch cuts their power.
- **Honest state.** Taps are optimistic, but they revert with *“Non ha risposto. Riprova.”* if HA doesn't confirm in time. A per-light wait hides flaky on/off flicker.
- **Back to Casa by itself.** After a minute it returns home, with a soft outline that fills up while it counts down.
- **Offline is obvious.** If HA or the backend goes away, the opossum plays dead and the controls grey out.

<p align="center">
  <img src="docs/images/settings-phone.png" alt="Settings on a phone" width="260">
</p>

## How it works

```mermaid
flowchart LR
  T["Android tablet<br/>Fully Kiosk"] -- "page + WebSocket<br/>(no token)" --> B["Panel backend<br/>Node 22, Docker"]
  P["PC / phone"] -- "/settings" --> B
  B -- "WebSocket API<br/>long-lived token" --> HA["Home Assistant"]
  B -. "statistics<br/>(read-only)" .-> HA
```

- **The backend** keeps one WebSocket open to Home Assistant. It turns HA's states into a small "view" for the panel. It accepts only named *intents* (`toggle_room`, `run_scene`, `all_covers`…), and only for the entities you configured.
- **The logic stays in Home Assistant.** The panel decides *which* script or service to call and *when*; your HA scripts decide *what happens*.
- **Nothing comes from the internet.** Fonts, icons and artwork are bundled. The panel works with the WAN down.
- **Locked down for a LAN.** Settings is refused from the tablet's IP, foreign `Host` headers are rejected (DNS-rebinding guard), and the HA URL can't be changed from the browser.

## Quick start

**Try it without Home Assistant.** This starts a fake HA with lights, shutters, sensors and statistics:

```bash
npm install
npm run dev          # panel: http://localhost:8125/   settings: http://localhost:8125/settings
```

**Run it for real.** Create a long-lived access token in HA (Profile → Security), then run the published image (amd64 and arm64):

```bash
docker run -d --name ha-dashboard --network host --restart unless-stopped \
  -e HA_TOKEN=your-long-lived-token \
  -e HA_URL=http://192.168.1.10:8123 \
  -e TZ=Europe/Rome \
  -v ha-dashboard-data:/data \
  ghcr.io/vefilippo/ha-dashboard:latest
```

Images are tagged `latest`, `X.Y` and `X.Y.Z` for every [release](https://github.com/vefilippo/ha-dashboard/releases). Settings live in the `/data` volume. Set `TZ` to your time zone, because the clock and the daily energy figures use it. To build the image yourself instead, run `docker build -t ha-dashboard solution` and use `ha-dashboard` as the image name.

Then:

1. Open `http://<server-ip>:8125/settings` from a PC and set up your rooms, scenes and sensors. A new install starts empty, in English; pick your language under Panel. Set the tablet's IP so the tablet can't open Settings.
2. On the tablet, point Fully Kiosk (or any kiosk browser) at `http://<server-ip>:8125/`. Use the IP, not a DNS name.

**Home Assistant pieces.** These are optional; ready-made YAML is in [`deploy/ha/`](deploy/ha):

| | |
|---|---|
| `script.esci` / `script.rientra` | what "I'm leaving" and "I'm home" do |
| `group.residenti` | who counts as a resident, for the presence button and the chips |
| your presence automations | the ones "Guests over" pauses |
| power and energy sensors with long-term statistics | the Energia page |

For the full reference (every page, every setting, the Synology deploy script, the tablet hardening tools), see **[docs/guide.md](docs/guide.md)**.

## Tablet

Built and tested on a 10" Android 11 tablet (AWOW CreaPad 1003) running Fully Kiosk. [`deploy/tablet/`](deploy/tablet) has adb tooling to debloat it, keep Wi-Fi awake and pin the kiosk, plus a step-by-step checklist. Every step is a dry run unless you pass `--apply`.

## Development

```bash
npm test             # node:test: backend and the pure frontend models
npm run test:all     # plus the pytest suites for the deploy, HA YAML and tablet tools
```

- Plain ES modules, no framework, no build step. The only runtime dependency is `ws`.
- `tools/fake-ha.js` is a small Home Assistant stand-in, used by both the tests and `npm run dev`.
- Design notes and decisions are in [`docs/specs/`](docs/specs); the history is in [`CHANGELOG.md`](CHANGELOG.md).

## Licence

The code is [MIT](LICENSE). The Opossum name, marks, mascot and icons are **not** covered by it; see [TRADEMARKS.md](TRADEMARKS.md). Run it at home as it is, but give a fork its own look. The bundled fonts are under the SIL Open Font License.
