# SystemOP — Omarchy Shell Plugin

Pure-QML bar widget and keyboard-driven maintenance panel for the [Omarchy](https://omarchy.org/) shell (4.5 / 4.6+).

[![Release](https://img.shields.io/github/v/release/Viper1d/omarchy-systemop-plugin)](https://github.com/Viper1d/omarchy-systemop-plugin/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

![SystemOP Preview](preview.png)

> Looking for the standalone compiled C++ / Qt6 desktop app? See [Viper1d/systemop](https://github.com/Viper1d/systemop).

## Features

- **Bar Widget (`viper1d.systemop`):** Shield-check indicator in the Omarchy bar with hover status tooltip (pending updates, failed services, or active maintenance). Left-click opens the panel; right-click refreshes diagnostics.
- **Live Telemetry:** Disk usage (`/` and `/boot`), pending official + AUR updates, cache sizes, systemd service health, and orphan count.
- **Six Maintenance Tasks:**
  1. **User & Browser Caches:** Chrome disk/code caches (without touching profiles), `tracker3`, Omarchy temp files, `yay`, `mise`, `pip`, thumbnails, and old Omarchy `mise` tool versions.
  2. **Update mise Tools:** Upgrades active `mise`-managed CLI tools.
  3. **System, AUR & Firmware Updates:** Acquires `omarchy-update-lock`, creates a pre-update Snapper snapshot (with `systemd-boot` entry verification when managed), runs `omarchy-update-repo-priority` (Omarchy 4.7+), refreshes keyrings fail-closed via `omarchy-update-keyring`, runs `OMARCHY_UPDATE_PACMAN=1 pacman -Syu` in a systemd scope, removes orphans, updates AUR packages (skipping repo-origin foreign packages), runs Omarchy migrations, verifies the final boot chain (`omarchy-update-boot` / `omarchy-boot-sync verify`) after upgrades, migrations, and snapshot pruning before clearing the update badge or recommending reboot, and checks firmware (`fwupdmgr`).
  4. **Pacman Cache & Journal Cleanup:** `paccache -rk0` / `-ruk0` and systemd journal vacuum (`7d` / `50 MB`).
  5. **Prune Snapper Snapshots *(off by default)*:** Scoped to explicitly selected Snapper configurations (defaults to `root` only), prunes only older automatic (`number`/`timeline`) snapshots while preserving manual snapshots, `important=yes`, the booted snapshot, and the latest automatic snapshot. Requires a preview and confirmation of the exact snapshot IDs before deletion, rechecks for plan drift at execution time, reports actual deletion results, and syncs managed boot entries (`systemd-boot` and/or Limine).
  6. **SSD TRIM & System Health:** Runs `fstrim -av` and verifies `btrfs device stats /`, `pacman -Dk`, and systemd units.
- **Omarchy Native:** Uses `KeyboardPanel` (with Polkit focus yielding during `pkexec`), `Style` & `Color` tokens, `PlainText` UI safety, and live translations (`en`, `sv`, `da`).

## Installation

Install and enable directly from GitHub with the Omarchy CLI (uses `defaultSection: "right"` automatically):

```sh
omarchy plugin add https://github.com/Viper1d/omarchy-systemop-plugin --enable
```

### Trusted Privileged Helpers

SystemOP runs root-level maintenance (`pacman`, `snapper`, `paccache`, `fstrim`) and never passes user-writable temporary scripts to `pkexec`. Because runtime-only elevation without root-owned helpers would be unsafe, privileged operations require root-owned helpers (`0755`, `root:root`) installed under `/usr/lib/systemop/`:

- `/usr/lib/systemop/systemop-snapshot-preview` — strictly read-only Snapper preview accepting only validated configuration names (falls back to root-owned `/usr/bin/snapper` when absent).
- `/usr/lib/systemop/systemop-maintenance` — privileged maintenance helper accepting only validated task flags and approved `--snapshots-plan <cfg:ids>` data arguments.

If you installed the [SystemOP Arch package](https://github.com/Viper1d/systemop), these helpers are already installed. For standalone plugin installs, install them once from the plugin directory:

```sh
~/.config/omarchy/plugins/viper1d.systemop/bin/install-helpers
```

### Updating

```sh
omarchy plugin update viper1d.systemop
~/.config/omarchy/plugins/viper1d.systemop/bin/install-helpers
```

SystemOP verifies the installed helper API version (`SYSTEMOP_HELPER_API=4`) before running privileged operations and refuses to execute older or incompatible helpers. Always re-run `bin/install-helpers` (or update the `systemop` package) when a release bumps the helper API version.

### Uninstall

```sh
omarchy plugin remove viper1d.systemop
```

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `Space` | Run or cancel maintenance |
| `↑` / `↓` | Move task selection |
| `Enter` | Toggle selected task |
| `1`–`6` | Toggle individual task |
| `A` | Toggle all tasks |
| `R` | Refresh diagnostics |
| `O` / `Shift+L` | Show or hide live output log |
| `Esc` | Close panel |

## IPC Commands

```sh
omarchy-shell viper1d.systemop toggle
omarchy-shell viper1d.systemop open
omarchy-shell viper1d.systemop close
omarchy-shell viper1d.systemop refresh
```

## Latest Changes & Updates

- **v1.0.6 — Final Boot Verification After AUR & Migrations (`SYSTEMOP_HELPER_API=4`):**
  - Bumped trusted helper API to `SYSTEMOP_HELPER_API=4` and added a shared `verify_boot_state()` helper plus `--verify-boot` flag in `helpers/systemop-maintenance`.
  - Updated `buildPostUpdateScript()` in `Model.js` to capture AUR/migration output, scan for boot-hook failures, and re-run `systemop-maintenance --verify-boot` whenever AUR upgrades or migrations ran—aborting with an error and suppressing badge clear / reboot recommendation if final boot verification fails.
  - Also re-verifies the boot chain in `helpers/systemop-maintenance` when snapshots are pruned during the same run as `--sys-update`, and clears `rebootRecommended` on `sys_update` errors or non-zero post-update exits in `Panel.qml`.
- **v1.0.5 — Omarchy 4.6.3/4.7 RC Hardening & Popup Palette Polish:**
  - Hardened `helpers/systemop-maintenance` to pass `OMARCHY_PATH` when invoking `omarchy-update-keyring` and `omarchy-update-boot` under `pkexec` (fixing `aarch64` keyring fallback) and expanded boot-hook failure detection to catch both `4.6.3-1` (`Boot hook ... failed`, `mkinitcpio failed for kernel`) and `4.7 RC` messages.
  - Added `foreground: Commons.Color.popups.text` to panel buttons for legible contrast under custom `theme.toml` `[popups]` palettes, yielded Polkit focus during AUR `pkexec` installs (`@@AUTH_START`/`@@AUTH_END`), and ignored Ctrl/Alt/Meta modified keystrokes in `onTextKey`.
- **v1.0.4 — Pacman Conflict Fix & Actionable Upgrade Errors:**
  - Removed the obsolete `pinta` -> `--needed dotnet-runtime-10.0` injection in `helpers/systemop-maintenance` that conflicted with `dotnet-runtime` (which provides and conflicts with `dotnet-runtime-10.0`) and caused `--noconfirm` upgrades to abort.
  - Pinned `LC_ALL=C` on `pacman -Syu` (matching `omarchy-update-system-pkgs`) and surfaced clearer error hints on failure (`pacman package conflict — run omarchy update`, `pacman file conflict — run omarchy update`, `pacman database locked — see Log`, or `pacman upgrade failed — see Log`).
  - Silenced shellcheck SC2329 on the `EXIT` trap helper in `helpers/systemop-maintenance`.
- **v1.0.3 — Omarchy 4.6.3 / 4.7 RC Compatibility & Keyboard UX Fixes:**
  - Bumped trusted helper API to `SYSTEMOP_HELPER_API=3` and updated `helpers/systemop-maintenance` for full `systemd-boot` and dual-loader support (pre-update snapshot boot entry sync & verification via `omarchy-boot-sync`, plus managed backend sync after snapshot pruning).
  - Aligned system updates with Omarchy `4.6.3` and upcoming `4.7 RC`: acquires `omarchy-update-lock`, fails fast on `/var/lib/pacman/db.lck`, pauses/resumes `archlinux-keyring-wkd-sync.timer`, runs `omarchy-update-repo-priority`, refreshes keyrings fail-closed via `omarchy-update-keyring`, verifies the boot chain via `omarchy-update-boot` / `omarchy-boot-sync verify` before recommending reboot, filters repo-origin foreign packages + checks `omarchy-pkg-aur-accessible` for AUR updates, and checks `pacman -Qo` + deleted `Hyprland` executables for reboot detection.
  - Fixed `Panel.qml` keyboard handling: `Enter` now toggles only the highlighted task (instead of double-firing `Space` via `PanelKeyCatcher`), and bound `O` / `Shift+L` to toggle the live log without colliding with `PanelKeyCatcher`'s vim `l` navigation.
  - Localized the `" · Kernel "` header label across `en`/`da`/`sv`, formatted snapshot preserve counts via `Commons.I18n.formatNumber`, improved light-theme contrast on accent checkmarks and log panels, and fixed a Danish typo in `plan.snapperMissing`.
- **v1.0.2 — Helper API Compatibility & Fail-Closed Config/Mount Checks:**
  - Added strict helper API version verification (`SYSTEMOP_HELPER_API=2` and `--api-version`) in `Model.js` and `Panel.qml` so outdated or incompatible root helpers under `/usr/lib/systemop/` are rejected instead of executed after a plugin update.
  - Distinguished genuinely absent `root` Snapper configs from missing/invalid `root` subvolume rows in `systemop-maintenance` so `--sys-update` aborts instead of upgrading without a rollback snapshot.
  - Required `findmnt -n -o OPTIONS --target ...` to succeed and return non-empty output in `inspect_mount_snapshot`, failing closed on incomplete mount evidence.
- **v1.0.1 — Fail-Closed Snapshot & Upgrade Safety:**
  - Refuses to prune snapshots when the booted/mounted snapshot state, subvolume mapping, or `snapper list` CSV header cannot be verified, and preserves `active`/`default` snapshots alongside booted, manual, `important=yes`, and latest automatic snapshots across both preview and privileged recheck.
  - Aborts the package upgrade in `systemop-maintenance` (and exits non-zero) if inspecting Snapper configs or creating the configured `root` pre-update snapshot fails or returns an invalid ID.
  - Blocks the post-update phase (AUR updates, Omarchy migrations, and clearing the pending update indicator) unless the privileged helper exits `0` and `sys_update` succeeds; keeps the pending update indicator if AUR updates or migrations fail.
  - Added symlink guard in `bin/install-helpers`.
- **v1.0.0 — First Stable Release:** Promoted the plugin to `v1.0.0` with an updated panel screenshot showcasing live telemetry, safe defaults (Snapper pruning off by default), trusted root-owned privilege helpers, and full keyboard navigation.
- **v0.1.6 — Trusted Root-Owned Helpers:** Replaced temporary user-writable `pkexec` shell scripts with separate root-owned helpers (`/usr/lib/systemop/systemop-snapshot-preview` for read-only previews and `/usr/lib/systemop/systemop-maintenance` for maintenance) verified for `root:root` ownership and non-writable permissions before elevation.
- **v0.1.5 — Mandatory Preview & Plan Drift Recheck:** Blocked snapshot deletion until every selected config has been previewed (adding a dedicated read-only **Load Preview (Admin)** action for root-only configs), enforced deletion of approved IDs only, and aborted with a new confirmation prompt if the snapshot list changes before deletion.
- **v0.1.4 — Scoped Configs, Retention Policy & Result Reporting:** Added explicit Snapper configuration selector chips, preserved manually retained (`cleanup` unset) and `important=yes` snapshots alongside booted/latest snapshots, added pre-authorization plan review, and reported actual per-snapshot deletion successes and failures.
- **v0.1.3 — Safer Defaults:** Turned **Prune Snapper Snapshots** off by default.
- **v0.1.2 — Vertical Bar Support:** Added explicit vertical bar layout handling in `BarWidget.qml`.

## License

[MIT](LICENSE)
