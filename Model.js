.pragma library

var SNAPSHOT_PREVIEW_HELPER = "/usr/lib/systemop/systemop-snapshot-preview"
var MAINTENANCE_HELPER = "/usr/lib/systemop/systemop-maintenance"
var HELPER_API_VERSION = "4"

function trustedHelperCheckSnippet() {
  return [
    'is_trusted_helper() {',
    '  local p="$1"',
    '  local dir',
    '  dir="$(dirname "$p")"',
    '  [ -d "$dir" ] && [ ! -L "$dir" ] || return 1',
    '  [ -f "$p" ] && [ ! -L "$p" ] && [ -x "$p" ] || return 1',
    '  local d_uid f_uid d_perm f_perm',
    '  d_uid="$(stat -c \'%u\' "$dir" 2>/dev/null || echo 1)"',
    '  f_uid="$(stat -c \'%u\' "$p" 2>/dev/null || echo 1)"',
    '  [ "$d_uid" = "0" ] && [ "$f_uid" = "0" ] || return 1',
    '  d_perm=$((8#$(stat -c \'%a\' "$dir" 2>/dev/null || echo 777)))',
    '  f_perm=$((8#$(stat -c \'%a\' "$p" 2>/dev/null || echo 777)))',
    '  [ $((d_perm & 022)) -eq 0 ] && [ $((f_perm & 022)) -eq 0 ] || return 1',
    '  return 0',
    '}',
    'is_compatible_helper() {',
    '  local p="$1"',
    '  local expected="$2"',
    '  is_trusted_helper "$p" || return 1',
    '  [ -r "$p" ] || return 1',
    '  local ver',
    '  ver="$(awk \'NR<=20 && /^# SYSTEMOP_HELPER_API=[0-9]+$/ { sub(/^# SYSTEMOP_HELPER_API=/, ""); print; exit }\' "$p" 2>/dev/null || true)"',
    '  [ -n "$ver" ] && [ "$ver" = "$expected" ] || return 1',
    '  return 0',
    '}'
  ].join("\n")
}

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

function sanitizeSnapperConfigs(configs) {
  var out = []
  var seen = {}
  if (!configs || !configs.length) return out
  for (var i = 0; i < configs.length; i++) {
    var name = String(configs[i] || "").trim()
    if (/^[A-Za-z0-9._-]+$/.test(name) && !seen[name]) {
      seen[name] = true
      out.push(name)
    }
  }
  return out
}

function sanitizeApprovedSnapshotPlan(entries) {
  var out = []
  var seenCfg = {}
  if (!entries || !entries.length) return out
  for (var i = 0; i < entries.length; i++) {
    var e = entries[i]
    if (!e || e.mode !== "readable") continue
    var cfg = String(e.config || "").trim()
    if (!/^[A-Za-z0-9._-]+$/.test(cfg) || seenCfg[cfg]) continue
    seenCfg[cfg] = true
    var idList = []
    var seenId = {}
    var rawIds = e.deleteIds || []
    for (var j = 0; j < rawIds.length; j++) {
      var idStr = String(rawIds[j] || "").trim()
      if (/^[0-9]+$/.test(idStr) && parseInt(idStr, 10) > 0 && !seenId[idStr]) {
        seenId[idStr] = true
        idList.push(idStr)
      }
    }
    idList.sort(function(a, b) { return parseInt(a, 10) - parseInt(b, 10) })
    out.push({ config: cfg, deleteIds: idList })
  }
  return out
}

function parseSnapperConfigs(raw) {
  var out = []
  var seen = {}
  var text = String(raw || "").trim()
  if (text === "") return out
  var entries = text.split(";")
  for (var i = 0; i < entries.length; i++) {
    var entry = entries[i].trim()
    if (entry === "") continue
    var sep = entry.indexOf(":")
    var name = (sep >= 0 ? entry.slice(0, sep) : entry).trim()
    var subvol = sep >= 0 ? entry.slice(sep + 1).trim() : ""
    if (/^[A-Za-z0-9._-]+$/.test(name) && !seen[name]) {
      seen[name] = true
      out.push({ name: name, subvolume: sanitizePlainText(subvol) })
    }
  }
  return out
}

function parseSnapshotPlanLine(line) {
  var raw = String(line || "").trim()
  if (raw.indexOf("PLAN_CFG=") !== 0) return null
  var parts = raw.slice("PLAN_CFG=".length).split("|")
  if (parts.length < 2) return null
  var cfg = parts[0].trim()
  var mode = parts[1].trim()
  if (!/^[A-Za-z0-9._-]+$/.test(cfg)) return null
  if (mode === "readable") {
    var delRaw = parts.length > 2 ? parts[2].trim() : ""
    var delIds = delRaw !== "" ? delRaw.split(",").filter(function(x) { return /^[0-9]+$/.test(x) }) : []
    return {
      config: cfg,
      mode: "readable",
      deleteIds: delIds,
      preserveCount: parseInt(parts[3] || "0", 10) || 0,
      manualCount: parseInt(parts[4] || "0", 10) || 0,
      latestAuto: parts[5] ? parts[5].trim() : "",
      subvolume: parts[6] ? sanitizePlainText(parts[6].trim()) : ""
    }
  }
  if (mode === "error") {
    return {
      config: cfg,
      mode: "error",
      deleteIds: [],
      preserveCount: 0,
      manualCount: 0,
      latestAuto: "",
      subvolume: parts[2] ? sanitizePlainText(parts[2].trim()) : "",
      errorReason: parts[3] ? sanitizePlainText(parts[3].trim()) : ""
    }
  }
  return {
    config: cfg,
    mode: mode,
    deleteIds: [],
    preserveCount: 0,
    manualCount: 0,
    latestAuto: "",
    subvolume: parts[2] ? sanitizePlainText(parts[2].trim()) : "",
    numberLimit: parts[3] ? sanitizePlainText(parts[3].trim()) : ""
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
    'fi',
    'if command -v snapper >/dev/null 2>&1; then',
    '  snap_cfgs="$(snapper --csvout list-configs 2>/dev/null | awk -F, \'NR>1 {gsub(/"/, "", $1); gsub(/"/, "", $2); if ($1 ~ /^[A-Za-z0-9._-]+$/) print $1 ":" $2}\' | paste -sd \';\' -)"',
    '  echo "SNAPPER_CONFIGS=${snap_cfgs}"',
    'else',
    '  echo "SNAPPER_CONFIGS="',
    'fi'
  ].join("\n")
}

function snapshotSafetyHelpersSnippet() {
  return [
    'trim_csv_field() {',
    '  local v="${1:-}"',
    '  v="${v//\\"/}"',
    '  v="${v#"${v%%[![:space:]]*}"}"',
    '  v="${v%"${v##*[![:space:]]}"}"',
    '  printf "%s" "$v"',
    '}',
    'extract_snapshot_id() {',
    '  local text="$1"',
    '  local -a ids=()',
    '  local match id first',
    '  while [[ "$text" =~ (^|[[:space:],/=])\\.snapshots/([0-9]+)/snapshot([[:space:],/]|$) ]]; do',
    '    match="${BASH_REMATCH[0]}"',
    '    id="${BASH_REMATCH[2]}"',
    '    ids+=("$id")',
    '    text="${text#*"$match"}"',
    '  done',
    '  if [ "${#ids[@]}" -eq 0 ]; then return 1; fi',
    '  first="${ids[0]}"',
    '  for id in "${ids[@]}"; do [ "$id" = "$first" ] || return 2; done',
    '  printf "%s" "$first"',
    '  return 0',
    '}',
    'inspect_mount_snapshot() {',
    '  local target="$1"',
    '  local fsroot="" mnt_opts="" fs_snap="" opt_snap="" rc=0',
    '  MOUNT_SNAP_STATE="unknown"',
    '  MOUNT_SNAP_ID=""',
    '  command -v findmnt >/dev/null 2>&1 || return 0',
    '  if ! fsroot="$(findmnt -n -o FSROOT --target "$target" 2>/dev/null)" || [ -z "$fsroot" ]; then return 0; fi',
    '  if ! mnt_opts="$(findmnt -n -o OPTIONS --target "$target" 2>/dev/null)" || [ -z "$mnt_opts" ]; then return 0; fi',
    '  if [[ "$fsroot" == *".snapshots"* ]]; then',
    '    if fs_snap="$(extract_snapshot_id "$fsroot")"; then :; else rc=$?; [ "$rc" -ne 0 ] && return 0; fi',
    '  fi',
    '  if [[ "$mnt_opts" == *".snapshots"* ]]; then',
    '    if opt_snap="$(extract_snapshot_id "$mnt_opts")"; then :; else rc=$?; [ "$rc" -ne 0 ] && return 0; fi',
    '  fi',
    '  if [ -n "$fs_snap" ] && [ -n "$opt_snap" ] && [ "$fs_snap" != "$opt_snap" ]; then return 0; fi',
    '  if [ -n "$fs_snap" ]; then MOUNT_SNAP_ID="$fs_snap"; MOUNT_SNAP_STATE="snapshot"',
    '  elif [ -n "$opt_snap" ]; then MOUNT_SNAP_ID="$opt_snap"; MOUNT_SNAP_STATE="snapshot"',
    '  else MOUNT_SNAP_STATE="normal"; fi',
    '}',
    'detect_booted_snapshot() {',
    '  local cmdline="" cmd_snap="" rc=0',
    '  BOOT_STATE="unknown"',
    '  BOOTED_SNAP=""',
    '  if [ ! -r /proc/cmdline ]; then return 0; fi',
    '  if ! cmdline="$(cat /proc/cmdline 2>/dev/null)" || [ -z "$cmdline" ]; then return 0; fi',
    '  inspect_mount_snapshot "/"',
    '  if [ "$MOUNT_SNAP_STATE" = "unknown" ]; then return 0; fi',
    '  if [[ "$cmdline" == *".snapshots"* ]]; then',
    '    if cmd_snap="$(extract_snapshot_id "$cmdline")"; then :; else rc=$?; [ "$rc" -ne 0 ] && return 0; fi',
    '  fi',
    '  if [ -n "$cmd_snap" ] && [ -n "$MOUNT_SNAP_ID" ] && [ "$cmd_snap" != "$MOUNT_SNAP_ID" ]; then return 0; fi',
    '  if [ -n "$cmd_snap" ]; then BOOTED_SNAP="$cmd_snap"; BOOT_STATE="snapshot"',
    '  elif [ -n "$MOUNT_SNAP_ID" ]; then BOOTED_SNAP="$MOUNT_SNAP_ID"; BOOT_STATE="snapshot"',
    '  else BOOT_STATE="normal"; fi',
    '}',
    'lookup_config_subvol() {',
    '  local target_cfg="$1"',
    '  local configs_csv="$2"',
    '  local header="" raw_cfg="" raw_subvol="" c_name="" s_val=""',
    '  header="$(printf "%s\\n" "$configs_csv" | head -n 1 | tr -d \'\\"[:space:]\' | tr \'[:upper:]\' \'[:lower:]\')"',
    '  [[ "$header" == config,subvolume* ]] || return 2',
    '  while IFS=, read -r raw_cfg raw_subvol _; do',
    '    c_name="$(trim_csv_field "$raw_cfg")"',
    '    if [ -z "$c_name" ]; then',
    '      [ -n "$(trim_csv_field "${raw_subvol:-}")" ] && return 2',
    '      continue',
    '    fi',
    '    if [ "$c_name" = "$target_cfg" ]; then',
    '      s_val="$(trim_csv_field "${raw_subvol:-}")"',
    '      [ -n "$s_val" ] && [[ "$s_val" == /* ]] || return 2',
    '      while [ "$s_val" != "/" ] && [[ "$s_val" == */ ]]; do s_val="${s_val%/}"; done',
    '      printf "%s" "$s_val"',
    '      return 0',
    '    fi',
    '  done < <(printf "%s\\n" "$configs_csv" | tail -n +2)',
    '  return 1',
    '}'
  ].join("\n")
}

function buildSnapshotPlanScript(selectedConfigs) {
  var safeConfigs = sanitizeSnapperConfigs(selectedConfigs)
  var quoted = safeConfigs.map(function(c) { return "'" + c + "'" }).join(" ")
  return [
    'set -u',
    'SELECTED_CONFIGS=(' + quoted + ')',
    'if ! command -v snapper >/dev/null 2>&1; then',
    '  echo "PLAN_ERROR=snapper_missing"',
    '  exit 0',
    'fi',
    snapshotSafetyHelpersSnippet(),
    'list_configs_out=""',
    'list_configs_ok=0',
    'if list_configs_out="$(snapper --csvout list-configs 2>/dev/null)"; then list_configs_ok=1; fi',
    'detect_booted_snapshot',
    'for cfg in "${SELECTED_CONFIGS[@]}"; do',
    '  num_limit=""',
    '  if [ -r "/etc/snapper/configs/$cfg" ]; then',
    '    num_limit="$(awk -F= \'/^NUMBER_LIMIT=/{gsub(/"/, "", $2); print $2; exit}\' "/etc/snapper/configs/$cfg" 2>/dev/null || true)"',
    '  fi',
    '  if [ "$list_configs_ok" -ne 1 ]; then',
    '    echo "PLAN_CFG=${cfg}|requires_root||${num_limit}"',
    '    continue',
    '  fi',
    '  if ! subvol="$(lookup_config_subvol "$cfg" "$list_configs_out")"; then',
    '    echo "PLAN_CFG=${cfg}|error||unknown_subvol"',
    '    continue',
    '  fi',
    '  if [ "$subvol" = "/" ] && [ "$BOOT_STATE" = "unknown" ]; then',
    '    echo "PLAN_CFG=${cfg}|requires_root|${subvol}|${num_limit}"',
    '    continue',
    '  fi',
    '  cfg_snap=""',
    '  if [ "$subvol" != "/" ]; then',
    '    inspect_mount_snapshot "$subvol"',
    '    if [ "$MOUNT_SNAP_STATE" = "unknown" ]; then',
    '      echo "PLAN_CFG=${cfg}|requires_root|${subvol}|${num_limit}"',
    '      continue',
    '    fi',
    '    cfg_snap="$MOUNT_SNAP_ID"',
    '  fi',
    '  if out="$(snapper --csvout -c "$cfg" list --columns number,active,default,cleanup,userdata 2>/dev/null)"; then',
    '    header="$(printf "%s\\n" "$out" | head -n 1 | tr -d \'\\"[:space:]\' | tr \'[:upper:]\' \'[:lower:]\')"',
    '    if [ "$header" != "number,active,default,cleanup,userdata" ]; then',
    '      echo "PLAN_CFG=${cfg}|error|${subvol}|list_failed"',
    '      continue',
    '    fi',
    '    auto_ids=()',
    '    manual_count=0',
    '    protected_count=0',
    '    while IFS=, read -r raw_id raw_active raw_default raw_cleanup raw_userdata; do',
    '      id="$(trim_csv_field "$raw_id")"',
    '      [[ "$id" =~ ^[0-9]+$ ]] && [ "$id" -gt 0 ] || continue',
    '      active="$(trim_csv_field "${raw_active:-}" | tr \'[:upper:]\' \'[:lower:]\')"',
    '      is_default="$(trim_csv_field "${raw_default:-}" | tr \'[:upper:]\' \'[:lower:]\')"',
    '      cleanup="$(trim_csv_field "${raw_cleanup:-}")"',
    '      userdata="${raw_userdata:-}"',
    '      if [ "$active" = "yes" ] || [ "$active" = "true" ] || [ "$active" = "1" ] ||',
    '         [ "$is_default" = "yes" ] || [ "$is_default" = "true" ] || [ "$is_default" = "1" ]; then',
    '        protected_count=$((protected_count + 1))',
    '        continue',
    '      fi',
    '      if [ "$subvol" = "/" ] && [ "$BOOT_STATE" = "snapshot" ] && [ "$id" = "$BOOTED_SNAP" ]; then',
    '        protected_count=$((protected_count + 1))',
    '        continue',
    '      fi',
    '      if [ -n "$cfg_snap" ] && [ "$id" = "$cfg_snap" ]; then',
    '        protected_count=$((protected_count + 1))',
    '        continue',
    '      fi',
    '      if [ "$cleanup" != "number" ] && [ "$cleanup" != "timeline" ]; then',
    '        manual_count=$((manual_count + 1))',
    '        continue',
    '      fi',
    '      cleaned_ud="${userdata//\\"/}"',
    '      if [[ ",${cleaned_ud}," =~ ,[[:space:]]*important=yes[[:space:]]*, ]]; then',
    '        manual_count=$((manual_count + 1))',
    '        continue',
    '      fi',
    '      auto_ids+=("$id")',
    '    done < <(printf "%s\\n" "$out" | tail -n +2)',
    '    if [ "${#auto_ids[@]}" -gt 0 ]; then',
    '      mapfile -t auto_ids < <(printf "%s\\n" "${auto_ids[@]}" | sort -n)',
    '    fi',
    '    count=${#auto_ids[@]}',
    '    latest_auto=""',
    '    del_csv=""',
    '    preserved=$((manual_count + protected_count))',
    '    if [ "$count" -ge 1 ]; then',
    '      latest_auto="${auto_ids[$((count-1))]}"',
    '      preserved=$((preserved + 1))',
    '    fi',
    '    if [ "$count" -gt 1 ]; then',
    '      del_csv="$(IFS=,; echo "${auto_ids[*]:0:$((count-1))}")"',
    '    fi',
    '    echo "PLAN_CFG=${cfg}|readable|${del_csv}|${preserved}|${manual_count}|${latest_auto}|${subvol}"',
    '  else',
    '    echo "PLAN_CFG=${cfg}|requires_root|${subvol}|${num_limit}"',
    '  fi',
    'done'
  ].join("\n")
}

function buildPrivilegedSnapshotPlanCommand(selectedConfigs, reasonText) {
  var safeConfigs = sanitizeSnapperConfigs(selectedConfigs)
  var quoted = safeConfigs.map(function(c) { return "'" + c + "'" }).join(" ")
  var safeReason = sanitizePlainText(reasonText || "SystemOP needs read-only administrator access to preview Snapper snapshots")
    .replace(/'/g, "")
  return [
    'set -u',
    trustedHelperCheckSnippet(),
    'SELECTED_CONFIGS=(' + quoted + ')',
    'if [ "${#SELECTED_CONFIGS[@]}" -eq 0 ]; then exit 0; fi',
    'if [ -e "' + SNAPSHOT_PREVIEW_HELPER + '" ] || [ -L "' + SNAPSHOT_PREVIEW_HELPER + '" ]; then',
    '  if ! is_compatible_helper "' + SNAPSHOT_PREVIEW_HELPER + '" "' + HELPER_API_VERSION + '"; then',
    '    echo "PLAN_ERROR=helper_outdated"',
    '    exit 0',
    '  fi',
    '  if command -v omarchy-shell >/dev/null 2>&1; then',
    '    omarchy-shell -q omarchy.polkit expect "' + SNAPSHOT_PREVIEW_HELPER + ' ${SELECTED_CONFIGS[*]}" \'' + safeReason + '\' >/dev/null 2>&1 || true',
    '  fi',
    '  exec pkexec "' + SNAPSHOT_PREVIEW_HELPER + '" "${SELECTED_CONFIGS[@]}"',
    'fi',
    '# Standalone fallback: invoke trusted root-owned /usr/bin/snapper directly (strictly read-only)',
    'if ! is_trusted_helper "/usr/bin/snapper"; then',
    '  echo "PLAN_ERROR=snapper_missing"',
    '  exit 0',
    'fi',
    snapshotSafetyHelpersSnippet(),
    'list_configs_out=""',
    'list_configs_ok=0',
    'if list_configs_out="$(/usr/bin/snapper --csvout list-configs 2>/dev/null)"; then list_configs_ok=1; fi',
    'detect_booted_snapshot',
    'for cfg in "${SELECTED_CONFIGS[@]}"; do',
    '  if [ "$list_configs_ok" -ne 1 ]; then',
    '    echo "PLAN_CFG=${cfg}|error||unknown_subvol"',
    '    continue',
    '  fi',
    '  if ! subvol="$(lookup_config_subvol "$cfg" "$list_configs_out")"; then',
    '    echo "PLAN_CFG=${cfg}|error||unknown_subvol"',
    '    continue',
    '  fi',
    '  if [ "$subvol" = "/" ] && [ "$BOOT_STATE" = "unknown" ]; then',
    '    echo "PLAN_CFG=${cfg}|error|${subvol}|boot_state_unknown"',
    '    continue',
    '  fi',
    '  cfg_snap=""',
    '  if [ "$subvol" != "/" ]; then',
    '    inspect_mount_snapshot "$subvol"',
    '    if [ "$MOUNT_SNAP_STATE" = "unknown" ]; then',
    '      echo "PLAN_CFG=${cfg}|error|${subvol}|boot_state_unknown"',
    '      continue',
    '    fi',
    '    cfg_snap="$MOUNT_SNAP_ID"',
    '  fi',
    '  if command -v omarchy-shell >/dev/null 2>&1; then',
    '    omarchy-shell -q omarchy.polkit expect "/usr/bin/snapper --csvout -c $cfg list --columns number,active,default,cleanup,userdata" \'' + safeReason + '\' >/dev/null 2>&1 || true',
    '  fi',
    '  out="$(pkexec /usr/bin/snapper --csvout -c "$cfg" list --columns number,active,default,cleanup,userdata)"',
    '  rc=$?',
    '  if [ "$rc" -eq 126 ] || [ "$rc" -eq 127 ]; then exit "$rc"; fi',
    '  if [ "$rc" -ne 0 ]; then',
    '    echo "PLAN_CFG=${cfg}|requires_root|${subvol}"',
    '    continue',
    '  fi',
    '  header="$(printf "%s\\n" "$out" | head -n 1 | tr -d \'\\"[:space:]\' | tr \'[:upper:]\' \'[:lower:]\')"',
    '  if [ "$header" != "number,active,default,cleanup,userdata" ]; then',
    '    echo "PLAN_CFG=${cfg}|error|${subvol}|list_failed"',
    '    continue',
    '  fi',
    '  auto_ids=()',
    '  manual_count=0',
    '  protected_count=0',
    '  while IFS=, read -r raw_id raw_active raw_default raw_cleanup raw_userdata; do',
    '    id="$(trim_csv_field "$raw_id")"',
    '    [[ "$id" =~ ^[0-9]+$ ]] && [ "$id" -gt 0 ] || continue',
    '    active="$(trim_csv_field "${raw_active:-}" | tr \'[:upper:]\' \'[:lower:]\')"',
    '    is_default="$(trim_csv_field "${raw_default:-}" | tr \'[:upper:]\' \'[:lower:]\')"',
    '    cleanup="$(trim_csv_field "${raw_cleanup:-}")"',
    '    userdata="${raw_userdata:-}"',
    '    if [ "$active" = "yes" ] || [ "$active" = "true" ] || [ "$active" = "1" ] ||',
    '       [ "$is_default" = "yes" ] || [ "$is_default" = "true" ] || [ "$is_default" = "1" ]; then',
    '      protected_count=$((protected_count + 1))',
    '      continue',
    '    fi',
    '    if [ "$subvol" = "/" ] && [ "$BOOT_STATE" = "snapshot" ] && [ "$id" = "$BOOTED_SNAP" ]; then',
    '      protected_count=$((protected_count + 1))',
    '      continue',
    '    fi',
    '    if [ -n "$cfg_snap" ] && [ "$id" = "$cfg_snap" ]; then',
    '      protected_count=$((protected_count + 1))',
    '      continue',
    '    fi',
    '    if [ "$cleanup" != "number" ] && [ "$cleanup" != "timeline" ]; then',
    '      manual_count=$((manual_count + 1))',
    '      continue',
    '    fi',
    '    cleaned_ud="${userdata//\\"/}"',
    '    if [[ ",${cleaned_ud}," =~ ,[[:space:]]*important=yes[[:space:]]*, ]]; then',
    '      manual_count=$((manual_count + 1))',
    '      continue',
    '    fi',
    '    auto_ids+=("$id")',
    '  done < <(printf "%s\\n" "$out" | tail -n +2)',
    '  if [ "${#auto_ids[@]}" -gt 0 ]; then',
    '    mapfile -t auto_ids < <(printf "%s\\n" "${auto_ids[@]}" | sort -n)',
    '  fi',
    '  count=${#auto_ids[@]}',
    '  latest_auto=""',
    '  del_csv=""',
    '  preserved=$((manual_count + protected_count))',
    '  if [ "$count" -ge 1 ]; then',
    '    latest_auto="${auto_ids[$((count-1))]}"',
    '    preserved=$((preserved + 1))',
    '  fi',
    '  if [ "$count" -gt 1 ]; then',
    '    del_csv="$(IFS=,; echo "${auto_ids[*]:0:$((count-1))}")"',
    '  fi',
    '  echo "PLAN_CFG=${cfg}|readable|${del_csv}|${preserved}|${manual_count}|${latest_auto}|${subvol}"',
    'done'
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

function buildRootMaintenanceArgs(taskIds, approvedSnapshotPlan) {
  var args = []
  if (taskIds.indexOf("sys_update") !== -1) args.push("--sys-update")
  if (taskIds.indexOf("pkg_journal") !== -1) args.push("--pkg-journal")
  if (taskIds.indexOf("snapshots") !== -1) {
    var approved = sanitizeApprovedSnapshotPlan(approvedSnapshotPlan)
    for (var i = 0; i < approved.length; i++) {
      args.push("--snapshots-plan")
      args.push(approved[i].config + ":" + approved[i].deleteIds.join(","))
    }
  }
  if (taskIds.indexOf("trim_health") !== -1) args.push("--trim-health")
  return args
}

function buildRootMaintenanceCommand(taskIds, options, reasonText) {
  var opts = options || {}
  var args = buildRootMaintenanceArgs(taskIds, opts.approvedSnapshotPlan)
  var quotedArgs = args.map(function(a) { return "'" + String(a).replace(/'/g, "") + "'" }).join(" ")
  var safeReason = sanitizePlainText(reasonText || "SystemOP needs administrator access to run system maintenance")
    .replace(/'/g, "")
  var missingLines = []
  var outdatedLines = []
  for (var i = 0; i < taskIds.length; i++) {
    var tid = String(taskIds[i] || "")
    if (/^[a-z_]+$/.test(tid)) {
      missingLines.push('  echo "@@STEP:' + tid + ':ERROR:Trusted root helper not installed (run bin/install-helpers or install systemop)"')
      outdatedLines.push('  echo "@@STEP:' + tid + ':ERROR:Outdated root helper (re-run bin/install-helpers or update systemop)"')
    }
  }
  var hasSysUpdate = taskIds.indexOf("sys_update") !== -1
  var lines = [
    'set -u',
    trustedHelperCheckSnippet(),
    'if ! is_trusted_helper "' + MAINTENANCE_HELPER + '"; then',
    '  echo "Trusted root-owned helper missing or untrusted: ' + MAINTENANCE_HELPER + '"',
    missingLines.join("\n"),
    '  exit 1',
    'fi',
    'if ! is_compatible_helper "' + MAINTENANCE_HELPER + '" "' + HELPER_API_VERSION + '"; then',
    '  echo "Outdated or incompatible root helper (expected API ' + HELPER_API_VERSION + '): ' + MAINTENANCE_HELPER + '"',
    outdatedLines.join("\n"),
    '  exit 1',
    'fi',
    'ARGS=(' + quotedArgs + ')',
    'if [ "${#ARGS[@]}" -eq 0 ]; then exit 0; fi'
  ]
  if (hasSysUpdate) {
    lines.push(
      'if command -v omarchy-update-lock >/dev/null 2>&1 && ! omarchy-update-lock held 2>/dev/null; then',
      '  if ! omarchy-update-lock run true >/dev/null 2>&1; then',
      '    echo "Another Omarchy update is already running"',
      '    echo "@@STEP:sys_update:ERROR:Another Omarchy update is already running"',
      '    exit 1',
      '  fi',
      '  if command -v omarchy-shell >/dev/null 2>&1; then',
      '    omarchy-shell -q omarchy.polkit expect "' + MAINTENANCE_HELPER + ' ${ARGS[*]}" \'' + safeReason + '\' >/dev/null 2>&1 || true',
      '  fi',
      '  exec omarchy-update-lock run pkexec "' + MAINTENANCE_HELPER + '" "${ARGS[@]}"',
      'fi'
    )
  }
  lines.push(
    'if command -v omarchy-shell >/dev/null 2>&1; then',
    '  omarchy-shell -q omarchy.polkit expect "' + MAINTENANCE_HELPER + ' ${ARGS[*]}" \'' + safeReason + '\' >/dev/null 2>&1 || true',
    'fi',
    'exec pkexec "' + MAINTENANCE_HELPER + '" "${ARGS[@]}"'
  )
  return lines.join("\n")
}

function buildPostUpdateScript(verifyBootReason) {
  var safeReason = sanitizePlainText(
    verifyBootReason || "SystemOP needs administrator access to verify the boot configuration after updates"
  ).replace(/'/g, "")
  return [
    'set -u',
    'unset GOROOT GOBIN',
    trustedHelperCheckSnippet(),
    'post_log="$(mktemp)"',
    'cleanup_post_update() {',
    '  if [ -n "${post_log:-}" ]; then',
    '    rm -f -- "$post_log" 2>/dev/null || true',
    '    post_log=""',
    '  fi',
    '}',
    'trap cleanup_post_update EXIT',
    'is_repo_origin() {',
    '  local validated="$1" packager="$2"',
    '  if [ "$validated" != "None" ]; then return 0; fi',
    '  case "${packager,,}" in',
    '    "omarchy "*|"omarchy<"*|*@omarchy.org\\>|"arch linux"*|*@archlinux.org\\>|*@archlinuxarm.org\\>) return 0 ;;',
    '  esac',
    '  return 1',
    '}',
    'post_ok=1',
    'post_notes=()',
    'ran_post_changes=0',
    'if command -v yay >/dev/null 2>&1; then',
    '  foreign_info="$(COLUMNS=0 LC_ALL=C pacman -Qmi 2>/dev/null || true)"',
    '  if [ -n "$foreign_info" ]; then',
    '    pkg_name=""; pkg_packager=""; pkg_reason=""; pkg_validated=""',
    '    eligible_explicit=(); skipped_repo=()',
    '    record_foreign_pkg() {',
    '      [ -n "$pkg_name" ] || return 0',
    '      if is_repo_origin "$pkg_validated" "$pkg_packager"; then',
    '        skipped_repo+=("$pkg_name")',
    '      elif [ "$pkg_reason" = "Explicitly installed" ]; then',
    '        eligible_explicit+=("$pkg_name")',
    '      fi',
    '      pkg_name=""; pkg_packager=""; pkg_reason=""; pkg_validated=""',
    '    }',
    '    while IFS= read -r line; do',
    '      if [ -z "$line" ]; then',
    '        record_foreign_pkg',
    '      elif [[ "$line" =~ ^(Name|Packager|Install\\ Reason|Validated\\ By)[[:space:]]+:[[:space:]]*(.*)$ ]]; then',
    '        case "${BASH_REMATCH[1]}" in',
    '          Name) record_foreign_pkg; pkg_name="${BASH_REMATCH[2]}" ;;',
    '          Packager) pkg_packager="${BASH_REMATCH[2]}" ;;',
    '          "Install Reason") pkg_reason="${BASH_REMATCH[2]}" ;;',
    '          "Validated By") pkg_validated="${BASH_REMATCH[2]}" ;;',
    '        esac',
    '      fi',
    '    done <<< "$foreign_info"',
    '    record_foreign_pkg',
    '    if [ "${#eligible_explicit[@]}" -gt 0 ]; then',
    '      skipped_list=""',
    '      if [ "${#skipped_repo[@]}" -gt 0 ]; then',
    '        skipped_list="$(IFS=,; printf "%s" "${skipped_repo[*]}")"',
    '        echo "Skipping repo-origin foreign packages for AUR: ${skipped_repo[*]}"',
    '      fi',
    '      if ! command -v omarchy-pkg-aur-accessible >/dev/null 2>&1 || omarchy-pkg-aur-accessible 2>/dev/null; then',
    '        ignore_pkgs="gcc14,gcc14-libs${skipped_list:+,$skipped_list}"',
    '        if yay -Qua --ignore "$ignore_pkgs" >/dev/null 2>&1; then',
    '          ran_post_changes=1',
    '          echo "Updating AUR packages..."',
    '          echo "@@AUTH_START"',
    '          env LC_ALL=C yay -Sua --noconfirm --cleanafter --sudo pkexec --ignore "$ignore_pkgs" 2>&1 | tee -a "$post_log"',
    '          aur_rc="${PIPESTATUS[0]}"',
    '          echo "@@AUTH_END"',
    '          if [ "$aur_rc" -ne 0 ]; then',
    '            echo "AUR upgrade failed"',
    '            post_ok=0',
    '            post_notes+=("AUR upgrade failed")',
    '          fi',
    '        fi',
    '      else',
    '        echo "AUR is currently unavailable — skipping AUR updates"',
    '        post_ok=0',
    '        post_notes+=("AUR unavailable")',
    '      fi',
    '    fi',
    '  fi',
    'fi',
    'if command -v omarchy-migrate >/dev/null 2>&1; then',
    '  if omarchy-migrate --pending >/dev/null 2>&1; then',
    '    ran_post_changes=1',
    '    echo "Running pending Omarchy migrations..."',
    '    omarchy-migrate 2>&1 | tee -a "$post_log"',
    '    mig_rc="${PIPESTATUS[0]}"',
    '    if [ "$mig_rc" -ne 0 ]; then',
    '      echo "Omarchy migrations failed"',
    '      post_ok=0',
    '      post_notes+=("migrations failed")',
    '    fi',
    '  fi',
    'fi',
    'boot_verified=1',
    'if [ "$ran_post_changes" -eq 1 ]; then',
    '  if [ -f "$post_log" ] && grep -Eq \'(^omarchy-boot-(rebuild: pacman install|sync-initcpio: pacman) hook failed|^Boot hook .+ failed \\(|^mkinitcpio failed for kernel )\' "$post_log"; then',
    '    echo "Detected boot hook failure during post-update step"',
    '    boot_verified=0',
    '  fi',
    '  if [ "$boot_verified" -eq 1 ]; then',
    '    if ! is_trusted_helper "' + MAINTENANCE_HELPER + '"; then',
    '      echo "Trusted root-owned helper missing or untrusted: ' + MAINTENANCE_HELPER + '"',
    '      boot_verified=0',
    '    elif ! is_compatible_helper "' + MAINTENANCE_HELPER + '" "' + HELPER_API_VERSION + '"; then',
    '      echo "Outdated or incompatible root helper (expected API ' + HELPER_API_VERSION + '): ' + MAINTENANCE_HELPER + '"',
    '      boot_verified=0',
    '    else',
    '      echo "Verifying final boot state..."',
    '      if command -v omarchy-shell >/dev/null 2>&1; then',
    '        omarchy-shell -q omarchy.polkit expect "' + MAINTENANCE_HELPER + ' --verify-boot" \'' + safeReason + '\' >/dev/null 2>&1 || true',
    '      fi',
    '      echo "@@AUTH_START"',
    '      if ! pkexec "' + MAINTENANCE_HELPER + '" --verify-boot; then',
    '        echo "@@AUTH_END"',
    '        boot_verified=0',
    '      else',
    '        echo "@@AUTH_END"',
    '      fi',
    '    fi',
    '  fi',
    'fi',
    'if [ "$boot_verified" -ne 1 ]; then',
    '  echo "@@STEP:sys_update:ERROR:Boot verification failed — do not reboot"',
    '  exit 1',
    'fi',
    'if [ "$post_ok" -eq 1 ]; then',
    '  if command -v omarchy-shell >/dev/null 2>&1; then',
    '    omarchy-shell -q omarchy.system-update clear 2>/dev/null || true',
    '  fi',
    'else',
    '  IFS=", "; echo "@@STEP:sys_update:WARN:System updated; ${post_notes[*]}"',
    'fi',
    'running_kernel="$(uname -r)"',
    'reboot_needed=0',
    'if [ ! -f "/usr/lib/modules/$running_kernel/modules.builtin" ] || ! pacman -Qo -- "/usr/lib/modules/$running_kernel/modules.builtin" >/dev/null 2>&1; then',
    '  reboot_needed=1',
    'elif [ -f "$HOME/.local/state/omarchy/reboot-required" ]; then',
    '  reboot_needed=1',
    'else',
    '  while IFS= read -r hypr_pid; do',
    '    [ -n "$hypr_pid" ] || continue',
    '    if [[ "$(readlink "/proc/$hypr_pid/exe" 2>/dev/null || true)" == *"(deleted)"* ]]; then',
    '      reboot_needed=1',
    '      break',
    '    fi',
    '  done < <(pgrep -x Hyprland 2>/dev/null || true)',
    'fi',
    'if [ "$reboot_needed" -eq 1 ]; then',
    '  echo "@@REBOOT_REQUIRED"',
    'fi'
  ].join("\n")
}
