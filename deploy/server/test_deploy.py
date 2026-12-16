import json
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
import deploy  # noqa: E402

CFG = {
    "ssh": {"host": "nas", "user": "u", "password": "p"},
    "sudo": True,
    "sudo_password": "pw",
    "remote_dir": "/volume1/docker/ingresso",
    "sftp_dir": "/docker/ingresso",
    "docker": "/usr/local/bin/docker",
    "image": "ingresso:dev",
    "container": "ingresso",
    "restart": "unless-stopped",
    "volumes": ["/volume1/docker/ingresso_state:/data"],
    "env": {"HA_TOKEN": "sekret", "HA_URL": "http://ha:8123", "OTHER": "x"},
}


ENV_FILE = "/volume1/docker/ingresso/.env"


def test_run_command_host_network_no_publish():
    cmd = deploy.build_run_command(CFG, ENV_FILE)
    assert cmd[:2] == ["/usr/local/bin/docker", "run"]
    assert "--network" in cmd and cmd[cmd.index("--network") + 1] == "host"
    assert "-p" not in cmd and "--publish" not in cmd
    assert cmd[-1] == "ingresso:dev"
    assert cmd[cmd.index("--name") + 1] == "ingresso"
    assert cmd[cmd.index("--restart") + 1] == "unless-stopped"
    assert cmd[cmd.index("-v") + 1] == "/volume1/docker/ingresso_state:/data"


def test_run_command_uses_env_file_not_argv_secrets():
    cmd = deploy.build_run_command(CFG, ENV_FILE)
    assert cmd[cmd.index("--env-file") + 1] == ENV_FILE
    assert "-e" not in cmd
    assert not any("sekret" in a for a in cmd)


def test_run_command_user_only_when_given():
    assert "--user" not in deploy.build_run_command(CFG, ENV_FILE)
    cmd = deploy.build_run_command(CFG, ENV_FILE, "1026:100")
    assert cmd[cmd.index("--user") + 1] == "1026:100"


def test_env_file_only_ha_vars():
    assert deploy.build_env_file_content(CFG) == "HA_TOKEN=sekret\nHA_URL=http://ha:8123\n"
    assert deploy.build_env_file_content({**CFG, "env": {"HA_TOKEN": "t"}}) == "HA_TOKEN=t\n"


def test_mask_env_file():
    m = deploy.mask_env_file(deploy.build_env_file_content(CFG))
    assert m == "HA_TOKEN=***\nHA_URL=http://ha:8123"


def test_plan_masks_and_has_env_step():
    steps = deploy.plan(CFG, False, None)
    text = "\n".join(deploy.fmt_step(a) for _, a in steps)
    assert "sekret" not in text
    assert "HA_TOKEN=***" in text and "--env-file /volume1/docker/ingresso/.env" in text
    assert "--network host" in text and "--user" not in text
    nosudo = "\n".join(deploy.fmt_step(a) for _, a in deploy.plan({**CFG, "sudo": False}, False, None))
    assert "--user '<ssh-uid>:<ssh-gid>'" in nosudo or "--user <ssh-uid>:<ssh-gid>" in nosudo


def test_fingerprint_sha256():
    # sha256(b"") base64 without padding
    assert deploy.fingerprint_sha256(b"") == "SHA256:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU"


def test_scrub_output():
    text = "ok\n[sudo] password for u: \npw\nline with pw inside\nfine"
    assert deploy.scrub_output(text, ["pw", None, ""]) == "ok\nfine"


def test_is_excluded():
    for n in ("node_modules", "tests", ".env", ".env.local", "__pycache__", "x.pyc", "data", "a.tar"):
        assert deploy.is_excluded(n)
    for n in ("src", "public", "Dockerfile", "package.json", ".dockerignore"):
        assert not deploy.is_excluded(n)


@pytest.mark.parametrize("k", ["MY_PASSWORD", "api_key", "X_SECRET", "HA_TOKEN"])
def test_mask_keys(k):
    assert deploy.mask_command(["-e", f"{k}=v"]) == ["-e", f"{k}=***"]


def test_local_build_dev_only():
    cmd = deploy.build_local_build_command(CFG, None)
    assert cmd[:2] == ["docker", "build"]
    assert "--provenance=false" in cmd
    assert cmd.count("-t") == 1 and cmd[cmd.index("-t") + 1] == "ingresso:dev"
    assert "APP_VERSION=dev" in cmd
    assert "org.opencontainers.image.version=dev" not in " ".join(cmd)
    assert cmd[-1] == "."


def test_every_build_carries_the_app_label():
    for cmd in (deploy.build_local_build_command(CFG, None), deploy.build_remote_build_command(CFG, "0.1.0")):
        assert cmd[cmd.index("--label") + 1] == "org.opencontainers.image.title=ingresso"


def test_local_build_with_version():
    cmd = deploy.build_local_build_command(CFG, "0.1.0")
    tags = [cmd[i + 1] for i, a in enumerate(cmd) if a == "-t"]
    assert tags == ["ingresso:dev", "ingresso:0.1.0"]
    assert "APP_VERSION=0.1.0" in cmd
    assert "org.opencontainers.image.version=0.1.0" in cmd


def test_remote_build_command_has_no_provenance_flag():
    cmd = deploy.build_remote_build_command(CFG, "0.1.0")
    assert cmd[0] == "/usr/local/bin/docker"
    assert "--provenance=false" not in cmd
    assert cmd.count("-t") == 2


def test_platform_option():
    cmd = deploy.build_local_build_command({**CFG, "platform": "linux/amd64"}, None)
    assert cmd[cmd.index("--platform") + 1] == "linux/amd64"


def test_load_command():
    assert deploy.build_load_command(CFG, "/volume1/docker/ingresso/_image.tar") == [
        "/usr/local/bin/docker", "load", "-i", "/volume1/docker/ingresso/_image.tar"]


def test_detect_version_none(tmp_path):
    assert deploy.detect_version(CFG, root=tmp_path) is None


def test_detect_version_file(tmp_path):
    (tmp_path / "VERSION").write_text("0.1.0\n")
    assert deploy.detect_version(CFG, root=tmp_path) == "0.1.0"


def test_detect_version_zero_is_none(tmp_path):
    (tmp_path / "VERSION").write_text("0.0.0\n")
    assert deploy.detect_version(CFG, root=tmp_path) is None


def test_detect_version_sanitizes(tmp_path):
    (tmp_path / "VERSION").write_text("1.2.3+build.5\n")
    assert deploy.detect_version(CFG, root=tmp_path) == "1.2.3"
    (tmp_path / "VERSION").write_text("v1.2 beta/x\n")
    assert deploy.detect_version(CFG, root=tmp_path) == "1.2-beta-x"


def test_detect_version_git_tag(tmp_path):
    def git(*a):
        subprocess.run(["git", *a], cwd=tmp_path, check=True, capture_output=True)
    git("init")
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-m", "x")
    git("tag", "v0.2.0")
    assert deploy.detect_version(CFG, root=tmp_path) == "0.2.0"


def test_state_paths():
    assert deploy.state_paths(CFG) == ["/volume1/docker/ingresso_state"]
    assert deploy.state_paths({**CFG, "volumes": ["named:/data", "/a/b:/c:ro"]}) == ["/a/b"]


def test_prepare_state_commands():
    cmds = deploy.prepare_state_commands(CFG)
    assert cmds == [["mkdir", "-p", "/volume1/docker/ingresso_state"],
                    ["sh", "-c", "[ ! -x /usr/syno/bin/synoacltool ] || /usr/syno/bin/synoacltool -del "
                                 "/volume1/docker/ingresso_state >/dev/null 2>&1 || true"],
                    ["chown", "1000:1000", "/volume1/docker/ingresso_state"],
                    ["chmod", "0750", "/volume1/docker/ingresso_state"]]
    nosudo = deploy.prepare_state_commands({**CFG, "sudo": False})
    assert nosudo == [["mkdir", "-p", "/volume1/docker/ingresso_state"]]


def test_sudo_wrap():
    assert deploy.wrap_sudo(CFG, ["docker", "ps"]) == ["sudo", "-S", "-p", "", "docker", "ps"]
    assert deploy.wrap_sudo({**CFG, "sudo": False}, ["docker", "ps"]) == ["docker", "ps"]


def write_cfg(tmp_path, cfg):
    p = tmp_path / "c.json"
    p.write_text(json.dumps(cfg))
    return p


def test_load_config_ok(tmp_path):
    cfg = deploy.load_config(write_cfg(tmp_path, CFG))
    assert cfg["build"] == "remote" and cfg["orchestrator"] == "container"


def test_load_config_missing_file(tmp_path):
    with pytest.raises(SystemExit):
        deploy.load_config(tmp_path / "nope.json")


def test_load_config_sudo_without_password(tmp_path):
    bad = {k: v for k, v in CFG.items() if k != "sudo_password"}
    with pytest.raises(SystemExit) as e:
        deploy.load_config(write_cfg(tmp_path, bad))
    assert "sudo_password" in str(e.value)


def test_load_config_missing_key(tmp_path):
    bad = {k: v for k, v in CFG.items() if k != "image"}
    with pytest.raises(SystemExit) as e:
        deploy.load_config(write_cfg(tmp_path, bad))
    assert "image" in str(e.value)


def test_load_config_requires_ha_token(tmp_path):
    bad = {**CFG, "env": {"HA_URL": "x"}}
    with pytest.raises(SystemExit) as e:
        deploy.load_config(write_cfg(tmp_path, bad))
    assert "HA_TOKEN" in str(e.value)


@pytest.mark.parametrize("rd", ["relative/dir/x", "/", "/volume1", "/volume1/docker", "", "/a/../b/c"])
def test_load_config_rejects_unsafe_remote_dir(tmp_path, rd):
    with pytest.raises(SystemExit) as e:
        deploy.load_config(write_cfg(tmp_path, {**CFG, "remote_dir": rd, "sftp_dir": "/docker/ingresso"}))
    assert "remote_dir" in str(e.value)


@pytest.mark.parametrize("rd", [
    "/volume1/docker/ingresso_state",          # equals state
    "/volume1/docker",                          # too short anyway
    "/volume1/docker/ingresso_state/sub",       # inside state
])
def test_load_config_rejects_remote_dir_overlapping_state(tmp_path, rd):
    with pytest.raises(SystemExit):
        deploy.load_config(write_cfg(tmp_path, {**CFG, "remote_dir": rd}))


def test_load_config_rejects_remote_dir_containing_state(tmp_path):
    cfg = {**CFG, "remote_dir": "/volume1/docker/app", "volumes": ["/volume1/docker/app/state:/data"]}
    with pytest.raises(SystemExit) as e:
        deploy.load_config(write_cfg(tmp_path, cfg))
    assert "overlaps" in str(e.value)


@pytest.mark.parametrize("sd", ["", "docker/ingresso", "/a/../b"])
def test_load_config_rejects_bad_sftp_dir(tmp_path, sd):
    with pytest.raises(SystemExit) as e:
        deploy.load_config(write_cfg(tmp_path, {**CFG, "sftp_dir": sd}))
    assert "sftp_dir" in str(e.value)


def test_load_config_rejects_newline_in_env(tmp_path):
    with pytest.raises(SystemExit):
        deploy.load_config(write_cfg(tmp_path, {**CFG, "env": {"HA_TOKEN": "a\nB=c"}}))


def test_prune_command_uses_docker_wrapper():
    assert deploy.build_prune_command(CFG) == [
        "sudo", "-S", "-p", "", "/usr/local/bin/docker", "image", "prune", "-f",
        "--filter", "dangling=true", "--filter", "label=org.opencontainers.image.title=ingresso"]
    assert deploy.build_prune_command({**CFG, "sudo": False})[:2] == ["/usr/local/bin/docker", "image"]


@pytest.mark.parametrize("local", [False, True])
def test_plan_ends_with_prune(local):
    steps = deploy.plan(CFG, local, None)
    assert "image prune -f --filter dangling=true --filter label=org.opencontainers.image.title=ingresso" in deploy.fmt_step(steps[-1][1])


class FakeKey:
    def asbytes(self):
        return b"keybytes"


def test_probe_without_pin_never_authenticates(capsys):
    def boom(*a, **k):
        raise AssertionError("must not authenticate")
    deploy.probe({"ssh": {"host": "nas", "port": 22}}, fetch_key=lambda cfg: FakeKey(),
                 connect_fn=boom, known_hosts_match=lambda cfg, key: False)
    out = capsys.readouterr().out
    assert deploy.fingerprint_sha256(b"keybytes") in out and "host_key_sha256" in out


def test_probe_pin_mismatch_aborts_before_auth():
    def boom(*a, **k):
        raise AssertionError("must not authenticate")
    with pytest.raises(SystemExit, match="MISMATCH"):
        deploy.probe({"ssh": {"host": "nas", "host_key_sha256": "SHA256:other"}}, fetch_key=lambda cfg: FakeKey(),
                     connect_fn=boom, known_hosts_match=lambda cfg, key: False)


def test_probe_with_pin_continues_to_authenticated_checks():
    fp = deploy.fingerprint_sha256(b"keybytes")
    calls = []

    class Client:
        def exec_command(self, cmd):
            raise RuntimeError("reached authenticated checks")

        def close(self):
            calls.append("close")

    with pytest.raises(RuntimeError, match="authenticated"):
        deploy.probe({"ssh": {"host": "nas", "host_key_sha256": fp}}, fetch_key=lambda cfg: FakeKey(),
                     connect_fn=lambda cfg, allow_unpinned=False: Client(), known_hosts_match=lambda cfg, key: False)
    assert calls == ["close"]
