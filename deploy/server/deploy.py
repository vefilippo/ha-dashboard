#!/usr/bin/env python3
"""Deploy ingresso to a Synology NAS (Docker over SSH/SFTP). See deploy/server/README.md.

Pure helpers (command assembly, masking, version, state paths, config validation) have
no third-party imports so they are unit-testable; paramiko is imported lazily.
"""
import argparse
import base64
import fnmatch
import hashlib
import importlib.util
import json
import re
import shlex
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent  # deploy/server -> deploy -> repo root
SOLUTION = ROOT / "solution"
CONFIG_PATH = HERE / "deploy.config.json"
LOCAL_TAR = ROOT / "deploy" / "_image.tar"
EXCLUDE_UPLOAD = ("node_modules", "tests", "data", "__pycache__", ".env*", "*.pyc", "*.tar")
SECRET_RE = re.compile(r"TOKEN|PASSWORD|KEY|SECRET", re.IGNORECASE)
PASSED_ENV = ("HA_TOKEN", "HA_URL")
REQUIRED = ("ssh", "remote_dir", "image", "container", "volumes", "env")
OCI_LABEL = "org.opencontainers.image.version"
APP_LABEL = "org.opencontainers.image.title=ingresso"
SYNOACL = "/usr/syno/bin/synoacltool"


# ---------------------------------------------------------------- pure helpers

def load_config(path):
    path = Path(path)
    if not path.is_file():
        raise SystemExit(f"Config not found: {path}\nCopy deploy.config.example.json to deploy.config.json and fill it in.")
    cfg = json.loads(path.read_text(encoding="utf-8"))
    missing = [k for k in REQUIRED if k not in cfg]
    if missing:
        raise SystemExit(f"Config is missing required key(s): {', '.join(missing)}")
    if cfg["env"].get("HA_TOKEN") in (None, ""):
        raise SystemExit("Config env.HA_TOKEN is required (a Home Assistant long-lived access token).")
    if cfg.get("sudo") and not cfg.get("sudo_password"):
        raise SystemExit('"sudo" is true but "sudo_password" is unset: sudo -S would hang forever on the hidden prompt. '
                         'Set sudo_password or set "sudo": false.')
    cfg.setdefault("sftp_dir", cfg["remote_dir"])
    for k, v in cfg["env"].items():
        if "\n" in str(v) or "\r" in str(v):
            raise SystemExit(f"env.{k} must not contain newlines.")
    validate_paths(cfg)
    cfg.setdefault("docker", "docker")
    cfg.setdefault("build", "remote")
    cfg.setdefault("orchestrator", "container")
    cfg.setdefault("restart", "unless-stopped")
    cfg.setdefault("state_owner", "1000:1000")
    cfg.setdefault("keep_remote_dir", False)
    if cfg["build"] not in ("remote", "local"):
        raise SystemExit('"build" must be "remote" or "local".')
    if cfg["orchestrator"] != "container":
        raise SystemExit('Only "orchestrator": "container" is supported by this project.')
    return cfg


def validate_paths(cfg):
    """Guard the rm -rf of remote_dir and the SFTP target against catastrophic values."""
    rd = str(cfg["remote_dir"]).rstrip("/")
    if not rd.startswith("/") or len([p for p in rd.split("/") if p]) < 3:
        raise SystemExit(f'remote_dir "{cfg["remote_dir"]}" is unsafe: it must be absolute with at least 3 path components '
                         "(e.g. /volume1/docker/ingresso).")
    if ".." in rd.split("/"):
        raise SystemExit('remote_dir must not contain "..".')
    for sp in state_paths(cfg):
        sp = sp.rstrip("/")
        if rd == sp or sp.startswith(rd + "/") or rd.startswith(sp + "/"):
            raise SystemExit(f'remote_dir "{rd}" overlaps the state path "{sp}": the deploy would delete state.')
    sd = str(cfg.get("sftp_dir", "")).rstrip("/")
    if not sd.startswith("/") or ".." in sd.split("/") or not sd:
        raise SystemExit("sftp_dir must be a non-empty absolute path.")


def fingerprint_sha256(key_bytes):
    return "SHA256:" + base64.b64encode(hashlib.sha256(key_bytes).digest()).decode().rstrip("=")


def scrub_output(text, secrets):
    """Drop every line that contains a secret or the sudo prompt."""
    secrets = [s for s in secrets if s]
    keep = [ln for ln in text.split("\n")
            if "[sudo] password for " not in ln and not any(s in ln for s in secrets)]
    return "\n".join(keep)


def is_excluded(name):
    return any(fnmatch.fnmatch(name, pat) for pat in EXCLUDE_UPLOAD)


def build_env_file_content(cfg):
    return "".join(f"{k}={cfg['env'][k]}\n" for k in PASSED_ENV if k in cfg["env"])


def mask_env_file(content):
    out = []
    for ln in content.splitlines():
        k, _, v = ln.partition("=")
        out.append(f"{k}=***" if SECRET_RE.search(k) else ln)
    return "\n".join(out)


def wrap_sudo(cfg, argv):
    return ["sudo", "-S", "-p", "", *argv] if cfg.get("sudo") else list(argv)


def sanitize_version(raw):
    v = raw.strip().lstrip("v").split("+", 1)[0]
    v = re.sub(r"[^A-Za-z0-9_.-]+", "-", v).strip("-.")
    return v[:128] or None


def detect_version(cfg, root=None):
    """Repo-root VERSION file, else latest git tag; 0.0.0 / nothing -> None."""
    root = Path(root) if root else ROOT
    raw = None
    vf = root / "VERSION"
    if vf.is_file():
        raw = vf.read_text(encoding="utf-8").strip() or None
    if raw is None:
        try:
            r = subprocess.run(["git", "-C", str(root), "describe", "--tags", "--abbrev=0"],
                               capture_output=True, text=True, timeout=10)
            if r.returncode == 0:
                raw = r.stdout.strip() or None
        except (OSError, subprocess.SubprocessError):
            pass
    if raw is None:
        return None
    v = sanitize_version(raw)
    return None if v in (None, "0.0.0") else v


def _build_args(cfg, version, extra_first=()):
    repo = cfg["image"].split(":")[0]
    args = ["build", *extra_first, "--build-arg", f"APP_VERSION={version or 'dev'}",
            "--label", APP_LABEL, "-t", cfg["image"]]
    if version:
        args += ["-t", f"{repo}:{version}", "--label", f"{OCI_LABEL}={version}"]
    return args


def build_local_build_command(cfg, version=None):
    extra = ["--provenance=false"]
    if cfg.get("platform"):
        extra += ["--platform", cfg["platform"]]
    return ["docker", *_build_args(cfg, version, extra), "."]


def build_remote_build_command(cfg, version=None):
    return [cfg.get("docker", "docker"), *_build_args(cfg, version), "."]


def build_load_command(cfg, tar):
    return [cfg.get("docker", "docker"), "load", "-i", tar]


def build_prune_command(cfg):
    """Drop the dangling images OUR rebuilds leave behind -- only images carrying APP_LABEL, never other apps'."""
    return wrap_sudo(cfg, [cfg.get("docker", "docker"), "image", "prune", "-f",
                           "--filter", "dangling=true", "--filter", f"label={APP_LABEL}"])


def build_run_command(cfg, env_file, user=None):
    """docker run argv; secrets come from --env-file (never argv). user -> --user uid:gid (non-sudo deploys)."""
    cmd = [cfg.get("docker", "docker"), "run", "-d", "--name", cfg["container"],
           "--restart", cfg.get("restart", "unless-stopped"), "--network", "host"]
    if user:
        cmd += ["--user", user]
    for v in cfg["volumes"]:
        cmd += ["-v", v]
    cmd += ["--env-file", env_file, cfg["image"]]
    return cmd


def mask_command(argv):
    out, prev = [], None
    for a in argv:
        if prev == "-e" and "=" in a and SECRET_RE.search(a.split("=", 1)[0]):
            a = a.split("=", 1)[0] + "=***"
        out.append(a)
        prev = a
    return out


def state_paths(cfg):
    paths = []
    for v in cfg["volumes"]:
        host = v.split(":", 1)[0]
        if host.startswith("/"):
            paths.append(host)
    return paths


def prepare_state_commands(cfg):
    cmds = []
    for p in state_paths(cfg):
        cmds.append(["mkdir", "-p", p])
        if cfg.get("sudo"):
            # Synology shares give new folders an inherited ACL that overrides POSIX bits and
            # locks out the container user (uid 1000); drop it for the state dir only.
            cmds.append(["sh", "-c", f"[ ! -x {SYNOACL} ] || {SYNOACL} -del {shlex.quote(p)} >/dev/null 2>&1 || true"])
            cmds.append(["chown", cfg.get("state_owner", "1000:1000"), p])
            cmds.append(["chmod", "0750", p])
    return cmds


def shell(argv):
    return " ".join(shlex.quote(a) for a in argv)


def plan(cfg, local, version, user="<ssh-uid>:<ssh-gid>"):
    """Ordered (description, shell command) list; secrets only via -e values (mask before printing)."""
    rd, d = cfg["remote_dir"], cfg.get("docker", "docker")
    steps = []
    if local:
        tar = f"{rd}/_image.tar"
        steps += [("local: docker info", ["docker", "info"]),
                  ("local: build image", build_local_build_command(cfg, version)),
                  ("local: docker save", ["docker", "save", "-o", str(LOCAL_TAR), cfg["image"]]),
                  ("upload tar via SFTP", ["sftp-put", str(LOCAL_TAR), f"{cfg['sftp_dir']}/_image.tar"]),
                  ("load image", wrap_sudo(cfg, build_load_command(cfg, tar))),
                  ("remove tar", ["rm", "-f", tar])]
    else:
        steps += [("clean remote dir", ["rm", "-rf", rd, "&&", "mkdir", "-p", rd]),
                  ("upload solution/ via SFTP", ["sftp-put", str(SOLUTION), cfg["sftp_dir"]]),
                  ("remote build", ["cd", rd, "&&", *wrap_sudo(cfg, build_remote_build_command(cfg, version))])]
    for c in prepare_state_commands(cfg):
        steps.append(("prepare state dir", wrap_sudo(cfg, c)))
    env_file = f"{rd}/.env"
    steps += [("write env file (SFTP, mode 0600; content masked)",
               ["sftp-write", f"{cfg['sftp_dir']}/.env", mask_env_file(build_env_file_content(cfg)).replace("\n", " ")]),
              ("remove old container", wrap_sudo(cfg, [d, "rm", "-f", cfg["container"]])),
              ("run container", wrap_sudo(cfg, build_run_command(cfg, env_file, None if cfg.get("sudo") else user))),
              ("remove env file (always, even on failure)", ["rm", "-f", env_file])]
    if not cfg.get("keep_remote_dir"):
        steps.append(("clean remote dir", ["rm", "-rf", rd]))
    steps.append(("prune dangling images (failure tolerated)", build_prune_command(cfg)))
    return steps


def fmt_step(argv):
    masked = mask_command(argv)
    return " ".join(a if a in ("&&",) else shlex.quote(a) for a in masked)


# ----------------------------------------------------------------- live I/O

def ensure_deps():
    if importlib.util.find_spec("paramiko") is None:
        ans = input("paramiko is not installed. pip install it now? [y/N] ").strip().lower()
        if ans != "y":
            raise SystemExit(f"Install it manually: {sys.executable} -m pip install -r {HERE / 'requirements.txt'}")
        subprocess.check_call([sys.executable, "-m", "pip", "install", "-r", str(HERE / "requirements.txt")])


def connect(cfg, allow_unpinned=False):
    """SSH connect with host key pinning (ssh.host_key_sha256 or ~/.ssh/known_hosts). Unknown keys abort before auth."""
    import paramiko  # lazy
    s = cfg["ssh"]
    pinned = s.get("host_key_sha256")

    class Policy(paramiko.MissingHostKeyPolicy):
        def missing_host_key(self, client, hostname, key):
            fp = fingerprint_sha256(key.asbytes())
            if pinned:
                if fp != pinned:
                    raise SystemExit(f"HOST KEY MISMATCH for {hostname}: got {fp}, config pins {pinned}. Aborting.")
            elif allow_unpinned:
                print(f"Host key of {hostname}: {fp}\nAdd it to the config as ssh.host_key_sha256 to enable deploys.")
            else:
                raise SystemExit(f"No pinned host key for {hostname} (got {fp}). Run deploy.bat --probe, verify the "
                                 "fingerprint and set ssh.host_key_sha256 in the config.")

    c = paramiko.SSHClient()
    try:
        c.load_system_host_keys()
    except OSError:
        pass
    c.set_missing_host_key_policy(Policy())
    kw = dict(hostname=s["host"], port=s.get("port", 22), username=s["user"], timeout=15)
    if s.get("password"):
        kw["password"] = s["password"]
    if s.get("key_path"):
        kw["key_filename"] = str(Path(s["key_path"]).expanduser())
    c.connect(**kw)
    return c


def remote_run(cfg, client, cmd, tolerate=False, show=None):
    """Run a shell command over a PTY, streaming scrubbed output; feed the sudo password on stdin."""
    print(f"$ {show if show is not None else cmd}")
    secrets = [cfg.get("sudo_password"), cfg["env"].get("HA_TOKEN")]
    chan = client.get_transport().open_session()
    chan.get_pty()
    chan.exec_command("stty -echo; " + cmd)
    if "sudo -S" in cmd:
        chan.send(cfg["sudo_password"] + "\n")
    buf = ""

    def emit(data):
        nonlocal buf
        buf += data.decode("utf-8", "replace")
        *lines, buf = buf.split("\n")
        for ln in lines:
            ln = scrub_output(ln.rstrip("\r"), secrets)
            if ln:
                print(ln)
    try:
        while True:
            if chan.recv_ready():
                emit(chan.recv(4096))
            elif chan.exit_status_ready():
                break
            else:
                time.sleep(0.05)
        while chan.recv_ready():
            emit(chan.recv(4096))
    except KeyboardInterrupt:
        chan.send("\x03")
        chan.close()
        raise SystemExit("Cancelled.")
    tail = scrub_output(buf.rstrip("\r"), secrets)
    if tail.strip():
        print(tail)
    code = chan.recv_exit_status()
    if code != 0 and not tolerate:
        raise SystemExit(f"Remote command failed (exit {code}).")
    return code


def sftp_put_tree(sftp, local, remote):
    def mk(path):
        try:
            sftp.stat(path)
        except IOError:
            sftp.mkdir(path)
    mk(remote)
    for p in sorted(Path(local).iterdir()):
        if is_excluded(p.name):
            continue
        if p.is_dir():
            sftp_put_tree(sftp, p, f"{remote}/{p.name}")
        else:
            sftp.put(str(p), f"{remote}/{p.name}")


def run_local(argv, cwd=None):
    print("$ " + fmt_step(argv))
    if subprocess.run(argv, cwd=cwd).returncode != 0:
        raise SystemExit(f"Local command failed: {argv[0]} {argv[1] if len(argv) > 1 else ''}")


def fetch_server_key(cfg):
    """Read the server's host key from the SSH handshake only (no authentication)."""
    import paramiko  # lazy
    s = cfg["ssh"]
    t = paramiko.Transport((s["host"], s.get("port", 22)))
    try:
        t.start_client(timeout=15)
        return t.get_remote_server_key()
    finally:
        t.close()


def known_hosts_matches(cfg, key):
    import paramiko  # lazy
    hk = paramiko.HostKeys()
    try:
        hk.load(str(Path.home() / ".ssh" / "known_hosts"))
    except OSError:
        return False
    s = cfg["ssh"]
    name = s["host"] if s.get("port", 22) == 22 else f"[{s['host']}]:{s.get('port', 22)}"
    return hk.check(name, key)


def probe(cfg, fetch_key=fetch_server_key, connect_fn=connect, known_hosts_match=known_hosts_matches):
    """Without a pinned/known key only print the fingerprint: never send credentials to an unverified host."""
    s = cfg["ssh"]
    key = fetch_key(cfg)
    fp = fingerprint_sha256(key.asbytes())
    pinned = s.get("host_key_sha256")
    if pinned and fp != pinned:
        raise SystemExit(f"HOST KEY MISMATCH for {s['host']}: got {fp}, config pins {pinned}. Aborting.")
    if not pinned and not known_hosts_match(cfg, key):
        print(f"host key       : {fp}\n"
              "Not authenticated (no pinned key yet). Verify this fingerprint (DSM: Control Panel > Terminal & SNMP),\n"
              f"put it in the config as ssh.host_key_sha256 and run --probe again.")
        return
    client = connect_fn(cfg, allow_unpinned=False)
    try:
        print("host key       :", fp, "(verified)")
        def out(cmd):
            _, so, se = client.exec_command(cmd)
            return (so.read() + se.read()).decode("utf-8", "replace").strip()
        print("shell pwd      :", out("pwd"))
        print("whoami / groups:", out("id"))
        print("docker (shell) :", out("command -v docker; ls -l /usr/local/bin/docker 2>&1"))
        sftp = client.open_sftp()
        print("sftp cwd       :", sftp.normalize("."))
        print("sftp root dirs :", ", ".join(sorted(sftp.listdir("/"))))
        print("remote_dir (shell) exists:", out(f"test -d {shlex.quote(cfg['remote_dir'])} && echo yes || echo no"))
        for p in state_paths(cfg):
            print(f"state dir {p}:", out(f"ls -ld {shlex.quote(p)} 2>&1"))
        print("Hint: sftp_dir should be the SFTP-side name of remote_dir (Synology: /volume1/docker/x is /docker/x).")
    finally:
        client.close()


def clear_data(cfg, dry):
    paths = state_paths(cfg)
    cmds = [wrap_sudo(cfg, [cfg.get("docker", "docker"), "rm", "-f", cfg["container"]]),
            *[wrap_sudo(cfg, ["rm", "-rf", p]) for p in paths]]
    print(f"--clear-data on host {cfg['ssh']['host']} will DELETE:")
    for p in paths:
        print(f"  {p}")
    print(f"  and remove container {cfg['container']}")
    for c in cmds:
        print("  $ " + fmt_step(c))
    if dry:
        print("(dry run: nothing deleted)")
        return
    if input("Type GO to delete this data: ").strip() != "GO":
        raise SystemExit("Aborted.")
    client = connect(cfg)
    try:
        for c in cmds:
            remote_run(cfg, client, shell(c), tolerate=True, show=fmt_step(c))
    finally:
        client.close()


def write_env_file(client, cfg):
    path = f"{cfg['sftp_dir']}/.env"
    sftp = client.open_sftp()
    try:
        f = sftp.open(path, "w")
        sftp.chmod(path, 0o600)  # restrict before any secret is written
        f.write(build_env_file_content(cfg))
        f.close()
    finally:
        sftp.close()


def ssh_user_ids(client):
    def out(c):
        _, so, _ = client.exec_command(c)
        return so.read().decode().strip()
    uid, gid = out("id -u"), out("id -g")
    if not (uid.isdigit() and gid.isdigit()):
        raise SystemExit(f"Could not read the SSH user's uid/gid (got {uid!r}/{gid!r}).")
    return f"{uid}:{gid}"


def deploy(cfg, local, version):
    rd = cfg["remote_dir"]
    if local:
        r = subprocess.run(["docker", "info"], capture_output=True)
        if r.returncode != 0:
            raise SystemExit("Local Docker daemon is not running: start Docker Desktop and retry.")
        run_local(build_local_build_command(cfg, version), cwd=SOLUTION)
        run_local(["docker", "save", "-o", str(LOCAL_TAR), cfg["image"]])
        size = LOCAL_TAR.stat().st_size
        print(f"image tar: {size / 1e6:.0f} MB")
        if size < 20e6:
            print("WARNING: tar is implausibly small (BuildKit attestation problem?).")
    client = connect(cfg)
    try:
        # Without sudo the SSH user cannot chown, so run the container as that user.
        user = None if cfg.get("sudo") else ssh_user_ids(client)
        if local:
            sftp = client.open_sftp()
            remote_run(cfg, client, shell(["mkdir", "-p", rd]))
            print("uploading image tar ...")
            last = [0]

            def prog(done, total):
                if done - last[0] > 5e6 or done == total:
                    last[0] = done
                    print(f"  {done / 1e6:.0f}/{total / 1e6:.0f} MB", flush=True)
            sftp.put(str(LOCAL_TAR), f"{cfg['sftp_dir']}/_image.tar", callback=prog)
            sftp.close()
            remote_run(cfg, client, shell(wrap_sudo(cfg, build_load_command(cfg, f"{rd}/_image.tar"))))
            remote_run(cfg, client, shell(["rm", "-f", f"{rd}/_image.tar"]))
            LOCAL_TAR.unlink(missing_ok=True)
        else:
            remote_run(cfg, client, f"rm -rf {shlex.quote(rd)} && mkdir -p {shlex.quote(rd)}")
            sftp = client.open_sftp()
            sftp_put_tree(sftp, SOLUTION, cfg["sftp_dir"])
            sftp.close()
            remote_run(cfg, client, f"cd {shlex.quote(rd)} && " + shell(wrap_sudo(cfg, build_remote_build_command(cfg, version))))
        for c in prepare_state_commands(cfg):
            remote_run(cfg, client, shell(wrap_sudo(cfg, c)))
        d = cfg.get("docker", "docker")
        remote_run(cfg, client, shell(wrap_sudo(cfg, [d, "rm", "-f", cfg["container"]])), tolerate=True)
        env_file = f"{rd}/.env"
        try:
            write_env_file(client, cfg)
            run = wrap_sudo(cfg, build_run_command(cfg, env_file, user))
            remote_run(cfg, client, shell(run), show=fmt_step(run))
        finally:
            remote_run(cfg, client, shell(["rm", "-f", env_file]), tolerate=True)
        if not cfg.get("keep_remote_dir"):
            remote_run(cfg, client, shell(["rm", "-rf", rd]), tolerate=True)
        remote_run(cfg, client, shell(build_prune_command(cfg)), tolerate=True)
    finally:
        client.close()
    print(f"Deployed. Check http://{cfg['ssh']['host']}:8125/healthz")


def main(argv=None):
    ap = argparse.ArgumentParser(description="Deploy ingresso to the NAS (reads deploy/server/deploy.config.json).")
    ap.add_argument("--dry-run", action="store_true", help="print the assembled commands (secrets masked) without connecting")
    ap.add_argument("--probe", action="store_true", help="connect and print shell vs SFTP paths and the docker location")
    ap.add_argument("--local-build", action="store_true", help="build the image on this PC and docker save/load it to the NAS")
    ap.add_argument("--clear-data", action="store_true", help="DELETE the container and host state dirs (asks you to type GO)")
    ap.add_argument("--config", default=str(CONFIG_PATH), help="path to the config file (default: deploy.config.json beside this script)")
    args = ap.parse_args(argv)

    cfg = load_config(args.config)
    local = args.local_build or cfg["build"] == "local"
    version = detect_version(cfg)

    if args.dry_run:
        if args.clear_data:
            return clear_data(cfg, True)
        print(f"mode: {'local build (docker save/load)' if local else 'remote build'}; version: {version or 'none (only :dev)'}")
        for desc, argv_ in plan(cfg, local, version):
            print(f"[{desc}]\n  {fmt_step(argv_)}")
        return
    ensure_deps()
    if not args.probe and not cfg["ssh"].get("host_key_sha256") and not (Path.home() / ".ssh" / "known_hosts").is_file():
        raise SystemExit("ssh.host_key_sha256 is not set. Run deploy.bat --probe, verify the fingerprint and put it in the config.")
    if args.probe:
        return probe(cfg)
    if args.clear_data:
        return clear_data(cfg, False)
    deploy(cfg, local, version)


if __name__ == "__main__":
    main()
