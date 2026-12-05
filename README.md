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
  3. **System, AUR & Firmware Updates:** Pre-update Snapper snapshot, keyring refresh (`omarchy-keyring` & `archlinux-keyring`), `OMARCHY_UPDATE_PACMAN=1 pacman -Syu` in a systemd scope, orphan removal, AUR updates, Omarchy migrations, and `fwupdmgr` check.
  4. **Pacman Cache & Journal Cleanup:** `paccache -rk0` / `-ruk0` and systemd journal vacuum (`7d` / `50 MB`).
  5. **Prune Snapper Snapshots:** Deletes old Snapper snapshots (keeping latest and booted) and syncs Limine boot entries.
  6. **SSD TRIM & System Health:** Runs `fstrim -av` and verifies `btrfs device stats /`, `pacman -Dk`, and systemd units.
- **Omarchy Native:** Uses `KeyboardPanel` (with Polkit focus yielding during `pkexec`), `Style` & `Color` tokens, `PlainText` UI safety, and live translations (`en`, `sv`, `da`).

## Installation

Install directly from GitHub with the Omarchy CLI and add the widget to your bar:

```sh
omarchy plugin install https://github.com/Viper1d/omarchy-systemop-plugin
omarchy bar put viper1d.systemop --section right
```

### Uninstall

```sh
omarchy bar remove viper1d.systemop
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
| `L` | Show or hide live output log |
| `Esc` | Close panel |

## IPC Commands

```sh
omarchy-shell viper1d.systemop toggle
omarchy-shell viper1d.systemop open
omarchy-shell viper1d.systemop close
omarchy-shell viper1d.systemop refresh
```

## License

[MIT](LICENSE)
