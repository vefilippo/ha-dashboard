# Home Assistant changes for the entrance panel

Nothing here is applied automatically. Apply the steps in order from the HA UI (Settings, in Italian: Impostazioni).
Validate the files offline with `python -m pip install -r deploy/ha/requirements.txt && python -m pytest deploy/ha -q`.

## Checklist

1. **Back up** the two existing automations: open `I'm Leaving Home` and `I'm Coming Home`, three-dot menu, "Edit in YAML", copy the YAML into a safe file.
2. **Create the `Residenti` group** (entity id `group.residenti`, member `person.marco`). The HA UI has no person-group helper, so use YAML: add to `configuration.yaml`
   ```yaml
   group:
     residenti:
       name: Residenti
       entities:
         - person.marco
   ```
   then Developer tools, YAML, reload "Groups" (or restart HA). Check in Developer tools, States that `group.residenti` exists and has an `entity_id` attribute listing the persons.
3. **Paste the scripts** from `scripts.yaml`: for each of `esci` and `rientra` create a script (Settings, Automations & scenes, Scripts, Add script, Create new script, Edit in YAML) and paste its body. The ids must be `script.esci` and `script.rientra` (or append the whole file to `scripts.yaml` and reload scripts).
4. **Replace the automations' YAML** with the two items in `automations-presence.yaml` (keeps ids, aliases and triggers; the SSID trigger stays disabled). Behaviour notes: the leaving automation has no cooldown (`script.esci` is idempotent and HA sets its `last_triggered` even when the guard stops it); the coming automation skips if `script.rientra` ran in the last 10 minutes.
5. **Remove the stale cover** `cover.rolling_shutter_switch_1_window_covering` from the `cover.tapparelle` group helper (Settings, Devices & services, Helpers, Tapparelle, Group options). It no longer exists; `cover.studio_tapparelle_studio` stays.
6. **Add the watchdog**: new automation, Edit in YAML, paste `watchdog.yaml`. Before enabling it, make sure the Fully Kiosk start URL is `http://192.168.1.10:8125/` (done in the tablet task); otherwise `load_start_url` reloads the old page.
7. **Create a dedicated token** for the panel server: Profile (bottom left), Security, "Long-lived access tokens", Create token, name `ingresso`. Copy it once and put it ONLY in `deploy/server/deploy.config.json` as `env.HA_TOKEN` (the panel settings page has no token field). Do not reuse another token, so it can be revoked on its own.
8. **Verify**
   - `script.esci` with `max_home: 0` while you are home: Developer tools, Actions, `script.turn_on` on `script.esci` with data `variables: {max_home: 0}`. The script stops at the first step; open the trace (Scripts, esci, Traces) and see the stop reason "Troppi residenti in casa...". Lights and covers do not change.
   - Press "Esco di casa" (or run the script with `max_home: 1`) with all shutters already closed: the lights still turn off.
   - Same call with `max_home: 1` (the panel button does this): the script runs (lights off, covers closed, notification "Casa chiusa!"). Run it when it is fine to close the house.
   - Two people home: temporarily add a second person (another phone tracker or a test person entity set to `home`) to `group.residenti`; with `max_home: 1` the script must stop. Remove the extra member afterwards.
   - Watchdog: on the tablet (or via Fully) open a different page; after 2 minutes the start URL is reloaded (button `load_start_url`); if the page is still wrong 2 minutes later, the browser is restarted; after another 2 minutes the tablet is restarted, and after 5 more minutes a notification "Pannello ingresso: riavvio non riuscito" is sent if it is still wrong. Check the automation trace.
   - Optional: switch the tablet off the network for 15 minutes to see the "Pannello ingresso non raggiungibile" notification.

Troubleshooting: if `script.esci` seems to do nothing, open its trace (Scripts, esci, Traces); a stop at the first step means the Residenti guard counted more residents home than `max_home`.
With a revoked or invalid token the panel retries every 60 s; if HA's `ip_ban_enabled` is on, this can ban the NAS IP. Replace the token promptly.

## Room scenes (optional)

A Casa room can list HA scripts or scenes in the panel Settings ("Scene" under each room); the first one runs when you tap the room while it is off, and the light sheet shows all of them as chips. `scripts.yaml` has `sala_soft` for the Sala:

1. **Create `script.sala_soft`** like the other scripts (paste the body of `sala_soft`). When the BTicino switch `light.switch_12_lightbulb` (which powers the three Tavolo bulbs) is off, it turns it on and waits up to 5 s until the bulbs boot and report on (with the switch already on there is no wait); then it sets `light.luci_sala` to 3000 K, 75 %. It only turns on: the panel turns the room off itself.
2. **Optional, recommended: soft start-up on the Tavolo bulbs.** For each of `sala_tavolo_1`, `tavolo_2`, `tavolo_3` set `number.<bulb>_power_on_level` to 191 (about 75 %) and `number.<bulb>_start_up_color_temperature` to 333 (3000 K). The bulbs then come up soft as soon as they get power, even before the script's last step.
3. **Panel Settings**: Sala, Scene, "Aggiungi scena", pick `script.sala_soft`, name `Soft`. Add more looks the same way (each one a script or scene).
4. **Your HA dashboard button** ("Luci Sala" in Principale, Sala) still triggers the automation "Configura Luci Sala - Soft". To share the same behaviour, point it at `script.sala_soft` for on. If you keep the automation, swap its off steps: turn off `light.luci_sala` first and `light.switch_12_lightbulb` last; switching the power off first leaves the Tavolo bulbs shown as on.
