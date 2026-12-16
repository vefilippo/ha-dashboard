# Server deploy (Synology NAS)

`deploy.bat` (repo root) builds and runs the `ingresso` container on the NAS over SSH/SFTP. Only `solution/` is uploaded.

## Setup

1. In DSM enable SSH (Control Panel > Terminal & SNMP). The SSH user must be in the `administrators` group (needed for `sudo docker`).
2. `pip install -r deploy/server/requirements.txt` (the script offers to do it).
3. Copy `deploy/server/deploy.config.example.json` to `deploy/server/deploy.config.json` (gitignored) and fill in:
   - `ssh` host/user/password (or `key_path`), `sudo: true` plus `sudo_password` (the script refuses `sudo` without a password: `sudo -S` would hang).
   - `remote_dir` `/volume1/docker/ingresso` (shell path) and `sftp_dir` `/docker/ingresso` (the same folder as SFTP sees it: Synology roots SFTP at the share).
   - `docker` `/usr/local/bin/docker` (not on sudo's PATH on DSM).
   - `env.HA_TOKEN`: a Home Assistant long-lived access token (profile page in HA). `env.HA_URL` is optional. Only these two reach the container; the token is masked in all output.
   - `volumes`: state dir `/volume1/docker/ingresso_state:/data`. It is created before every run and survives redeploys. With `sudo: true` it is also `chown 1000:1000` (the image runs as `node`); without sudo the container runs with `--user <uid>:<gid>` of the SSH user instead.
4. Pin the host key: run `deploy.bat --probe` first. With no pin it only prints the server's SSH fingerprint and does NOT authenticate (no password is sent). Verify it, paste it into `ssh.host_key_sha256`, and run `deploy.bat --probe` again for the full checks.

## Commands

    deploy.bat --probe        # first run: prints the host key fingerprint only; with a pin: paths and docker location
    deploy.bat --dry-run      # prints the command plan (token masked), no connection
    deploy.bat                # upload, build on the NAS, replace the container
    deploy.bat --local-build  # build on this PC (needs Docker Desktop), docker save/load to the NAS
    deploy.bat --clear-data   # deletes the container and the state dir; type GO to confirm
    deploy.bat --clear-data --dry-run   # preview only
    deploy.bat --help

After a successful deploy a tolerated `docker image prune -f --filter dangling=true` removes the dangling image each rebuild leaves behind.

The image is tagged `ingresso:dev`; when the repo-root `VERSION` is not `0.0.0` (or a git tag exists) it also gets `ingresso:<version>`, an OCI version label and `APP_VERSION` (shown by `/healthz`).

## Before deploying

- Check the saved config (`/volume1/docker/ingresso_state/config.json`) against the current limits: at most 8 rooms and at most 1 shutter per room. An invalid file is backed up as `config.json.invalid-<timestamp>` in the state dir, the panel runs on the defaults, and Settings shows a warning until you save a valid configuration.
- The image sets `TZ=Europe/Rome`: today's and this month's energy totals and the hourly chart use local midnight and local hours.
- Do not deploy while an undo bar is showing — pending actions are dropped on restart.

## After deploying

- After this deploy, reload the tablet once (Fully: load start URL); later deploys reload it automatically.
- How: every panel connection starts with a `hello` message carrying the backend version (`APP_VERSION`; an unversioned `dev` build adds its start time). A panel that already saw another version reloads itself when it reconnects after the restart. Panels from before this change do not know the message, hence the one manual reload.

## Why host networking

The container runs with `--network host` and no `-p`: the settings page is blocked for the tablet by its IP, and Docker's bridge NAT would hide the tablet's real address. The app therefore listens on port 8125 directly on the NAS: `http://<nas-ip>:8125/`. Make sure nothing else on the NAS uses 8125.

## Tests

`python -m pytest deploy/server -q` (pure helpers only; no SSH).
