import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
import tablet  # noqa: E402

PM_OUT = """package:/system/app/Foo/Foo.apk=com.android.email
package:/data/app/~~x==/de.ozerov.fully-1/base.apk=de.ozerov.fully
package:com.google.android.youtube
garbage line

package:/product/app/WebViewGoogle/WebViewGoogle.apk=com.google.android.webview
"""


def test_parse_packages():
    assert tablet.parse_packages(PM_OUT) == [
        "com.android.email",
        "de.ozerov.fully",
        "com.google.android.youtube",
        "com.google.android.webview",
    ]


@pytest.mark.parametrize("pkg", [
    "de.ozerov.fully", "com.google.android.webview", "com.android.webview",
    "com.google.android.gms", "com.google.android.gsf", "com.android.systemui",
    "com.android.settings", "com.android.shell", "com.android.phone", "android",
    "com.android.providers.media", "com.android.inputmethod.latin",
    "com.google.android.inputmethod.latin", "com.android.networkstack.inprocess",
    "com.android.wifi.resources", "com.google.android.networkstack",
    "com.google.android.permissioncontroller", "com.android.launcher3",
    "com.awow.launcher", "com.android.bluetooth",
])
def test_protected(pkg):
    assert tablet.is_protected(pkg)


@pytest.mark.parametrize("pkg", [
    "com.google.android.youtube", "com.android.email", "com.android.vending",
])
def test_not_protected(pkg):
    assert not tablet.is_protected(pkg)


def test_select_candidates():
    inv = ["de.ozerov.fully", "com.google.android.youtube", "com.android.vending",
           "com.android.email", "com.awow.stuff", "com.android.settings",
           "com.google.android.gm", "com.unrelated.app"]
    got = tablet.select_candidates(inv)
    names = [p for p, _ in got]
    assert "com.google.android.youtube" in names
    assert "com.android.email" in names
    assert "com.awow.stuff" in names
    assert "com.google.android.gm" in names
    assert "de.ozerov.fully" not in names
    assert "com.android.settings" not in names
    assert "com.unrelated.app" not in names
    assert names[-1] == "com.android.vending"
    reasons = dict(got)
    assert "WebView" in reasons["com.android.vending"]
    assert all(r for r in reasons.values())


def test_format_candidates():
    text = tablet.format_candidates([("a.b", "why")])
    assert text.strip().splitlines()[-1] == "a.b  # why"


def test_read_list_file(tmp_path):
    f = tmp_path / "l.txt"
    f.write_text("# header\n\ncom.a  # why\ncom.b\n", encoding="utf-8")
    assert tablet.read_list(f) == ["com.a", "com.b"]


def test_command_builders():
    assert tablet.cmd_disable("p") == ["shell", "pm", "disable-user", "--user", "0", "p"]
    assert tablet.cmd_uninstall("p") == ["shell", "pm", "uninstall", "-k", "--user", "0", "p"]
    assert tablet.cmd_enable("p") == ["shell", "pm", "enable", "--user", "0", "p"]
    assert tablet.cmd_install_existing("p") == ["shell", "cmd", "package", "install-existing", "p"]
    assert tablet.cmd_put("global", "wifi_sleep_policy", "2") == [
        "shell", "settings", "put", "global", "wifi_sleep_policy", "2"]
    assert tablet.cmd_get("secure", "k") == ["shell", "settings", "get", "secure", "k"]
    assert tablet.cmd_delete("secure", "k") == ["shell", "settings", "delete", "secure", "k"]
    assert tablet.cmd_whitelist("de.ozerov.fully") == [
        "shell", "dumpsys", "deviceidle", "whitelist", "+de.ozerov.fully"]


def test_settings_table():
    s = {(ns, k): v for ns, k, v in tablet.SETTINGS}
    assert s[("global", "wifi_sleep_policy")] == "2"
    assert s[("global", "adaptive_battery_management_enabled")] == "0"
    for k in ("window_animation_scale", "transition_animation_scale", "animator_duration_scale"):
        assert s[("global", k)] == "0"
    assert s[("global", "wifi_scan_always_enabled")] == "0"
    assert s[("secure", "screensaver_enabled")] == "0"


def tuple_cmd(args):
    return tuple(args)


DEV_OK = "List of devices attached\nSER\tdevice\n"


class FakeRunner:
    """outputs: tuple(args) -> str | (rc, out, err) | Exception instance (raised)."""

    def __init__(self, outputs=None, devices=DEV_OK):
        self.calls = []
        self.outputs = {tuple_cmd(["devices"]): devices}
        self.outputs.update(outputs or {})

    def __call__(self, args):
        self.calls.append(list(args))
        o = self.outputs.get(tuple(args), "")
        if isinstance(o, Exception):
            raise o
        if isinstance(o, tuple):
            return o
        return (0, o, "")

    def device_calls(self):
        return [c for c in self.calls if c[0] != "devices" and c[:2] != ["shell", "getprop"]]


def test_debloat_dry_run_never_runs(tmp_path):
    r = FakeRunner()
    log = tmp_path / "actions.log"
    tablet.debloat(["com.google.android.youtube"], uninstall=False, apply=False,
                   runner=r, log_path=log, say=lambda s: None)
    assert r.calls == []
    assert not log.exists()


def test_debloat_apply_skips_protected_and_logs(tmp_path):
    r = FakeRunner()
    log = tmp_path / "out" / "actions.log"
    failed = tablet.debloat(["com.google.android.youtube", "de.ozerov.fully"], uninstall=False,
                            apply=True, runner=r, log_path=log, say=lambda s: None)
    assert failed == []
    assert r.device_calls() == [tablet.cmd_disable("com.google.android.youtube")]
    rows = [json.loads(x) for x in log.read_text().splitlines()]
    assert [x["status"] for x in rows] == ["attempted", "ok"]
    assert rows[0]["action"] == "disable" and rows[0]["package"] == "com.google.android.youtube"
    assert "timestamp" in rows[0]


def test_debloat_uninstall(tmp_path):
    r = FakeRunner()
    log = tmp_path / "actions.log"
    tablet.debloat(["com.x"], uninstall=True, apply=True, runner=r, log_path=log,
                   say=lambda s: None)
    assert r.device_calls() == [tablet.cmd_uninstall("com.x")]
    assert json.loads(log.read_text().splitlines()[0])["action"] == "uninstall"


def test_debloat_failure_output_is_flagged(tmp_path):
    r = FakeRunner({tuple(tablet.cmd_disable("com.a.b")): (0, "Error: Unknown package: com.a.b", "")})
    log = tmp_path / "actions.log"
    msgs = []
    failed = tablet.debloat(["com.a.b"], False, True, r, log, say=msgs.append)
    assert failed == ["com.a.b"]
    rows = [json.loads(x) for x in log.read_text().splitlines()]
    assert rows[0]["status"] == "attempted" and rows[1]["status"] == "failed"
    assert any("FAILED packages" in m for m in msgs)


def test_debloat_nonzero_rc_is_failure(tmp_path):
    r = FakeRunner({tuple(tablet.cmd_disable("com.a.b")): (1, "", "boom")})
    assert tablet.debloat(["com.a.b"], False, True, r, tmp_path / "l", say=lambda s: None) == ["com.a.b"]


def test_debloat_exception_logged_first_and_continues(tmp_path):
    r = FakeRunner({tuple(tablet.cmd_disable("com.a.b")): TimeoutError("slow")})
    log = tmp_path / "actions.log"
    failed = tablet.debloat(["com.a.b", "com.c.d"], False, True, r, log, say=lambda s: None)
    assert failed == ["com.a.b"]
    rows = [json.loads(x) for x in log.read_text().splitlines()]
    assert rows[0] == {**rows[0], "package": "com.a.b", "status": "attempted"}
    assert any(x["package"] == "com.c.d" and x["status"] == "ok" for x in rows)
    # attempted entries are reversed on restore
    assert tablet.cmd_enable("com.a.b") in tablet.restore_plan(log.read_text().splitlines())


def test_debloat_aborts_without_single_authorized_device(tmp_path):
    for devs in ("List of devices attached\n", "List of devices attached\nS\tunauthorized\n",
                 "List of devices attached\nA\tdevice\nB\tdevice\n"):
        r = FakeRunner(devices=devs)
        tablet.debloat(["com.a.b"], False, True, r, tmp_path / "l", say=lambda s: None)
        assert r.device_calls() == []


@pytest.mark.parametrize("bad", ["com.x;pm disable-user de.ozerov.fully", "a b", "single",
                                 "com.x && ls", "com.x$(id)"])
def test_debloat_rejects_invalid_names(tmp_path, bad):
    r = FakeRunner()
    tablet.debloat([bad], False, True, r, tmp_path / "l", say=lambda s: None)
    assert r.device_calls() == []


def test_read_list_crlf_and_prefix(tmp_path):
    f = tmp_path / "l.txt"
    f.write_bytes(b"package:com.a.b  # why\r\ncom.c.d\r\n")
    assert tablet.read_list(f) == ["com.a.b", "com.c.d"]


def test_valid_package():
    assert tablet.valid_package("com.android.vending")
    assert not tablet.valid_package("a b")
    assert not tablet.valid_package("x;y.z")


def test_debloat_warns_when_vending_not_last(tmp_path):
    msgs = []
    tablet.debloat(["com.android.vending", "com.a.b"], False, False, FakeRunner(),
                   tmp_path / "l", say=msgs.append)
    assert any("not the last" in m for m in msgs)


def test_mediatek_connectivity_excluded_and_new_protected():
    got = [p for p, _ in tablet.select_candidates(
        ["com.mediatek.wifi.x", "com.mediatek.ims", "com.mediatek.fun"])]
    assert got == ["com.mediatek.fun"]
    for p in ("com.android.nfc", "com.android.keychain", "com.android.ext.services",
              "com.google.android.wifi.resources", "com.android.captiveportallogin"):
        assert tablet.is_protected(p)


def test_restore_plan_from_log():
    rows = [
        {"timestamp": "t", "action": "disable", "package": "a"},
        {"timestamp": "t", "action": "uninstall", "package": "b"},
        {"timestamp": "t", "action": "disable", "package": "a"},
    ]
    lines = [json.dumps(x) for x in rows] + ["", "not json"]
    plan = tablet.restore_plan(lines)
    assert plan == [tablet.cmd_enable("a"), tablet.cmd_install_existing("b")]


def test_restore_plan_uninstall_wins_then_enable():
    rows = [{"action": "disable", "package": "a"}, {"action": "uninstall", "package": "a"}]
    plan = tablet.restore_plan([json.dumps(x) for x in rows])
    assert plan == [tablet.cmd_install_existing("a"), tablet.cmd_enable("a")]


def test_settings_restore_commands_null_deletes():
    backup = {"global/wifi_sleep_policy": "null", "secure/screensaver_enabled": "1",
              tablet.WL_KEY: False}
    cmds = tablet.settings_restore_commands(backup)
    assert tablet.cmd_delete("global", "wifi_sleep_policy") in cmds
    assert tablet.cmd_put("secure", "screensaver_enabled", "1") in cmds
    assert tablet.cmd_unwhitelist("de.ozerov.fully") in cmds
    assert tablet.cmd_unwhitelist("de.ozerov.fully") not in \
        tablet.settings_restore_commands({tablet.WL_KEY: True})


def test_apply_settings_dry_run_reads_nothing_writes_nothing(tmp_path):
    r = FakeRunner()
    tablet.apply_settings(apply=False, runner=r, out_dir=tmp_path, say=lambda s: None)
    assert r.calls == []
    assert list(tmp_path.iterdir()) == []


def test_apply_settings_backs_up_then_sets(tmp_path):
    r = FakeRunner({tuple_cmd(tablet.cmd_get("global", "wifi_sleep_policy")): "1\n"})
    assert tablet.apply_settings(apply=True, runner=r, out_dir=tmp_path, say=lambda s: None)
    data = json.loads((tmp_path / "settings-backup.json").read_text())
    assert data["global/wifi_sleep_policy"] == "1"
    assert data[tablet.WL_KEY] is False
    calls = r.device_calls()
    first_put = next(i for i, c in enumerate(calls) if c[2] == "put")
    assert all(c[2] == "get" or c[2:4] == ["deviceidle", "whitelist"] for c in calls[:first_put]
               if c[1] in ("settings", "dumpsys"))
    assert tablet.cmd_whitelist("de.ozerov.fully") in r.calls


def test_whitelist_state_recorded(tmp_path):
    r = FakeRunner({tuple_cmd(tablet.cmd_whitelist_list()): "user,de.ozerov.fully,10123\n"})
    tablet.apply_settings(True, r, tmp_path, say=lambda s: None)
    assert json.loads((tmp_path / "settings-backup.json").read_text())[tablet.WL_KEY] is True


def test_apply_twice_keeps_original(tmp_path):
    key = tuple_cmd(tablet.cmd_get("global", "wifi_sleep_policy"))
    r1 = FakeRunner({key: "1\n"})
    tablet.apply_settings(True, r1, tmp_path, say=lambda s: None)
    r2 = FakeRunner({key: "2\n"})  # now shows the tool's own value
    tablet.apply_settings(True, r2, tmp_path, say=lambda s: None)
    r3 = FakeRunner()
    tablet.restore(True, r3, tmp_path, say=lambda s: None)
    assert tablet.cmd_put("global", "wifi_sleep_policy", "1") in r3.calls
    assert tablet.cmd_put("global", "wifi_sleep_policy", "2") not in r3.calls


def test_settings_get_failure_aborts_before_any_put(tmp_path):
    r = FakeRunner({tuple_cmd(tablet.cmd_get("secure", "screensaver_enabled")):
                    (1, "", "error: device unauthorized")})
    assert not tablet.apply_settings(True, r, tmp_path, say=lambda s: None)
    assert not any(c[2:3] == ["put"] for c in r.calls)
    assert not (tmp_path / "settings-backup.json").exists()


def test_settings_get_error_text_aborts(tmp_path):
    r = FakeRunner({tuple_cmd(tablet.cmd_get("global", "wifi_sleep_policy")):
                    (0, "error: closed", "")})
    assert not tablet.apply_settings(True, r, tmp_path, say=lambda s: None)
    assert not any(c[2:3] == ["put"] for c in r.calls)


def test_settings_aborts_when_unauthorized(tmp_path):
    r = FakeRunner(devices="List of devices attached\nS\tunauthorized\n")
    assert not tablet.apply_settings(True, r, tmp_path, say=lambda s: None)
    assert r.device_calls() == []


def test_restore_applies_log_and_backup(tmp_path):
    (tmp_path / "actions.log").write_text(
        json.dumps({"action": "disable", "package": "a"}) + "\n")
    (tmp_path / "settings-backup.json").write_text(json.dumps({"global/x": "null"}))
    r = FakeRunner()
    tablet.restore(apply=True, runner=r, out_dir=tmp_path, say=lambda s: None)
    assert tablet.cmd_enable("a") in r.calls
    assert tablet.cmd_delete("global", "x") in r.calls
    r2 = FakeRunner()
    tablet.restore(apply=False, runner=r2, out_dir=tmp_path, say=lambda s: None)
    assert r2.calls == []


def test_pick_adb(tmp_path):
    assert tablet.pick_adb("X", bundled=tmp_path / "none") == "X"
    b = tmp_path / "adb.exe"
    b.write_text("")
    assert tablet.pick_adb(None, bundled=b) == str(b)
    assert tablet.pick_adb(None, bundled=tmp_path / "none") == "adb"


def test_parse_devices():
    out = "List of devices attached\nABC123\tdevice\nXYZ\tunauthorized\n\n"
    assert tablet.parse_devices(out) == [("ABC123", "device"), ("XYZ", "unauthorized")]


def test_merge_backup_is_atomic_and_keeps_original(tmp_path):
    p = tmp_path / "b.json"
    tablet.merge_backup(p, {"a": "1"})
    tablet.merge_backup(p, {"a": "2", "b": "3"})
    assert json.loads(p.read_text()) == {"a": "1", "b": "3"}
    assert [f.name for f in tmp_path.iterdir()] == ["b.json"]  # no tmp leftovers


def test_merge_backup_corrupt_raises_and_does_not_overwrite(tmp_path):
    p = tmp_path / "b.json"
    p.write_text("{not json")
    with pytest.raises(tablet.BackupCorrupt, match="b.json"):
        tablet.merge_backup(p, {"a": "1"})
    assert p.read_text() == "{not json"


def test_settings_with_corrupt_backup_aborts_before_any_put(tmp_path):
    (tmp_path / "settings-backup.json").write_text("{oops")
    msgs = []
    r = FakeRunner()
    assert tablet.apply_settings(True, r, tmp_path, say=msgs.append) is False
    assert all(c[:2] != ["shell", "settings"] or c[2] != "put" for c in r.calls)
    assert any("corrupt" in m.lower() and "settings-backup.json" in m for m in msgs)
    assert (tmp_path / "settings-backup.json").read_text() == "{oops"


def test_restore_with_corrupt_backup_still_reenables_packages(tmp_path):
    (tmp_path / "actions.log").write_text(json.dumps({"action": "disable", "package": "a"}) + "\n")
    (tmp_path / "settings-backup.json").write_text("{oops")
    msgs = []
    r = FakeRunner()
    ok = tablet.restore(apply=True, runner=r, out_dir=tmp_path, say=msgs.append)
    assert tablet.cmd_enable("a") in r.calls
    assert ok is False
    assert any("corrupt" in m.lower() and "skipped" in m.lower() for m in msgs)
    assert (tmp_path / "settings-backup.json").read_text() == "{oops"


def test_device_status_filters_by_serial():
    devs = "List of devices attached\nA\tdevice\nB\tdevice\n"
    r = FakeRunner(devices=devs)
    assert tablet.device_status(r)[0] is False  # no serial: ambiguous
    r.serial = "B"
    ok, msg = tablet.device_status(r)
    assert ok and "B" in msg
    r.serial = "C"
    assert tablet.device_status(r)[0] is False
    r2 = FakeRunner(devices="List of devices attached\nA\tdevice\nB\toffline\n")
    r2.serial = "B"
    ok, msg = tablet.device_status(r2)
    assert not ok and "offline" in msg


def test_make_run_adb_exposes_serial():
    assert tablet.make_run_adb("adb", "S1").serial == "S1"
