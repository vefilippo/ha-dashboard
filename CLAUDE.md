# CLAUDE.md

## Tests
- `npm test` - node:test suites in `tests/` (backend).
- `npm run dev` - fake HA + backend on http://localhost:8125/ for visual checks.
- `npm run test:all` - `npm test` plus `python -m pytest deploy -q` (server, ha, tablet).

## Layout
- `solution/` Docker build context (`src/` backend, `public/` frontend, own `package.json`; runtime dep: ws)
- `deploy/server|ha|tablet` deploy script, HA YAML, tablet scripts
- `tools/` dev-only fake HA and dev server; `tests/` node:test suites; `docs/specs/` design; `CHANGELOG.md`, `VERSION`
- ESM everywhere, Node >= 22.

## Rules
- Commits, tags, changelog and files never mention Claude. No Co-Authored-By or "Generated with" lines.
- Stage by path (never `git add -A`); commit with `-F <message file>`.

## Landing (land skill)
- Public repo: `origin` = github.com/vefilippo/ha-dashboard, default branch `main`. Never commit straight to `main`: work on a branch (`feat/…`, `fix/…`, `chore/…`), push it, merge into `main` with a merge commit (`Merge branch '<branch>'`), push `main`, delete the branch locally and on `origin`.
- Green = `npm run test:all` (node and pytest) with no failures and no errors.
- Docs to keep in step: `README.md` (overview), `docs/guide.md` (full reference), `CHANGELOG.md` `## Unreleased`, the `deploy/*/README.md` a change touches.
- Public repo: no real names, IPs, Wi-Fi names, notify services or cities. Examples use Marco/Anna, `192.168.1.10` (NAS), `192.168.1.50` (tablet), Roma. Real values live only in the gitignored `deploy/server/deploy.config.json` and the live settings. Grep the staged diff for them before every push.
- Never push `archive/private-history` (the pre-publication history; it also lives in the private repo `ha-dashboard-private`).
- Deploying to the NAS (`deploy.bat` / `python deploy/server/deploy.py`) is separate from landing and needs the owner's go each time.

## Releasing (cut-release skill)
- Only when the owner asks. Markdown layout: `CHANGELOG.md` `## Unreleased` with a `Next version: X.Y.Z` line.
- Version markers, all equal: `VERSION`, `solution/package.json` `version` and the two `version` fields of `solution/package-lock.json`. The root `package.json` has none (dev tooling only). The deploy script reads `VERSION` for the image label and the panel's version check.
- Heading `## X.Y.Z — YYYY-MM-DD`; annotated tag `vX.Y.Z`; commit message `release: vX.Y.Z`.
- GitHub release: notes from the version's changelog section, no file attached. The asset is the Docker image: pushing the `vX.Y.Z` tag runs `.github/workflows/image.yml`, which publishes `ghcr.io/vefilippo/ha-dashboard` for amd64 and arm64 as `X.Y.Z`, `X.Y` and `latest` (it fails if `VERSION` differs from the tag). After pushing a tag, watch that run and check the image tag exists. To republish an existing tag: `gh workflow run image.yml -f tag=vX.Y.Z`.
