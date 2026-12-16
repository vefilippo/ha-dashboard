#!/usr/bin/env python3
"""Tablet hardening over adb (no root). See README.md in this folder.

Everything that changes the device is a dry run unless --apply is given.
"""
import argparse
import fnmatch
import json
import os
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT_DIR = HERE / "out"
BUNDLED_ADB = HERE / "platform-tools" / "adb.exe"
FULLY = "de.ozerov.fully"

# Packages that debloat will never touch, even if listed in the approved file.
PROTECTED = [
    "de.ozerov.fully", "com.google.android.webview", "com.android.webview",
    "com.google.android.gms", "com.google.android.gsf", "com.android.systemui",
    "com.android.settings", "com.android.packageinstaller",
    "com.google.android.packageinstaller", "com.android.shell", "com.android.phone",
    "com.android.providers.*", "android", "com.android.inputmethod.*",
    "com.google.android.inputmethod.*", "com.android.networkstack*",
    "com.android.wifi*", "com.google.android.networkstack*",
    "com.android.permissioncontroller", "com.google.android.permissioncontroller",
    "*launcher*", "com.android.bluetooth",
    "com.google.android.wifi.resources", "com.android.captiveportallogin",
    "com.android.nfc", "com.android.server.telecom", "com.android.keychain",
    "com.android.location.fused", "com.google.android.ext.services",
    "com.android.ext.services",
]

# com.mediatek.* packages with these words in the name are likely connectivity: never suggest.
MTK_RISKY = ("wifi", "connectivity", "telephony", "ims", "wlan", "omacp", "gba")
PACKAGE_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$")
ERROR_MARKERS = ("error", "exception", "unknown package", "not installed", "failure")

# (glob pattern, reason). Order matters; Play Store must stay last.
CANDIDATE_RULES = [
    ("com.google.android.youtube", "YouTube, not needed on a kiosk"),
    ("com.google.android.apps.youtube.music", "YouTube Music"),
    ("com.google.android.apps.youtube.*", "YouTube app"),
    ("com.google.android.gm", "Gmail"),
    ("com.google.android.apps.maps", "Google Maps"),
    ("com.google.android.apps.photos", "Google Photos"),
    ("com.google.android.apps.docs", "Google Drive"),
    ("com.google.android.apps.tachyon", "Google Duo / Meet"),
    ("com.google.android.apps.meetings", "Google Meet"),
    ("com.google.android.googlequicksearchbox", "Google app / Assistant"),
    ("com.google.android.apps.googleassistant", "Google Assistant"),
    ("com.android.chrome", "Chrome, Fully uses WebView not Chrome"),
    ("com.google.android.play.games", "Play Games"),
    ("com.google.android.videos", "Google Play Movies"),
    ("com.google.android.apps.nbu.files", "Files by Google"),
    ("com.google.android.music", "Play Music"),
    ("com.awow.*", "AWOW vendor extra"),
    ("com.mediatek.*", "MediaTek non-core extra (check before approving)"),
    ("com.android.fmradio", "FM radio"),
    ("com.android.email", "Email client"),
    ("com.android.calendar", "Calendar"),
    ("com.android.deskclock", "Clock app"),
    ("com.android.gallery3d", "Gallery"),
    ("com.android.music", "Music player"),
    ("com.android.soundrecorder", "Sound recorder"),
    # last on purpose
    ("com.android.vending", "Play Store: disable only AFTER updating WebView"),
]


def parse_packages(text):
    pkgs = []
    for line in text.splitlines():
        line = line.strip()
        if not line.startswith("package:"):
            continue
        rest = line[len("package:"):]
        name = rest.rsplit("=", 1)[1] if "=" in rest else rest
        if name:
            pkgs.append(name)
    return pkgs


def is_protected(pkg):
    return any(fnmatch.fnmatchcase(pkg, pat) for pat in PROTECTED)


def valid_package(name):
    return bool(PACKAGE_RE.match(name))


def select_candidates(installed):
    have = set(installed)
    out, seen = [], set()
    for pattern, reason in CANDIDATE_RULES:
        for pkg in sorted(p for p in have if fnmatch.fnmatchcase(p, pattern)):
            if pkg in seen or is_protected(pkg) or not valid_package(pkg):
                continue
            if pkg.startswith("com.mediatek.") and any(w in pkg for w in MTK_RISKY):
                continue
            seen.add(pkg)
            out.append((pkg, reason))
    return out


def format_candidates(cands):
    head = ("# Debloat candidates. Copy to deploy/tablet/debloat-approved.txt and delete\n"
            "# every line you want to KEEP. Protected packages are skipped anyway.\n")
    return head + "".join(f"{p}  # {r}\n" for p, r in cands)


def clean_name(token):
    token = token.strip().strip("\r")
    if token.startswith("package:"):
        token = token[len("package:"):]
    return token.strip()


def read_list(path):
    pkgs = []
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        line = clean_name(line.split("#", 1)[0])
        if line:
            pkgs.append(line)
    return pkgs


# --- command builders (args after "adb [-s serial]") ---
def cmd_disable(p): return ["shell", "pm", "disable-user", "--user", "0", p]
def cmd_uninstall(p): return ["shell", "pm", "uninstall", "-k", "--user", "0", p]
def cmd_enable(p): return ["shell", "pm", "enable", "--user", "0", p]
def cmd_install_existing(p): return ["shell", "cmd", "package", "install-existing", p]
def cmd_get(ns, key): return ["shell", "settings", "get", ns, key]
def cmd_put(ns, key, val): return ["shell", "settings", "put", ns, key, str(val)]
def cmd_delete(ns, key): return ["shell", "settings", "delete", ns, key]
def cmd_whitelist(p): return ["shell", "dumpsys", "deviceidle", "whitelist", "+" + p]
def cmd_unwhitelist(p): return ["shell", "dumpsys", "deviceidle", "whitelist", "-" + p]
def cmd_whitelist_list(): return ["shell", "dumpsys", "deviceidle", "whitelist"]


SETTINGS = [
    ("global", "wifi_sleep_policy", "2"),
    ("global", "adaptive_battery_management_enabled", "0"),
    ("global", "window_animation_scale", "0"),
    ("global", "transition_animation_scale", "0"),
    ("global", "animator_duration_scale", "0"),
    ("global", "wifi_scan_always_enabled", "0"),
    ("secure", "screensaver_enabled", "0"),
]
BACKUP_NAME = "settings-backup.json"
WL_KEY = "_fully_whitelisted"


def now_stamp():
    return datetime.now().strftime("%Y%m%d-%H%M%S")


def _announce(args, apply, say):
    say(("" if apply else "[dry-run] ") + "adb " + " ".join(args))


def result_ok(res):
    """res = (returncode, stdout, stderr). Failure: non-zero rc or an error marker in the output."""
    rc, out, err = res
    if rc != 0:
        return False
    text = (out + "\n" + err).lower()
    return not any(m in text for m in ERROR_MARKERS)


def _text(res):
    return (res[1] + res[2]).strip()


def device_status(runner):
    """Returns (ok, message)."""
    try:
        res = runner(["devices"])
    except FileNotFoundError:
        return False, "adb not found. Unzip platform-tools into deploy/tablet/platform-tools/ or use --adb."
    devs = parse_devices(res[1])
    serial = getattr(runner, "serial", None)
    if serial:
        devs = [d for d in devs if d[0] == serial]
        if not devs:
            return False, f"Device {serial} not found in 'adb devices'."
    if len(devs) != 1:
        return False, f"Expected exactly one device, found {len(devs)}: {devs}"
    if devs[0][1] != "device":
        return False, (f"Device {devs[0][0]} is '{devs[0][1]}': accept the USB debugging prompt "
                       "on the tablet.")
    model = _text(runner(["shell", "getprop", "ro.product.model"]))
    ver = _text(runner(["shell", "getprop", "ro.build.version.release"]))
    return True, f"OK: {devs[0][0]} model={model} android={ver}"


def _preflight(runner, say):
    ok, msg = device_status(runner)
    if not ok:
        say("ABORT: " + msg)
    return ok


# --- operations (runner is injected; dry run never calls it) ---
def _append(log_path, row):
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with log_path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(row) + "\n")


def debloat(pkgs, uninstall, apply, runner, log_path, say=print):
    """Returns the list of packages that failed (empty when all fine)."""
    log_path = Path(log_path)
    action = "uninstall" if uninstall else "disable"
    failed = []
    if apply and not _preflight(runner, say):
        return ["<preflight>"]
    listed = [clean_name(p) for p in pkgs]
    if "com.android.vending" in listed and listed[-1] != "com.android.vending":
        say("WARNING: com.android.vending (Play Store) is not the last entry; make sure WebView "
            "is already updated.")
    for pkg in listed:
        if not valid_package(pkg):
            say(f"SKIP invalid package name: {pkg!r}")
            continue
        if is_protected(pkg):
            say(f"SKIP protected package: {pkg}")
            continue
        args = cmd_uninstall(pkg) if uninstall else cmd_disable(pkg)
        _announce(args, apply, say)
        if not apply:
            continue
        stamp = datetime.now().isoformat(timespec="seconds")
        _append(log_path, {"timestamp": stamp, "action": action, "package": pkg,
                           "status": "attempted"})
        try:
            res = runner(args)
        except Exception as exc:  # timeout, adb vanished...
            say(f"  -> FAILED ({type(exc).__name__}: {exc})")
            _append(log_path, {"timestamp": stamp, "action": action, "package": pkg,
                               "status": "failed", "error": str(exc)})
            failed.append(pkg)
            continue
        ok = result_ok(res)
        say(("  -> " if ok else "  -> FAILED: ") + _text(res))
        _append(log_path, {"timestamp": stamp, "action": action, "package": pkg,
                           "status": "ok" if ok else "failed"})
        if not ok:
            failed.append(pkg)
    if failed:
        say("FAILED packages: " + ", ".join(failed))
    return failed


class BackupCorrupt(Exception):
    pass


def read_backup(path):
    """Read the settings backup; a corrupt file is reported, never overwritten."""
    path = Path(path)
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except ValueError as exc:
        raise BackupCorrupt(f"The settings backup {path} is corrupt ({exc}). It was NOT modified: "
                            "inspect or move it by hand, then retry.") from exc


def merge_backup(path, new):
    """Keep the ORIGINAL: only keys not already in the file are added. Written atomically."""
    path = Path(path)
    cur = read_backup(path) if path.exists() else {}
    for k, v in new.items():
        cur.setdefault(k, v)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(cur, indent=2), encoding="utf-8")
    os.replace(tmp, path)
    return cur


def apply_settings(apply, runner, out_dir, say=print):
    out_dir = Path(out_dir)
    if not apply:
        for ns, k, _ in SETTINGS:
            _announce(cmd_get(ns, k), False, say)
        _announce(cmd_whitelist_list(), False, say)
        for ns, k, v in SETTINGS:
            _announce(cmd_put(ns, k, v), False, say)
        _announce(cmd_whitelist(FULLY), False, say)
        return True
    if not _preflight(runner, say):
        return False
    backup = {}
    for ns, k, _ in SETTINGS:
        args = cmd_get(ns, k)
        _announce(args, True, say)
        res = runner(args)
        if res[0] != 0 or _text(res).lower().startswith("error"):
            say(f"ABORT: could not read {ns}/{k}: {_text(res)}. Nothing was changed.")
            return False
        backup[f"{ns}/{k}"] = res[1].strip()
    args = cmd_whitelist_list()
    _announce(args, True, say)
    res = runner(args)
    if res[0] != 0:
        say(f"ABORT: could not read the Doze whitelist: {_text(res)}. Nothing was changed.")
        return False
    backup[WL_KEY] = FULLY in res[1]
    try:
        merge_backup(out_dir / BACKUP_NAME, backup)
    except BackupCorrupt as exc:
        say(f"ABORT: {exc} Nothing was changed.")
        return False
    path = out_dir / BACKUP_NAME
    say(f"Backup (original values kept): {path}")
    bad = []
    for ns, k, v in SETTINGS:
        args = cmd_put(ns, k, v)
        _announce(args, True, say)
        if not result_ok(runner(args)):
            bad.append(f"{ns}/{k}")
    args = cmd_whitelist(FULLY)
    _announce(args, True, say)
    res = runner(args)
    say("  -> " + _text(res))
    if not result_ok(res):
        bad.append("deviceidle whitelist")
    if bad:
        say("FAILED: " + ", ".join(bad))
    return not bad


def restore_plan(log_lines):
    pkgs = []  # first-seen order of packages
    kinds = {}
    for line in log_lines:
        line = line.strip()
        if not line:
            continue
        try:
            row = json.loads(line)
            pkg, action = row["package"], row["action"]
        except (ValueError, KeyError, TypeError):
            continue
        if pkg not in kinds:
            pkgs.append(pkg)
            kinds[pkg] = set()
        kinds[pkg].add(action)
    plan = []
    for pkg in pkgs:
        if "uninstall" in kinds[pkg]:
            plan.append(cmd_install_existing(pkg))
        if "disable" in kinds[pkg]:
            plan.append(cmd_enable(pkg))
    return plan


def settings_restore_commands(backup):
    cmds = []
    for key, val in backup.items():
        if "/" not in key:
            continue
        ns, name = key.split("/", 1)
        if val in ("null", ""):
            cmds.append(cmd_delete(ns, name))
        else:
            cmds.append(cmd_put(ns, name, val))
    if backup.get(WL_KEY) is False:
        cmds.append(cmd_unwhitelist(FULLY))
    return cmds


def restore(apply, runner, out_dir, say=print):
    out_dir = Path(out_dir)
    cmds = []
    log = out_dir / "actions.log"
    if log.exists():
        cmds += restore_plan(log.read_text(encoding="utf-8").splitlines())
    else:
        say("No actions.log: nothing to re-enable.")
    bk = out_dir / BACKUP_NAME
    backup_bad = False
    if bk.exists():
        try:
            cmds += settings_restore_commands(read_backup(bk))
        except BackupCorrupt as exc:
            say(f"WARNING: {exc} Settings restore skipped; packages are still re-enabled.")
            backup_bad = True
    else:
        say("No settings backup found.")
    if apply and cmds and not _preflight(runner, say):
        return False
    failed = []
    for args in cmds:
        _announce(args, apply, say)
        if apply:
            try:
                res = runner(args)
            except Exception as exc:
                say(f"  -> FAILED ({type(exc).__name__}: {exc})")
                failed.append(" ".join(args))
                continue
            say(("  -> " if result_ok(res) else "  -> FAILED: ") + _text(res))
            if not result_ok(res):
                failed.append(" ".join(args))
    if failed:
        say("FAILED commands:\n  " + "\n  ".join(failed))
    return not failed and not backup_bad


# --- adb plumbing ---
def pick_adb(explicit, bundled=BUNDLED_ADB):
    if explicit:
        return explicit
    return str(bundled) if Path(bundled).exists() else "adb"


def parse_devices(text):
    devs = []
    for line in text.splitlines()[1:]:
        parts = line.split()
        if len(parts) >= 2:
            devs.append((parts[0], parts[1]))
    return devs


def make_run_adb(adb, serial=None):
    def run_adb(args):
        cmd = [adb] + (["-s", serial] if serial else []) + list(args)
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=300,
                           encoding="utf-8", errors="replace")
        return r.returncode, r.stdout or "", r.stderr or ""
    run_adb.serial = serial
    return run_adb


def cmd_check(runner, say=print):
    ok, msg = device_status(runner)
    say(msg)
    return 0 if ok else 1


def _version(text):
    m = re.search(r"versionName=(\S+)", text)
    return m.group(1) if m else "unknown"


def cmd_inventory(runner, out_dir, say=print):
    if not _preflight(runner, say):
        return 1
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    sh = lambda *a: runner(["shell", *a])[1]  # noqa: E731
    lines = [
        "model: " + sh("getprop", "ro.product.model").strip(),
        "android: " + sh("getprop", "ro.build.version.release").strip(),
        "webview: " + _version(sh("dumpsys", "package", "com.google.android.webview")),
        "fully: " + _version(sh("dumpsys", "package", FULLY)),
    ]
    sections = {
        "all": sh("pm", "list", "packages", "-f"),
        "disabled": sh("pm", "list", "packages", "-d"),
        "third-party": sh("pm", "list", "packages", "-3", "-f"),
    }
    for name, text in sections.items():
        lines += ["", f"=== pm list packages ({name}) ===", text.strip()]
    inv = out_dir / f"inventory-{now_stamp()}.txt"
    inv.write_text("\n".join(lines) + "\n", encoding="utf-8")
    disabled = set(parse_packages(sections["disabled"]))
    cands = [c for c in select_candidates(parse_packages(sections["all"])) if c[0] not in disabled]
    cf = out_dir / "debloat-candidates.txt"
    cf.write_text(format_candidates(cands), encoding="utf-8")
    say("\n".join(lines[:4]))
    say(f"Inventory: {inv}")
    say(f"Candidates ({len(cands)}): {cf}")
    return 0


def build_parser():
    p = argparse.ArgumentParser(prog="tablet-setup", description="Tablet hardening over adb (dry run unless --apply).")
    p.add_argument("--adb", help="path to adb (default: deploy/tablet/platform-tools/adb.exe, else adb on PATH)")
    p.add_argument("--serial", help="device serial (when several are attached)")
    sub = p.add_subparsers(dest="command")
    sub.add_parser("check", help="adb present, exactly one device, model and Android version")
    sub.add_parser("inventory", help="dump packages and write debloat candidates to deploy/tablet/out/")
    d = sub.add_parser("debloat", help="disable (or uninstall for user 0) the packages in a list")
    d.add_argument("--list", required=True, help="approved list file")
    d.add_argument("--uninstall", action="store_true", help="pm uninstall -k --user 0 instead of disable-user")
    d.add_argument("--apply", action="store_true")
    s = sub.add_parser("settings", help="back up then set Wi-Fi / speed / idle settings")
    s.add_argument("--apply", action="store_true")
    r = sub.add_parser("restore", help="undo debloat and settings from deploy/tablet/out/")
    r.add_argument("--apply", action="store_true")
    return p


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)
    if not args.command:
        parser.print_help()
        return 0
    runner = make_run_adb(pick_adb(args.adb), args.serial)
    if args.command == "check":
        return cmd_check(runner)
    if args.command == "inventory":
        return cmd_inventory(runner, OUT_DIR)
    if args.command == "debloat":
        ok = not debloat(read_list(args.list), args.uninstall, args.apply, runner,
                         OUT_DIR / "actions.log")
    elif args.command == "settings":
        ok = apply_settings(args.apply, runner, OUT_DIR)
    else:
        ok = restore(args.apply, runner, OUT_DIR)
    if not args.apply:
        print("\nDry run only. Add --apply to execute.")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
