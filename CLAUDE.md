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
