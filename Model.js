.pragma library

function sanitizePlainText(value) {
  return String(value === undefined || value === null ? "" : value)
    .replace(/[<>&]/g, function(ch) {
      if (ch === "<") return "\u2039"
      if (ch === ">") return "\u203A"
      return "+"
    })
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, 240)
}

function formatBytes(bytes, formatNumberFn) {
  var n = Number(bytes)
  if (!isFinite(n) || n < 0) return "—"
  var fmt = typeof formatNumberFn === "function"
    ? formatNumberFn
    : function(v, d) { return Number(v).toFixed(d || 0) }
  var kb = 1024.0
  var mb = kb * 1024.0
  var gb = mb * 1024.0
  if (n >= gb) return fmt(n / gb, 1) + " GB"
  if (n >= mb) return fmt(n / mb, 1) + " MB"
  if (n >= kb) return fmt(n / kb, 0) + " KB"
  return fmt(n, 0) + " B"
}

function defaultTasks() {
  return [
    { id: "user_cache", requiresRoot: false, enabled: true, status: "idle", detail: "" },
    { id: "mise_update", requiresRoot: false, enabled: true, status: "idle", detail: "" },
    { id: "sys_update", requiresRoot: true, enabled: true, status: "idle", detail: "" },
    { id: "pkg_journal", requiresRoot: true, enabled: true, status: "idle", detail: "" },
    { id: "snapshots", requiresRoot: true, enabled: false, status: "idle", detail: "" },
    { id: "trim_health", requiresRoot: true, enabled: true, status: "idle", detail: "" }
  ]
}

function parseStatsLine(line) {
  var raw = String(line || "")
  var sep = raw.indexOf("=")
  if (sep <= 0) return null
  return {
    key: raw.slice(0, sep).trim(),
    val: raw.slice(sep + 1).trim()
  }
}

function buildStatsScript() {
  return [
    'echo "OMARCHY_VERSION=$(omarchy-version 2>/dev/null || echo Omarchy)"',
    'echo "KERNEL=$(uname -r)"',
    'official=$(checkupdates 2>/dev/null | wc -l || echo 0)',
    'aur=$(yay -Qua 2>/dev/null | wc -l || echo 0)',
    'echo "UPDATES=$((official + aur))"',
    'cache_bytes=0',
    'for p in \\',
    '  "$HOME/.cache/google-chrome/Default/Cache" \\',
    '  "$HOME/.cache/google-chrome/Default/Code Cache" \\',
    '  "$HOME/.cache/google-chrome-headless" \\',
    '  "$HOME/.cache/tracker3" \\',
    '  "$HOME/.cache/omarchy/image-selector" \\',
    '  "$HOME/.cache/yay" \\',
    '  "$HOME/.cache/mise" \\',
    '  "$HOME/.cache/thumbnails" \\',
    '  "$HOME/.cache/pip" \\',
    '  "/var/cache/pacman/pkg"; do',
    '  if [ -d "$p" ]; then',
    '    sz=$(du -sb "$p" 2>/dev/null | awk \'{print $1}\')',
    '    cache_bytes=$((cache_bytes + ${sz:-0}))',
    '  fi',
    'done',
    'echo "CACHE_BYTES=$cache_bytes"',
    'failed_sys=$(systemctl --failed --no-legend --no-pager 2>/dev/null | wc -l || echo 0)',
    'failed_usr=$(systemctl --user --failed --no-legend --no-pager 2>/dev/null | wc -l || echo 0)',
    'echo "FAILED_UNITS=$((failed_sys + failed_usr))"',
    'orphans=$(pacman -Qdtq 2>/dev/null | wc -l || echo 0)',
    'echo "ORPHANS=$orphans"',
    'read -r r_total r_used r_avail < <(df -B1 --output=size,used,avail / 2>/dev/null | tail -n 1)',
    'echo "ROOT_TOTAL=${r_total:-0}"',
    'echo "ROOT_USED=${r_used:-0}"',
    'echo "ROOT_AVAIL=${r_avail:-0}"',
    'if [ -d /boot ]; then',
    '  read -r b_total b_used < <(df -B1 --output=size,used /boot 2>/dev/null | tail -n 1)',
    '  echo "BOOT_TOTAL=${b_total:-0}"',
    '  echo "BOOT_USED=${b_used:-0}"',
    'fi'
  ].join("\n")
}

function buildUserScript(taskIds) {
  var parts = ["set -u"]
  if (taskIds.indexOf("user_cache") !== -1) {
    parts.push([
      'echo "@@STEP:user_cache:START"',
      'rm -rf "$HOME/.cache/google-chrome/Default/Cache"/* \\',
      '       "$HOME/.cache/google-chrome/Default/Code Cache"/* \\',
      '       "$HOME/.cache/google-chrome-headless"/* 2>/dev/null || true',
      'if command -v omarchy-restart-browser >/dev/null 2>&1; then',
      '  chrome_windows=0',
      '  if command -v hyprctl >/dev/null 2>&1; then',
      '    chrome_windows=$(hyprctl clients -j 2>/dev/null | grep -ic \'"class": *"google-chrome\' || true)',
      '  fi',
      '  if [ "${chrome_windows:-0}" -eq 0 ]; then',
      '    omarchy-restart-browser --quiet 2>/dev/null || true',
      '  fi',
      'fi',
      'rm -rf "$HOME/.cache/tracker3"/* \\',
      '       "$HOME/.cache/omarchy/image-selector"/* \\',
      '       "$HOME/.cache/thumbnails"/* \\',
      '       "$HOME/.cache/pip"/* 2>/dev/null || true',
      'if [ -d "$HOME/.cache/omarchy" ]; then',
      '  find "$HOME/.cache/omarchy" -maxdepth 1 -type f -name \'keybindings.*\' ! -name \'*.records\' -delete 2>/dev/null || true',
      'fi',
      'if [ -d "$HOME/.cache/yay" ]; then',
      '  find "$HOME/.cache/yay" -mindepth 1 -maxdepth 1 -type d -exec rm -rf {} + 2>/dev/null || true',
      'fi',
      'if command -v mise >/dev/null 2>&1; then',
      '  mise cache clear 2>&1 || true',
      '  mapfile -t omarchy_tools < <(mise ls --installed 2>/dev/null | awk \'/omarchy-tools\\.toml/ {print $1}\' | sort -u)',
      '  if [ "${#omarchy_tools[@]}" -gt 0 ]; then',
      '    mise prune -y "${omarchy_tools[@]}" 2>&1 || true',
      '  fi',
      'fi',
      'echo "@@STEP:user_cache:DONE:Caches cleared"'
    ].join("\n"))
  }
  if (taskIds.indexOf("mise_update") !== -1) {
    parts.push([
      'echo "@@STEP:mise_update:START"',
      'if command -v omarchy-update-mise >/dev/null 2>&1; then',
      '  if omarchy-update-mise 2>&1; then',
      '    echo "@@STEP:mise_update:DONE:Tools up to date"',
      '  else',
      '    echo "@@STEP:mise_update:WARN:Some tools failed to update"',
      '  fi',
      'elif command -v mise >/dev/null 2>&1; then',
      '  if MISE_MINIMUM_RELEASE_AGE=0 mise up 2>&1; then',
      '    echo "@@STEP:mise_update:DONE:Tools up to date"',
      '  else',
      '    echo "@@STEP:mise_update:WARN:Some tools failed to update"',
      '  fi',
      'else',
      '  echo "@@STEP:mise_update:DONE:mise not installed"',
      'fi'
    ].join("\n"))
  }
  return parts.join("\n")
}

function buildRootScript(taskIds) {
  var parts = ["set -u"]
  if (taskIds.indexOf("sys_update") !== -1) {
    parts.push([
      'echo "@@STEP:sys_update:START"',
      'if command -v snapper >/dev/null 2>&1; then',
      '  if snapper --csvout list-configs 2>/dev/null | awk -F, \'NR>1 {print $1}\' | grep -qx \'root\'; then',
      '    desc="$(/usr/share/omarchy/bin/omarchy-version 2>/dev/null || echo systemop)"',
      '    new_snap="$(snapper -c root create -c number -d "$desc" -p 2>&1 || true)"',
      '    [ -n "$new_snap" ] && echo "Created pre-update snapshot #$new_snap ($desc)"',
      '  fi',
      'fi',
      'keyrings=(archlinux-keyring)',
      'if pacman -Qq omarchy-keyring >/dev/null 2>&1; then',
      '  keyrings=(omarchy-keyring archlinux-keyring)',
      'fi',
      'pacman -Sy --needed --noconfirm "${keyrings[@]}" 2>&1 || true',
      'scope=()',
      'if [ -d /run/systemd/system ] && [ ! -L /run/systemd/system ] && command -v systemd-run >/dev/null 2>&1; then',
      '  scope=(systemd-run --scope --quiet --collect)',
      'fi',
      'if env OMARCHY_UPDATE_PACMAN=1 "${scope[@]}" pacman -Syu --noconfirm --overwrite \'/usr/share/omarchy/*\' 2>&1; then',
      '  mapfile -t orphans < <(pacman -Qdtq 2>/dev/null || true)',
      '  orphan_note=""',
      '  if [ "${#orphans[@]}" -gt 0 ]; then',
      '    echo "Removing orphan packages: ${orphans[*]}"',
      '    if pacman -Rns --noconfirm "${orphans[@]}" 2>&1; then',
      '      orphan_note=" · ${#orphans[@]} orphan(s) removed"',
      '    fi',
      '  fi',
      '  if command -v fwupdmgr >/dev/null 2>&1; then',
      '    fwupdmgr refresh --force 2>&1 || true',
      '    fwupdmgr get-updates --no-unreported-check 2>&1 || true',
      '  fi',
      '  echo "@@STEP:sys_update:DONE:System up to date${orphan_note}"',
      'else',
      '  echo "@@STEP:sys_update:ERROR:pacman upgrade failed"',
      'fi'
    ].join("\n"))
  }
  if (taskIds.indexOf("pkg_journal") !== -1) {
    parts.push([
      'echo "@@STEP:pkg_journal:START"',
      'if command -v paccache >/dev/null 2>&1; then',
      '  paccache -rk0 2>&1 || true',
      '  paccache -ruk0 2>&1 || true',
      'fi',
      'if [ -d /var/cache/pacman/pkg ]; then',
      '  find /var/cache/pacman/pkg -maxdepth 1 -type d -name \'download-*\' -exec rm -rf {} + 2>/dev/null || true',
      'fi',
      'journalctl --vacuum-time=7d --vacuum-size=50M 2>&1 || true',
      'echo "@@STEP:pkg_journal:DONE:Cache & journal cleared"'
    ].join("\n"))
  }
  if (taskIds.indexOf("snapshots") !== -1) {
    parts.push([
      'echo "@@STEP:snapshots:START"',
      'if command -v snapper >/dev/null 2>&1; then',
      '  deleted_total=0',
      '  kept_label=""',
      '  booted_snap="$(sed -n \'s#.*rootflags=[^ ]*subvol=[^ ,]*/\\.snapshots/\\([0-9]*\\)/snapshot.*#\\1#p\' /proc/cmdline 2>/dev/null || true)"',
      '  mapfile -t CONFIGS < <(snapper --csvout list-configs 2>/dev/null | awk -F, \'NR>1 {print $1}\')',
      '  for cfg in "${CONFIGS[@]}"; do',
      '    mapfile -t IDS < <(snapper --csvout -c "$cfg" list --columns number 2>/dev/null | awk -F, \'NR>1 && $1 ~ /^[0-9]+$/ && ($1+0) > 0 {print $1}\' | sort -n)',
      '    count=${#IDS[@]}',
      '    if [ "$count" -gt 1 ]; then',
      '      latest="${IDS[$((count-1))]}"',
      '      to_delete=()',
      '      for id in "${IDS[@]:0:$((count-1))}"; do',
      '        if [ "$id" != "$latest" ] && [ "$id" != "$booted_snap" ] && [ "$id" != "0" ]; then',
      '          to_delete+=("$id")',
      '        fi',
      '      done',
      '      if [ "${#to_delete[@]}" -gt 0 ]; then',
      '        echo "Config $cfg: keeping #$latest, deleting ${to_delete[*]}"',
      '        snapper -c "$cfg" delete --sync "${to_delete[@]}" 2>&1 || true',
      '        deleted_total=$((deleted_total + ${#to_delete[@]}))',
      '      fi',
      '      kept_label="#$latest"',
      '    elif [ "$count" -eq 1 ]; then',
      '      kept_label="#${IDS[0]}"',
      '    fi',
      '  done',
      '  if command -v limine-snapper-sync >/dev/null 2>&1; then',
      '    limine-snapper-sync 2>&1 || true',
      '  fi',
      '  if [ "$deleted_total" -gt 0 ]; then',
      '    echo "@@STEP:snapshots:DONE:Deleted $deleted_total, kept $kept_label"',
      '  elif [ -n "$kept_label" ]; then',
      '    echo "@@STEP:snapshots:DONE:Already clean (kept $kept_label)"',
      '  else',
      '    echo "@@STEP:snapshots:DONE:No snapshots found"',
      '  fi',
      'else',
      '  echo "@@STEP:snapshots:WARN:snapper not installed"',
      'fi'
    ].join("\n"))
  }
  if (taskIds.indexOf("trim_health") !== -1) {
    parts.push([
      'echo "@@STEP:trim_health:START"',
      'if command -v fstrim >/dev/null 2>&1; then',
      '  fstrim -av 2>&1 || true',
      'fi',
      'warnings=()',
      'if command -v btrfs >/dev/null 2>&1 && findmnt -n -o FSTYPE / 2>/dev/null | grep -qx \'btrfs\'; then',
      '  btrfs_out="$(btrfs device stats / 2>&1 || true)"',
      '  echo "$btrfs_out"',
      '  if echo "$btrfs_out" | awk \'{if ($NF+0 > 0) bad=1} END {exit !bad}\'; then',
      '    warnings+=("Btrfs I/O errors")',
      '  fi',
      'fi',
      'if ! pacman -Dk 2>&1; then',
      '  warnings+=("pacman DB errors")',
      'fi',
      'failed=$(systemctl --failed --no-legend --no-pager 2>/dev/null | wc -l || echo 0)',
      'if [ "$failed" -gt 0 ]; then',
      '  warnings+=("$failed failed unit(s)")',
      'fi',
      'if [ "${#warnings[@]}" -eq 0 ]; then',
      '  echo "@@STEP:trim_health:DONE:TRIM, Btrfs, DB & services OK"',
      'else',
      '  IFS=\', \'; echo "@@STEP:trim_health:WARN:${warnings[*]}"',
      'fi'
    ].join("\n"))
  }
  return parts.join("\n")
}

function buildRootWrapperCommand(rootScript, reasonText) {
  var safeReason = sanitizePlainText(reasonText || "SystemOP needs administrator access to run system maintenance")
    .replace(/'/g, "")
  return [
    'set -u',
    'tmp=$(mktemp /tmp/systemop-plugin-XXXXXX.sh)',
    'cleanup() { rm -f "$tmp"; }',
    'trap cleanup EXIT',
    "cat > \"$tmp\" <<'SYSTEMOP_ROOT_EOF'",
    rootScript,
    'SYSTEMOP_ROOT_EOF',
    'if command -v omarchy-shell >/dev/null 2>&1; then',
    '  omarchy-shell -q omarchy.polkit expect "/bin/bash $tmp" \'' + safeReason + '\' >/dev/null 2>&1 || true',
    'fi',
    'pkexec /bin/bash "$tmp"'
  ].join("\n")
}

function buildPostUpdateScript() {
  return [
    'set -u',
    'unset GOROOT GOBIN',
    'if command -v yay >/dev/null 2>&1 && pacman -Qem >/dev/null 2>&1; then',
    '  if yay -Qua >/dev/null 2>&1; then',
    '    echo "Updating AUR packages..."',
    '    yay -Sua --noconfirm --cleanafter --sudo pkexec --ignore gcc14,gcc14-libs 2>&1 || true',
    '  fi',
    'fi',
    'if command -v omarchy-migrate >/dev/null 2>&1; then',
    '  if omarchy-migrate --pending >/dev/null 2>&1; then',
    '    echo "Running pending Omarchy migrations..."',
    '    omarchy-migrate 2>&1 || true',
    '  fi',
    'fi',
    'if command -v omarchy-shell >/dev/null 2>&1; then',
    '  omarchy-shell -q omarchy.system-update clear 2>/dev/null || true',
    'fi',
    'running_kernel="$(uname -r)"',
    'if [ ! -f "/usr/lib/modules/$running_kernel/modules.builtin" ] || [ -f "$HOME/.local/state/omarchy/reboot-required" ]; then',
    '  echo "@@REBOOT_REQUIRED"',
    'fi'
  ].join("\n")
}
