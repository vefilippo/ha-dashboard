# Tablet hardening (AWOW CreaPad 1003, Android 11, no root)

Goal: stop Wi-Fi drops, Google Play pop-ups and slowness, and point Fully Kiosk at the panel (`http://192.168.1.10:8125/`).

The tool is `tablet-setup.bat` (repo root), a wrapper for `deploy/tablet/tablet.py`. Run it from the repo root. Anything that changes the tablet is a **dry run** (it only prints the adb commands) until you add `--apply`. Output and backups go to `deploy/tablet/out/` (gitignored). `tablet-setup.bat` with no arguments prints help. Options `--adb PATH` and `--serial ID` are available before the subcommand.

## 0. Back up Fully

Fully Kiosk -> Settings -> Other settings (Altre impostazioni) -> Export settings to file. Copy the exported file to the PC. This is your way back for step 6.

## 1. USB debugging and adb

1. On the tablet: Settings -> About tablet (Informazioni sul tablet) -> tap "Build number" (Numero build) 7 times. Then Settings -> System -> Developer options (Opzioni sviluppatore) -> turn on USB debugging (Debug USB).
2. On the PC, download "SDK Platform-Tools for Windows" by hand from https://developer.android.com/tools/releases/platform-tools and unzip it so that `deploy/tablet/platform-tools/adb.exe` exists. (Alternatively put adb on PATH or pass `--adb`.)
3. Connect the tablet by USB, accept the "Allow USB debugging?" prompt (Consenti debug USB) on the tablet, then:

        tablet-setup.bat check

   It must print `OK: <serial> model=... android=11`. Exactly one device must be attached.

## 2. Update Android System WebView (before touching the Play Store)

Play Store -> search "Android System WebView" -> Update (Aggiorna). Do this BEFORE step 3, because the Play Store is in the debloat candidates and disabling it removes the only way to update WebView. If WebView is already current, nothing to do.

## 3. Inventory and debloat

        tablet-setup.bat inventory

Prints model, Android, WebView and Fully versions; writes the full package dump to `deploy/tablet/out/inventory-<timestamp>.txt` and suggestions to `deploy/tablet/out/debloat-candidates.txt` (one package per line with a `# reason`).

1. Copy `debloat-candidates.txt` to `deploy/tablet/debloat-approved.txt`. Delete every line you want to keep. Keep `com.android.vending` (Play Store) LAST in the file.
2. Dry run, check the printed commands:

        tablet-setup.bat debloat --list deploy\tablet\debloat-approved.txt

3. Apply:

        tablet-setup.bat debloat --list deploy\tablet\debloat-approved.txt --apply

By default packages are disabled for user 0 (`pm disable-user`), which is fully reversible. `--uninstall` uses `pm uninstall -k --user 0` (also reversible, via `restore`). Applied actions are appended to `deploy/tablet/out/actions.log`.

A hard-coded protected set is never touched even if listed: Fully, WebView, Google Play services (gms, gsf), system UI, Settings, package installers, shell, phone, `com.android.providers.*`, keyboards, Wi-Fi and network stack, permission controller, launchers (`*launcher*`), Bluetooth. Review the `com.mediatek.*` suggestions with care before keeping them in the approved list.

## 4. System settings

        tablet-setup.bat settings
        tablet-setup.bat settings --apply

Reads the current values and saves them to `deploy/tablet/out/settings-backup.json` (created once: a second run never overwrites the original values), then sets: Wi-Fi sleep policy never (`wifi_sleep_policy 2`), adaptive battery off, the three animation scales to 0 (faster UI), Wi-Fi background scanning off, system screensaver off, and whitelists Fully from Doze (`dumpsys deviceidle whitelist +de.ozerov.fully`). Reboot the tablet afterwards.

## 5. FRITZ!Box: fixed IP for the tablet

FRITZ!Box 4060 web UI (http://fritz.box): Heimnetz (Home Network) -> Netzwerk (Network) -> Netzwerkverbindungen, click the pencil next to the tablet, tick "Diesem Netzwerkgerät immer die gleiche IPv4-Adresse zuweisen" ("Always assign this network device the same IPv4 address"), Apply.

If Wi-Fi still drops: in WLAN -> Funkkanal (Radio Channel) and WLAN -> Funknetz (Wireless Network), check for band steering / "WLAN-Zugang für neue Geräte" and, with Mesh, Heimnetz -> Mesh -> the tablet entry for "Wechsel des Mesh-Repeaters/Funkbands". A tablet that hops between 2.4 and 5 GHz or between mesh nodes disconnects for seconds. Pin it to one band if the FRITZ!Box lets you, or move it away from marginal signal. Check the tablet's signal at its wall position (Settings -> Wi-Fi: RSSI better than about -65 dBm).

Then open the panel Settings page on the PC and enter the tablet's IP in `IP del tablet`.

## 6. Fully Kiosk settings

Open Fully's settings (swipe from the left edge, or the admin PIN).

- Web Content Settings -> Start URL: `http://192.168.1.10:8125/`
- Kiosk Mode: ON, with a PIN.
- Device Management / Advanced Web Settings: Launch on Boot ON.
- Web Auto Reload: Reload on network reconnect ON; Auto reload on page error ON.
- Remote Administration: keep ENABLED (the Home Assistant Fully Kiosk integration needs it).
- Screensaver: turn Fully's own screensaver OFF (the screen is managed by the HA motion automations).
- Advanced Web Settings -> Web Content Debugging: ON, only for step 7.

## 7. Measure the viewport

1. With the tablet on USB and Web Content Debugging ON, open Chrome on the PC at `chrome://inspect/#devices`, find the Fully page and click "inspect".
2. In the DevTools console run:

        [innerWidth, innerHeight, devicePixelRatio]

3. Report the three numbers to the controller (the panel layout targets 1280x800 and 960x600; sizes get adjusted if the real viewport differs).
4. Turn Web Content Debugging OFF again.

## 8. Enable the HA watchdog

Only now (the start URL is set), enable the watchdog automation as described in step 6 of `deploy/ha/README.md`.

## 9. 48-hour check

- No Google Play error pop-ups.
- If Wi-Fi dropped, the HA logbook shows watchdog recoveries (reload of the start URL).
- The panel is never stale for more than 1 minute (no "dati non aggiornati" banner lingering).

## Undo everything

        tablet-setup.bat restore
        tablet-setup.bat restore --apply

Re-enables every package in `actions.log` (`pm enable`, or `cmd package install-existing` for uninstalled ones), restores the settings backup (a value that was `null` is removed with `settings delete`) and removes the Doze whitelist entry only if Fully was not whitelisted before. `actions.log` records each package before the command runs, so even a command that timed out is reversed (re-enabling something already enabled is harmless). All `--apply` commands first check that exactly one authorized device is attached and report failed commands at the end. To revert Fully, import the settings file from step 0 (Other settings -> Import settings from file). If the Google Play pop-ups return, the Play Store was probably re-enabled.

## Optional: battery protection (not set up)

The tablet stays on the charger all day, which wears the battery. Spec section 9.5 describes limiting charge to 30-80 % with a smart plug driven by an HA automation (off at 80 %, on at 30 %). This needs a spare smart plug that reports power and an HA battery sensor for the tablet (the Fully integration provides one). It is NOT set up; do it only if you buy the plug.
