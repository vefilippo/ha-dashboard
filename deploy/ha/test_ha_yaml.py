"""Static validation of the Home Assistant YAML files (no HA connection)."""
import json
import re
from pathlib import Path

import pytest
import yaml

HERE = Path(__file__).parent
FILES = ["scripts.yaml", "automations-presence.yaml", "watchdog.yaml"]
STALE = "cover.rolling_shutter_switch_1_window_covering"

LIGHT_DEVICES = ["24a4c20ec9ad0762961348e56c58fc6a", "d589f52ee07b47fbd5084415c9ee00a2",
                 "1c410c9159d1cee0782b8a55bef7a450", "f74b9efadc50a2c9dbbf058eee483719",
                 "501aba5ededc1648768725c6335ebc9e", "457fafb85df0e53219b70c67249fc63b",
                 "f483cd899069c2280b9c2cbe9261ffa1", "b5f8cfac8c6edadf0a20a58528dda03c",
                 "33112950676c3ed6f663bcaf08b38a80", "480e20d9722223a09efa2f0f6f612257"]

# Built from .superpowers/sdd/.../ha-context.md plus the new script/group ids.
ALLOWED = {
    "person.marco", "zone.home", "group.residenti", "script.esci", "script.rientra",
    "light.luci_sala", "light.sala_tavolo_1_tavolo1", "light.tavolo_2_tavolo_2", "light.tavolo_3_tavolo_3",
    "light.scrivania", "light.tv_2", "light.switch_12_lightbulb", "light.switch_2_lightbulb",
    "switch.shellytv_switch_0",
    "cover.tapparelle", "cover.studio_tapparelle_studio",
    "cover.rolling_shutter_switch_2_window_covering",
    "cover.rolling_shutter_switch_3_window_covering",
    "cover.rolling_shutter_switch_4_window_covering",
    "binary_sensor.sensore_movimento_ingresso", "sensor.phone_ssid",
    "button.creapad_1003_eea_restart_browser", "button.creapad_1003_eea_load_start_url",
    "button.creapad_1003_eea_restart_device",
    "sensor.creapad_1003_eea_current_page", "sensor.creapad_1003_eea_battery",
    "device_tracker.awow_creapad_1003_eea",
}
ENTITY_RE = re.compile(
    r"\b(?:group|script|zone|person|light|switch|cover|sensor|binary_sensor|button|device_tracker)\.[a-z0-9_]+")


def load(name):
    return yaml.safe_load((HERE / name).read_text(encoding="utf-8"))


def walk(node):
    if isinstance(node, dict):
        yield node
        for v in node.values():
            yield from walk(v)
    elif isinstance(node, list):
        for v in node:
            yield from walk(v)


def entity_refs(doc):
    refs = set()
    for d in walk(doc):
        for key in ("entity_id", "entity"):
            v = d.get(key)
            if isinstance(v, str):
                refs.add(v)
            elif isinstance(v, list):
                refs.update(x for x in v if isinstance(x, str))
        for v in d.values():
            if isinstance(v, str) and "{{" in v:
                refs.update(ENTITY_RE.findall(v))
    return refs


def automation(name_part):
    return next(a for a in load("automations-presence.yaml") if name_part in a["id"] or name_part == a["alias"])


@pytest.mark.parametrize("name", FILES)
def test_parses(name):
    assert load(name)


@pytest.mark.parametrize("name", FILES)
def test_entities_in_allowlist(name):
    unknown = entity_refs(load(name)) - ALLOWED
    assert not unknown, unknown


@pytest.mark.parametrize("name", FILES)
def test_stale_cover_absent(name):
    assert STALE not in (HERE / name).read_text(encoding="utf-8")


def test_esci_first_step_is_residenti_guard():
    esci = load("scripts.yaml")["esci"]
    assert esci["alias"] == "Esci di casa" and esci["mode"] == "single"
    assert "max_home" in esci["fields"]
    first = json.dumps(esci["sequence"][0])
    assert "group.residenti" in first and "max_home" in first and "stop" in first
    assert "home" in first


def test_esci_body_matches_leaving_behaviour():
    esci = load("scripts.yaml")["esci"]
    text = json.dumps(esci["sequence"][1:])
    for dev in LIGHT_DEVICES:
        assert dev in text
    assert "cover.studio_tapparelle_studio" in text
    assert "Casa chiusa!" in text
    shelly = [d for d in walk(esci) if d.get("action") == "switch.turn_off"]
    assert shelly and all(d.get("enabled") is False for d in shelly)


def test_esci_turns_lights_off_outside_the_repeat():
    seq = load("scripts.yaml")["esci"]["sequence"]
    top = [s for s in seq if s.get("action") == "light.turn_off"]
    assert top, "light.turn_off must be a top-level step (shutters may already be closed)"
    step = top[0]
    assert step.get("continue_on_error") is True
    assert set(LIGHT_DEVICES) == set(step["target"]["device_id"])
    repeat_idx = next(i for i, s in enumerate(seq) if "repeat" in s)
    assert seq.index(step) < repeat_idx


def test_esci_repeat_has_cap():
    esci = load("scripts.yaml")["esci"]
    repeats = [d["repeat"] for d in walk(esci) if "repeat" in d]
    assert repeats
    assert "repeat.index" in json.dumps(repeats[0]["while"])
    assert "3" in json.dumps(repeats[0]["while"])


def test_rientra():
    r = load("scripts.yaml")["rientra"]
    assert r["alias"] == "Rientro a casa" and r["mode"] == "single"
    text = json.dumps(r["sequence"])
    assert "wait_for_trigger" not in text and "sensore_movimento" not in text
    assert "cover.open_cover" in text and "f483cd899069c2280b9c2cbe9261ffa1" in text


def test_leaving_automation_calls_esci_with_max_home_0():
    a = automation("1742229314356")
    assert a["alias"] == "I'm Leaving Home"
    calls = [d for d in walk(a) if d.get("action") == "script.turn_on"]
    assert len(calls) == 1
    assert calls[0]["target"]["entity_id"] == "script.esci"
    assert calls[0]["data"]["variables"] == {"max_home": 0}
    assert "last_triggered" not in json.dumps(a) and "zone.home" in json.dumps(a)


def test_coming_automation():
    a = automation("1742229029740")
    assert a["alias"] == "I'm Coming Home"
    text = json.dumps(a)
    assert "binary_sensor.sensore_movimento_ingresso" in text and "script.rientra" in text
    assert "last_triggered" in text
    triggers = a.get("triggers") or a.get("trigger")
    assert any(t.get("enabled") is False for t in triggers)
    wait = next(d for d in walk(a) if "wait_for_trigger" in d)
    assert wait["continue_on_timeout"] is False


def test_watchdog():
    w = load("watchdog.yaml")
    assert w["alias"] == "Pannello ingresso — watchdog" and w["mode"] == "queued" and w["max"] == 3
    text = json.dumps(w, ensure_ascii=False)
    assert "http://192.168.1.10:8125" in text
    assert "button.press" in text and "restart_browser" in text and "load_start_url" in text
    assert "notify.mobile_app_phone" in text and "Pannello ingresso non raggiungibile" in text


def test_watchdog_escalation_order():
    text = json.dumps(load("watchdog.yaml"), ensure_ascii=False)
    order = ["load_start_url", "restart_browser", "restart_device", "Pannello ingresso: riavvio non riuscito"]
    pos = [text.index(x) for x in order]
    assert pos == sorted(pos)
    assert "'minutes': 5" in str([d for d in walk(load("watchdog.yaml")) if "delay" in d])


TAVOLO = ["light.sala_tavolo_1_tavolo1", "light.tavolo_2_tavolo_2", "light.tavolo_3_tavolo_3"]


def test_sala_soft_powers_the_switch_waits_for_the_bulbs_then_sets_soft():
    s = load("scripts.yaml")["sala_soft"]
    assert s["mode"] == "restart"
    seq = s["sequence"]
    assert len(seq) == 2
    # Only when the switch is off: power it, then wait (max 5 s) for the bulbs to boot.
    branch = seq[0]
    assert branch["if"] == [{"condition": "state", "entity_id": "light.switch_12_lightbulb", "state": "off"}]
    power, wait = branch["then"]
    assert power["action"] == "light.turn_on"
    assert power["target"]["entity_id"] == "light.switch_12_lightbulb"
    assert wait["continue_on_timeout"] is True
    assert wait["timeout"] == "00:00:05"
    for bulb in TAVOLO:
        assert bulb in wait["wait_template"]
    last = seq[1]
    assert last["action"] == "light.turn_on"
    assert last["target"]["entity_id"] == "light.luci_sala"
    assert last["data"] == {"color_temp_kelvin": 3000, "brightness_pct": 75}
