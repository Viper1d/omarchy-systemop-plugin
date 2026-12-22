# Agent Guidelines

## Workflow
- **CLI-first (avoid sending the user to web UIs):** Perform GitHub operations directly with `gh` and `git` — inspect diffs, watch CI (`gh pr checks <num> --watch`), inspect failed logs, merge ready PRs (`gh pr merge <num> --merge --delete-branch` matching the repo's merge-commit style), pull `master`, and delete merged local branches. Only ask the user to open a webpage when genuinely unavoidable (e.g. interactive auth/2FA, billing, or settings unavailable via CLI/API).

## Validation
Run locally (mirrors `.github/workflows/ci.yml`):
- Shell: `sh -n bin/install-helpers`, `bash -n helpers/systemop-maintenance helpers/systemop-snapshot-preview`, `shellcheck bin/install-helpers helpers/systemop-maintenance helpers/systemop-snapshot-preview`, `shfmt -d -i 2 -ci bin/install-helpers helpers/systemop-maintenance helpers/systemop-snapshot-preview`
- JSON & i18n: validate `manifest.json` and `i18n/*.json` (no duplicate keys, exact parity/placeholders with `i18n/en.json`).
- JS & helpers: `Model.js` starts with QML `.pragma library` (strip line 1 before loading in Node `vm`); keep `HELPER_API_VERSION` in sync with `# SYSTEMOP_HELPER_API=<v>` and `--api-version` in both helpers under `helpers/`.
- QML: `qmllint` validates `QtQuick`; `qs.Commons`, `qs.Ui`, and `Quickshell.Io` are Omarchy/Quickshell host-only modules.
