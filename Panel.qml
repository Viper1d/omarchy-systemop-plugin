import QtQuick
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

Panel {
  id: root
  moduleName: "viper1d.systemop"
  ipcTarget: "viper1d.systemop"
  manageIpc: false

  property Item anchorItem: null
  property var hostWidget: null
  readonly property var barIdentity: hostWidget || root

  Commons.Translations {
    id: strings
    directory: Qt.resolvedUrl("i18n")
  }

  readonly property color subtleText: Qt.alpha(Commons.Color.popups.text, 0.68)
  readonly property color labelText: Qt.alpha(Commons.Color.popups.text, 0.56)

  // Telemetry state
  property bool scanning: false
  property string omarchyVersion: "Omarchy"
  property string kernelVersion: ""
  property int pendingUpdates: 0
  property int failedUnits: 0
  property int orphanCount: 0
  property real cacheBytes: -1
  property real rootTotalBytes: 0
  property real rootUsedBytes: 0
  property real rootAvailBytes: -1
  property real bootTotalBytes: 0
  property real bootUsedBytes: 0
  property real beforeAvailBytes: -1
  property real freedBytes: 0

  readonly property int diskPercent: rootTotalBytes > 0
    ? Math.max(0, Math.min(100, Math.round((rootUsedBytes * 100) / rootTotalBytes)))
    : 0
  readonly property string diskSummary: rootTotalBytes > 0
    ? Model.formatBytes(rootUsedBytes, Commons.I18n.formatNumber) + " / " + Model.formatBytes(rootTotalBytes, Commons.I18n.formatNumber)
    : "—"
  readonly property string cacheSummary: Model.formatBytes(cacheBytes, Commons.I18n.formatNumber)
  readonly property string bootSummary: {
    if (bootTotalBytes <= 0) return ""
    var pct = Math.round((bootUsedBytes * 100) / bootTotalBytes)
    return Model.formatBytes(bootUsedBytes, Commons.I18n.formatNumber) + " / "
      + Model.formatBytes(bootTotalBytes, Commons.I18n.formatNumber)
      + " (" + Commons.I18n.formatNumber(pct) + "%)"
  }

  // Maintenance state
  property var tasks: Model.defaultTasks()
  property var snapperConfigs: []
  property var selectedSnapperConfigs: []
  property bool confirmingSnapshots: false
  property bool loadingSnapshotPlan: false
  property var snapshotPlanEntries: []
  property bool snapshotPlanSnapperMissing: false
  property bool snapshotPlanHelperOutdated: false
  property bool snapshotPlanPrivilegedRun: false
  property bool snapshotPlanAuthCancelled: false
  property bool snapshotPlanChangedNotice: false
  property var approvedSnapshotPlan: []
  property int cursorIndex: -1

  readonly property bool snapshotPlanNeedsPrivilege: {
    for (var i = 0; i < snapshotPlanEntries.length; i++) {
      if (snapshotPlanEntries[i].mode === "requires_root") return true
    }
    return false
  }

  readonly property bool snapshotPlanReady: {
    if (loadingSnapshotPlan || snapshotPlanSnapperMissing || snapshotPlanHelperOutdated || selectedSnapperConfigs.length === 0) return false
    if (snapshotPlanEntries.length !== selectedSnapperConfigs.length) return false
    for (var i = 0; i < snapshotPlanEntries.length; i++) {
      if (snapshotPlanEntries[i].mode !== "readable") return false
    }
    return true
  }
  property bool running: false
  property bool cancelled: false
  property bool waitingForAuth: false
  property bool rebootRecommended: false
  property bool showLog: false
  property int phase: 0
  property var pendingRootIds: []
  property bool runPostUpdate: false
  property bool sysUpdateSucceeded: false
  property string statusKey: "status.ready"
  property string activeTaskTitle: ""
  property string logText: ""

  readonly property bool hasSelectedTasks: {
    for (var i = 0; i < tasks.length; i++) {
      if (tasks[i].enabled) return true
    }
    return false
  }

  readonly property real progress: {
    var total = 0
    var finished = 0
    for (var i = 0; i < tasks.length; i++) {
      var t = tasks[i]
      if (!t.enabled) continue
      total++
      if (t.status === "done" || t.status === "warning" || t.status === "error") finished++
    }
    return total > 0 ? finished / total : 0
  }

  readonly property string statusDisplay: {
    if (running && activeTaskTitle !== "") return activeTaskTitle
    var base = strings.t(statusKey)
    if (!running && freedBytes > 1024 * 1024) {
      return base + " · " + strings.t("status.freed").arg(Model.formatBytes(freedBytes, Commons.I18n.formatNumber))
    }
    return base
  }

  function taskTitle(id) {
    return strings.t("task." + id + ".title")
  }

  function taskDescription(id) {
    return strings.t("task." + id + ".desc")
  }

  function open() {
    root.controller.show()
    if (setting("refreshOnOpen", true) && !running) refreshStats()
  }

  function refreshStats() {
    if (statsProc.running) return
    scanning = true
    statsProc.command = ["/bin/bash", "-c", Model.buildStatsScript()]
    statsProc.running = true
  }

  function isSnapshotTaskEnabled() {
    for (var i = 0; i < tasks.length; i++) {
      if (tasks[i].id === "snapshots") return !!tasks[i].enabled
    }
    return false
  }

  function isSnapperConfigSelected(name) {
    return selectedSnapperConfigs.indexOf(name) !== -1
  }

  function toggleSnapperConfig(name) {
    if (running) return
    var next = selectedSnapperConfigs.slice()
    var idx = next.indexOf(name)
    if (idx === -1) next.push(name)
    else next.splice(idx, 1)
    selectedSnapperConfigs = next
    if (confirmingSnapshots) requestSnapshotPlan()
  }

  function toggleTask(index) {
    if (running || index < 0 || index >= tasks.length) return
    var next = tasks.slice()
    var item = Object.assign({}, next[index])
    item.enabled = !item.enabled
    if (!item.enabled) {
      item.status = "idle"
      item.detail = ""
      if (item.id === "snapshots") cancelSnapshotPlan()
    }
    next[index] = item
    tasks = next
  }

  function toggleAllTasks() {
    if (running) return
    cancelSnapshotPlan()
    var allEnabled = true
    for (var i = 0; i < tasks.length; i++) {
      if (!tasks[i].enabled) {
        allEnabled = false
        break
      }
    }
    var next = []
    for (var j = 0; j < tasks.length; j++) {
      var item = Object.assign({}, tasks[j])
      item.enabled = !allEnabled
      item.status = "idle"
      item.detail = ""
      next.push(item)
    }
    tasks = next
  }

  function setTaskState(id, status, detail) {
    var next = tasks.slice()
    for (var i = 0; i < next.length; i++) {
      if (next[i].id === id) {
        var item = Object.assign({}, next[i])
        item.status = status
        if (detail !== "" || status === "idle" || status === "running") item.detail = detail
        next[i] = item
        tasks = next
        return
      }
    }
  }

  function appendLog(line) {
    var s = String(line || "")
    if (s === "") return
    var combined = logText === "" ? s : (logText + "\n" + s)
    if (combined.length > 48000) combined = combined.slice(combined.length - 36000)
    logText = combined
  }

  function processOutputLine(line) {
    var trimmed = String(line || "").trim()
    if (trimmed === "") return
    if (trimmed === "@@REBOOT_REQUIRED") {
      rebootRecommended = true
      return
    }
    if (trimmed === "@@SNAPSHOT_PLAN_CHANGED") {
      snapshotPlanChangedNotice = true
      return
    }
    if (trimmed === "@@AUTH_START") {
      waitingForAuth = true
      return
    }
    if (trimmed === "@@AUTH_END") {
      waitingForAuth = false
      return
    }
    if (trimmed.indexOf("@@STEP:") === 0) {
      var parts = trimmed.split(":")
      if (parts.length >= 3) {
        var id = parts[1]
        var action = parts[2]
        var msg = parts.length > 3 ? parts.slice(3).join(":") : ""
        if (action === "START") {
          waitingForAuth = false
          if (id === "sys_update") sysUpdateSucceeded = false
          setTaskState(id, "running", strings.t("status.runningTask"))
          activeTaskTitle = taskTitle(id)
        } else if (action === "DONE") {
          if (id === "sys_update") sysUpdateSucceeded = true
          setTaskState(id, "done", msg !== "" ? msg : strings.t("status.completed"))
        } else if (action === "WARN") {
          if (id === "sys_update" && phase !== 3) sysUpdateSucceeded = false
          setTaskState(id, "warning", msg !== "" ? msg : strings.t("status.completedWarn"))
        } else if (action === "ERROR") {
          if (id === "sys_update") {
            sysUpdateSucceeded = false
            rebootRecommended = false
          }
          setTaskState(id, "error", msg !== "" ? msg : strings.t("status.failed"))
        }
      }
      return
    }
    appendLog(trimmed)
  }

  function requestSnapshotPlan(keepChangedNotice) {
    confirmingSnapshots = true
    snapshotPlanEntries = []
    snapshotPlanSnapperMissing = false
    snapshotPlanHelperOutdated = false
    snapshotPlanPrivilegedRun = false
    snapshotPlanAuthCancelled = false
    if (!keepChangedNotice) snapshotPlanChangedNotice = false
    if (snapshotPlanProc.running) snapshotPlanProc.running = false
    if (selectedSnapperConfigs.length === 0) {
      loadingSnapshotPlan = false
      return
    }
    loadingSnapshotPlan = true
    snapshotPlanProc.command = ["/bin/bash", "-c", Model.buildSnapshotPlanScript(selectedSnapperConfigs)]
    snapshotPlanProc.running = true
  }

  function requestPrivilegedSnapshotPlan() {
    if (running || loadingSnapshotPlan || selectedSnapperConfigs.length === 0) return
    snapshotPlanEntries = []
    snapshotPlanSnapperMissing = false
    snapshotPlanHelperOutdated = false
    snapshotPlanAuthCancelled = false
    snapshotPlanPrivilegedRun = true
    waitingForAuth = true
    loadingSnapshotPlan = true
    if (snapshotPlanProc.running) snapshotPlanProc.running = false
    var cmd = Model.buildPrivilegedSnapshotPlanCommand(selectedSnapperConfigs, strings.t("polkit.previewReason"))
    snapshotPlanProc.command = ["/bin/bash", "-c", cmd]
    snapshotPlanProc.running = true
  }

  function cancelSnapshotPlan() {
    confirmingSnapshots = false
    loadingSnapshotPlan = false
    snapshotPlanSnapperMissing = false
    snapshotPlanHelperOutdated = false
    snapshotPlanPrivilegedRun = false
    snapshotPlanAuthCancelled = false
    snapshotPlanChangedNotice = false
    waitingForAuth = false
    if (snapshotPlanProc.running) snapshotPlanProc.running = false
  }

  function startMaintenance() {
    if (running || !hasSelectedTasks) return
    if (isSnapshotTaskEnabled() && !confirmingSnapshots) {
      requestSnapshotPlan(false)
      return
    }
    executeMaintenance()
  }

  function confirmAndRunMaintenance() {
    if (running || !snapshotPlanReady) return
    approvedSnapshotPlan = Model.sanitizeApprovedSnapshotPlan(snapshotPlanEntries)
    if (approvedSnapshotPlan.length !== selectedSnapperConfigs.length) return
    confirmingSnapshots = false
    snapshotPlanChangedNotice = false
    executeMaintenance()
  }

  function executeMaintenance() {
    if (running || !hasSelectedTasks) return
    confirmingSnapshots = false
    snapshotPlanChangedNotice = false
    running = true
    cancelled = false
    waitingForAuth = false
    rebootRecommended = false
    runPostUpdate = false
    sysUpdateSucceeded = false
    phase = 0
    activeTaskTitle = ""
    logText = ""
    freedBytes = 0
    beforeAvailBytes = rootAvailBytes

    var userIds = []
    var rootIds = []
    var next = []
    for (var i = 0; i < tasks.length; i++) {
      var item = Object.assign({}, tasks[i])
      if (item.enabled) {
        item.status = "idle"
        item.detail = ""
        if (item.requiresRoot) {
          rootIds.push(item.id)
          if (item.id === "sys_update") runPostUpdate = true
        } else {
          userIds.push(item.id)
        }
      } else {
        item.status = "skipped"
        item.detail = ""
      }
      next.push(item)
    }
    tasks = next
    pendingRootIds = rootIds

    if (userIds.length > 0) {
      phase = 1
      statusKey = "status.runningUser"
      workerProc.command = ["/bin/bash", "-c", Model.buildUserScript(userIds)]
      workerProc.running = true
    } else {
      runRootPhase()
    }
  }

  function runRootPhase() {
    if (pendingRootIds.length === 0) {
      finishMaintenance(false, "")
      return
    }
    phase = 2
    waitingForAuth = true
    activeTaskTitle = ""
    statusKey = "status.waitingAuth"
    var cmd = Model.buildRootMaintenanceCommand(pendingRootIds, {
      approvedSnapshotPlan: root.approvedSnapshotPlan
    }, strings.t("polkit.reason"))
    workerProc.command = ["/bin/bash", "-c", cmd]
    workerProc.running = true
  }

  function runPostUpdatePhase() {
    phase = 3
    waitingForAuth = false
    activeTaskTitle = ""
    statusKey = "status.finalizing"
    workerProc.command = [
      "/bin/bash", "-c",
      'if command -v omarchy-update-lock >/dev/null 2>&1 && ! omarchy-update-lock held 2>/dev/null; then exec omarchy-update-lock run /bin/bash -c "$1"; else exec /bin/bash -c "$1"; fi',
      "_",
      Model.buildPostUpdateScript(strings.t("polkit.verifyBootReason"))
    ]
    workerProc.running = true
  }

  function cancelMaintenance() {
    if (!running) return
    cancelled = true
    waitingForAuth = false
    activeTaskTitle = ""
    statusKey = "status.cancelling"
    if (workerProc.running) workerProc.running = false
  }

  function finishMaintenance(wasCancelled, overrideKey) {
    running = false
    waitingForAuth = false
    phase = 0
    activeTaskTitle = ""

    if (wasCancelled) {
      var next = []
      for (var i = 0; i < tasks.length; i++) {
        var item = Object.assign({}, tasks[i])
        if (item.status === "running") item.status = "idle"
        next.push(item)
      }
      tasks = next
      statusKey = "status.cancelled"
    } else if (overrideKey !== "") {
      statusKey = overrideKey
    } else {
      var anyError = false
      for (var j = 0; j < tasks.length; j++) {
        if (tasks[j].status === "error") anyError = true
      }
      if (anyError) statusKey = "status.doneErrors"
      else if (rebootRecommended) statusKey = "status.doneReboot"
      else statusKey = "status.done"
    }
    refreshStats()
    if (!wasCancelled && snapshotPlanChangedNotice && isSnapshotTaskEnabled()) {
      requestSnapshotPlan(true)
    }
  }

  function moveCursor(dy) {
    if (tasks.length === 0) return
    if (cursorIndex < 0) cursorIndex = dy > 0 ? 0 : tasks.length - 1
    else cursorIndex = (cursorIndex + dy + tasks.length) % tasks.length
  }

  Process {
    id: statsProc
    stdout: SplitParser {
      onRead: function(line) {
        var kv = Model.parseStatsLine(line)
        if (!kv) return
        if (kv.key === "OMARCHY_VERSION" && kv.val !== "") root.omarchyVersion = kv.val
        else if (kv.key === "KERNEL" && kv.val !== "") root.kernelVersion = kv.val
        else if (kv.key === "UPDATES") root.pendingUpdates = parseInt(kv.val, 10) || 0
        else if (kv.key === "CACHE_BYTES") root.cacheBytes = parseFloat(kv.val) || 0
        else if (kv.key === "FAILED_UNITS") root.failedUnits = parseInt(kv.val, 10) || 0
        else if (kv.key === "ORPHANS") root.orphanCount = parseInt(kv.val, 10) || 0
        else if (kv.key === "ROOT_TOTAL") root.rootTotalBytes = parseFloat(kv.val) || 0
        else if (kv.key === "ROOT_USED") root.rootUsedBytes = parseFloat(kv.val) || 0
        else if (kv.key === "ROOT_AVAIL") root.rootAvailBytes = parseFloat(kv.val) || 0
        else if (kv.key === "BOOT_TOTAL") root.bootTotalBytes = parseFloat(kv.val) || 0
        else if (kv.key === "BOOT_USED") root.bootUsedBytes = parseFloat(kv.val) || 0
        else if (kv.key === "SNAPPER_CONFIGS") {
          var parsedCfgs = Model.parseSnapperConfigs(kv.val)
          root.snapperConfigs = parsedCfgs
          var availableNames = {}
          for (var c = 0; c < parsedCfgs.length; c++) availableNames[parsedCfgs[c].name] = true
          var kept = []
          for (var s = 0; s < root.selectedSnapperConfigs.length; s++) {
            if (availableNames[root.selectedSnapperConfigs[s]]) kept.push(root.selectedSnapperConfigs[s])
          }
          if (kept.length === 0 && availableNames["root"]) kept.push("root")
          root.selectedSnapperConfigs = kept
        }
      }
    }
    onExited: {
      if (root.beforeAvailBytes >= 0 && root.rootAvailBytes >= 0) {
        var delta = root.rootAvailBytes - root.beforeAvailBytes
        root.freedBytes = delta > 1024 * 1024 ? delta : 0
        root.beforeAvailBytes = -1
      }
      root.scanning = false
    }
  }

  Process {
    id: snapshotPlanProc
    stdout: SplitParser {
      onRead: function(line) {
        var trimmed = String(line || "").trim()
        if (trimmed === "PLAN_ERROR=snapper_missing") {
          root.snapshotPlanSnapperMissing = true
          return
        }
        if (trimmed === "PLAN_ERROR=helper_outdated") {
          root.snapshotPlanHelperOutdated = true
          return
        }
        var entry = Model.parseSnapshotPlanLine(trimmed)
        if (entry) {
          var next = root.snapshotPlanEntries.slice()
          next.push(entry)
          root.snapshotPlanEntries = next
        }
      }
    }
    onExited: function(exitCode) {
      var wasPriv = root.snapshotPlanPrivilegedRun
      root.snapshotPlanPrivilegedRun = false
      root.waitingForAuth = false
      root.loadingSnapshotPlan = false
      if (wasPriv && (exitCode === 126 || exitCode === 127)) {
        root.snapshotPlanAuthCancelled = true
      }
    }
  }

  Process {
    id: workerProc
    stdout: SplitParser {
      onRead: function(line) { root.processOutputLine(line) }
    }
    stderr: SplitParser {
      onRead: function(line) { root.processOutputLine(line) }
    }
    onExited: function(exitCode) {
      if (root.cancelled) {
        root.finishMaintenance(true, "")
        return
      }
      if (root.phase === 2 && (exitCode === 126 || exitCode === 127)) {
        for (var i = 0; i < root.pendingRootIds.length; i++) {
          root.setTaskState(root.pendingRootIds[i], "error", strings.t("status.authCancelled"))
        }
        root.finishMaintenance(false, "status.authCancelled")
        return
      }
      if (root.phase === 2 && exitCode !== 0) {
        for (var j = 0; j < root.pendingRootIds.length; j++) {
          var rid = root.pendingRootIds[j]
          for (var k = 0; k < root.tasks.length; k++) {
            if (root.tasks[k].id === rid && (root.tasks[k].status === "idle" || root.tasks[k].status === "running")) {
              root.setTaskState(rid, "error", strings.t("status.failed"))
            }
          }
        }
        root.finishMaintenance(false, "")
        return
      }
      if (root.phase === 3 && exitCode !== 0) {
        root.rebootRecommended = false
        for (var p = 0; p < root.tasks.length; p++) {
          if (root.tasks[p].id === "sys_update" && root.tasks[p].status !== "error") {
            root.setTaskState("sys_update", "error", strings.t("status.failed"))
          }
        }
        root.finishMaintenance(false, "")
        return
      }
      if (root.phase === 1 && root.pendingRootIds.length > 0) {
        root.runRootPhase()
      } else if (root.phase === 2 && root.runPostUpdate) {
        if (root.sysUpdateSucceeded) {
          root.runPostUpdatePhase()
        } else {
          for (var m = 0; m < root.tasks.length; m++) {
            if (root.tasks[m].id === "sys_update" && (root.tasks[m].status === "idle" || root.tasks[m].status === "running")) {
              root.setTaskState("sys_update", "error", strings.t("status.failed"))
            }
          }
          root.finishMaintenance(false, "")
        }
      } else {
        root.finishMaintenance(false, "")
      }
    }
  }

  KeyboardPanel {
    id: popup
    anchorItem: root.anchorItem || root
    bar: root.bar
    owner: root.barIdentity
    open: root.opened
    yielding: root.waitingForAuth
    focusTarget: keyCatcher
    contentWidth: popup.fittedContentWidth(Style.space(560))
    contentHeight: popup.fittedContentHeight(contentColumn.implicitHeight)

    PanelKeyCatcher {
      id: keyCatcher
      anchors.fill: parent
      // PanelKeyCatcher emits both returnRequested and activateRequested on Return/Enter;
      // track Return so Enter toggles the highlighted task without immediately running Space.
      property bool returnHandled: false
      onCloseRequested: {
        if (root.confirmingSnapshots) root.cancelSnapshotPlan()
        else root.close()
      }
      onMoveRequested: function(dx, dy) {
        if (dy !== 0) root.moveCursor(dy)
      }
      onReturnRequested: {
        returnHandled = true
        if (root.confirmingSnapshots) root.confirmAndRunMaintenance()
        else if (root.cursorIndex >= 0) root.toggleTask(root.cursorIndex)
      }
      onActivateRequested: {
        if (returnHandled) {
          returnHandled = false
          return
        }
        if (root.confirmingSnapshots) root.confirmAndRunMaintenance()
        else if (root.running) root.cancelMaintenance()
        else root.startMaintenance()
      }
      onTextKey: function(t, modifiers) {
        if (modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) return
        var k = String(t || "").toLowerCase()
        if (k === "r") {
          root.refreshStats()
        } else if (k === "a") {
          root.toggleAllTasks()
        } else if (k === "o" || k === "l") {
          // Lowercase "l" is reserved by PanelKeyCatcher for vim-right navigation;
          // support both "O" (output) and Shift+L ("L") for toggling the live log.
          root.showLog = !root.showLog
        } else if (k >= "1" && k <= "6") {
          root.toggleTask(parseInt(k, 10) - 1)
        }
      }

      Column {
        id: contentColumn
        width: parent.width
        spacing: Style.space(10)

        // Header
        Row {
          width: parent.width
          spacing: Style.space(8)

          Column {
            width: parent.width - headerActions.width - Style.space(8)
            spacing: Style.space(2)

            Row {
              spacing: Style.space(6)
              PlainText {
                text: "\u{F0565}"
                color: Commons.Color.accent
                font.family: Style.font.family
                font.pixelSize: Style.font.subtitle
                anchors.verticalCenter: parent.verticalCenter
              }
              PlainText {
                text: strings.t("title")
                color: Commons.Color.popups.text
                font.family: Style.font.family
                font.pixelSize: Style.font.subtitle
                font.bold: true
                anchors.verticalCenter: parent.verticalCenter
              }
            }

            PlainText {
              width: parent.width
              elide: Text.ElideRight
              text: root.kernelVersion !== ""
                ? strings.t("header.versionKernel").arg(root.omarchyVersion).arg(root.kernelVersion)
                : root.omarchyVersion
              color: root.subtleText
              font.family: Style.font.family
              font.pixelSize: Style.font.caption
            }
          }

          Row {
            id: headerActions
            spacing: Style.space(6)
            anchors.verticalCenter: parent.verticalCenter

            Button {
              text: strings.t("action.refresh")
              foreground: Commons.Color.popups.text
              bordered: true
              enabled: !root.scanning
              onClicked: root.refreshStats()
            }

            Button {
              text: strings.t("action.log")
              foreground: Commons.Color.popups.text
              bordered: true
              active: root.showLog
              onClicked: root.showLog = !root.showLog
            }
          }
        }

        // 2x2 Telemetry Grid
        Grid {
          width: parent.width
          columns: 2
          columnSpacing: Style.space(8)
          rowSpacing: Style.space(8)

          // Disk card
          Rectangle {
            width: (parent.width - Style.space(8)) / 2
            height: Style.space(58)
            radius: Style.cornerRadius
            color: Qt.alpha(Commons.Color.popups.text, 0.04)
            border.width: 1
            border.color: Qt.alpha(Commons.Color.popups.text, 0.1)

            Column {
              anchors.fill: parent
              anchors.margins: Style.space(8)
              spacing: Style.space(4)

              Row {
                width: parent.width
                PlainText {
                  width: parent.width - pctText.implicitWidth
                  text: strings.t("card.disk")
                  color: root.labelText
                  font.family: Style.font.family
                  font.pixelSize: Style.font.caption
                  font.bold: true
                }
                PlainText {
                  id: pctText
                  text: Commons.I18n.formatNumber(root.diskPercent) + "%"
                  color: root.diskPercent >= 85 ? Commons.Color.urgent : Commons.Color.accent
                  font.family: Style.font.family
                  font.pixelSize: Style.font.caption
                  font.bold: true
                }
              }

              PlainText {
                width: parent.width
                elide: Text.ElideRight
                text: root.diskSummary
                color: Commons.Color.popups.text
                font.family: Style.font.family
                font.pixelSize: Style.font.body
                font.bold: true
              }

              Rectangle {
                width: parent.width
                height: Style.space(4)
                radius: Style.space(2)
                color: Qt.alpha(Commons.Color.popups.text, 0.12)

                Rectangle {
                  width: parent.width * (root.diskPercent / 100.0)
                  height: parent.height
                  radius: parent.radius
                  color: root.diskPercent >= 85 ? Commons.Color.urgent : Commons.Color.accent
                  Behavior on width {
                    NumberAnimation {
                      duration: Style.duration(180)
                      easing.type: Easing.Bezier
                      easing.bezierCurve: Style.easeOut
                    }
                  }
                }
              }
            }
          }

          // Updates card
          Rectangle {
            width: (parent.width - Style.space(8)) / 2
            height: Style.space(58)
            radius: Style.cornerRadius
            color: Qt.alpha(Commons.Color.popups.text, 0.04)
            border.width: 1
            border.color: Qt.alpha(Commons.Color.popups.text, 0.1)

            Column {
              anchors.fill: parent
              anchors.margins: Style.space(8)
              spacing: Style.space(3)

              PlainText {
                text: strings.t("card.updates")
                color: root.labelText
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
                font.bold: true
              }

              PlainText {
                width: parent.width
                elide: Text.ElideRight
                text: root.pendingUpdates > 0
                  ? strings.tn("card.pendingUpdates", root.pendingUpdates).arg(Commons.I18n.formatNumber(root.pendingUpdates))
                  : strings.t("card.upToDate")
                color: root.pendingUpdates > 0 ? Commons.Color.warning : Commons.Color.accent
                font.family: Style.font.family
                font.pixelSize: Style.font.body
                font.bold: true
              }

              PlainText {
                width: parent.width
                elide: Text.ElideRight
                text: strings.t("card.updatesSub")
                color: root.subtleText
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
              }
            }
          }

          // Caches card
          Rectangle {
            width: (parent.width - Style.space(8)) / 2
            height: Style.space(58)
            radius: Style.cornerRadius
            color: Qt.alpha(Commons.Color.popups.text, 0.04)
            border.width: 1
            border.color: Qt.alpha(Commons.Color.popups.text, 0.1)

            Column {
              anchors.fill: parent
              anchors.margins: Style.space(8)
              spacing: Style.space(3)

              PlainText {
                text: strings.t("card.caches")
                color: root.labelText
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
                font.bold: true
              }

              PlainText {
                width: parent.width
                elide: Text.ElideRight
                text: root.cacheSummary
                color: Commons.Color.popups.text
                font.family: Style.font.family
                font.pixelSize: Style.font.body
                font.bold: true
              }

              PlainText {
                width: parent.width
                elide: Text.ElideRight
                text: root.bootSummary !== "" ? strings.t("card.boot").arg(root.bootSummary) : ""
                color: root.subtleText
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
              }
            }
          }

          // Health card
          Rectangle {
            width: (parent.width - Style.space(8)) / 2
            height: Style.space(58)
            radius: Style.cornerRadius
            color: Qt.alpha(Commons.Color.popups.text, 0.04)
            border.width: 1
            border.color: Qt.alpha(Commons.Color.popups.text, 0.1)

            Column {
              anchors.fill: parent
              anchors.margins: Style.space(8)
              spacing: Style.space(3)

              PlainText {
                text: strings.t("card.health")
                color: root.labelText
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
                font.bold: true
              }

              PlainText {
                width: parent.width
                elide: Text.ElideRight
                text: root.failedUnits > 0
                  ? strings.tn("card.failedUnits", root.failedUnits).arg(Commons.I18n.formatNumber(root.failedUnits))
                  : strings.t("card.optimal")
                color: root.failedUnits > 0 ? Commons.Color.urgent : Commons.Color.accent
                font.family: Style.font.family
                font.pixelSize: Style.font.body
                font.bold: true
              }

              PlainText {
                width: parent.width
                elide: Text.ElideRight
                text: strings.tn("card.orphans", root.orphanCount).arg(Commons.I18n.formatNumber(root.orphanCount))
                color: root.subtleText
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
              }
            }
          }
        }

        // Tasks header
        Row {
          width: parent.width

          PlainText {
            width: parent.width - toggleAllBtn.implicitWidth
            anchors.verticalCenter: parent.verticalCenter
            text: strings.t("section.tasks")
            color: root.labelText
            font.family: Style.font.family
            font.pixelSize: Style.font.caption
            font.bold: true
          }

          Button {
            id: toggleAllBtn
            text: strings.t("action.toggleAll")
            foreground: Commons.Color.accent
            enabled: !root.running
            onClicked: root.toggleAllTasks()
          }
        }

        // Task list
        Column {
          width: parent.width
          spacing: Style.space(5)

          Repeater {
            model: root.tasks

            Rectangle {
              id: taskCard
              required property var modelData
              required property int index

              width: parent.width
              height: taskRow.implicitHeight + Style.space(12)
              radius: Style.cornerRadius
              color: root.cursorIndex === index
                ? Qt.alpha(Commons.Color.accent, 0.12)
                : Qt.alpha(Commons.Color.popups.text, modelData.enabled ? 0.04 : 0.02)
              border.width: 1
              border.color: root.cursorIndex === index
                ? Commons.Color.accent
                : Qt.alpha(Commons.Color.popups.text, 0.09)
              opacity: modelData.enabled ? 1.0 : 0.55

              MouseArea {
                anchors.fill: parent
                enabled: !root.running
                cursorShape: Qt.PointingHandCursor
                onClicked: {
                  root.cursorIndex = taskCard.index
                  root.toggleTask(taskCard.index)
                }
              }

              Row {
                id: taskRow
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                anchors.margins: Style.space(8)
                spacing: Style.space(8)

                // Checkbox indicator
                Rectangle {
                  width: Style.space(16)
                  height: Style.space(16)
                  radius: Style.space(3)
                  anchors.verticalCenter: parent.verticalCenter
                  color: taskCard.modelData.enabled ? Commons.Color.accent : "transparent"
                  border.width: 1
                  border.color: taskCard.modelData.enabled ? Commons.Color.accent : Commons.Color.muted

                  PlainText {
                    anchors.centerIn: parent
                    visible: taskCard.modelData.enabled
                    text: "✓"
                    color: Util.luminance(Commons.Color.accent) > 0.5 ? "#000000" : "#ffffff"
                    font.family: Style.font.family
                    font.pixelSize: Style.font.caption
                    font.bold: true
                  }
                }

                Column {
                  width: parent.width - Style.space(24) - (statusBadge.visible ? statusBadge.implicitWidth + Style.space(8) : 0)
                  spacing: Style.space(2)

                  Row {
                    width: parent.width
                    spacing: Style.space(6)

                    PlainText {
                      text: root.taskTitle(taskCard.modelData.id)
                      color: Commons.Color.popups.text
                      font.family: Style.font.family
                      font.pixelSize: Style.font.body
                      font.bold: true
                    }

                    Rectangle {
                      visible: taskCard.modelData.requiresRoot
                      width: adminLabel.implicitWidth + Style.space(8)
                      height: adminLabel.implicitHeight + Style.space(2)
                      radius: Style.space(3)
                      anchors.verticalCenter: parent.verticalCenter
                      color: Qt.alpha(Commons.Color.popups.text, 0.14)

                      PlainText {
                        id: adminLabel
                        anchors.centerIn: parent
                        text: strings.t("badge.admin")
                        color: root.subtleText
                        font.family: Style.font.family
                        font.pixelSize: Math.max(9, Style.font.caption - 1)
                        font.bold: true
                      }
                    }
                  }

                  PlainText {
                    width: parent.width
                    elide: Text.ElideRight
                    text: taskCard.modelData.detail !== ""
                      ? taskCard.modelData.detail
                      : root.taskDescription(taskCard.modelData.id)
                    color: taskCard.modelData.status === "error"
                      ? Commons.Color.urgent
                      : (taskCard.modelData.status === "warning" ? Commons.Color.warning : root.subtleText)
                    font.family: Style.font.family
                    font.pixelSize: Style.font.caption
                  }

                  // Explicit Snapper config scope selector when snapshots task is opted in
                  Flow {
                    visible: taskCard.modelData.id === "snapshots" && taskCard.modelData.enabled
                    width: parent.width
                    spacing: Style.space(5)
                    topPadding: Style.space(4)

                    PlainText {
                      text: strings.t("snapshots.configsLabel")
                      color: root.labelText
                      font.family: Style.font.family
                      font.pixelSize: Math.max(10, Style.font.caption - 1)
                      height: Style.space(20)
                      verticalAlignment: Text.AlignVCenter
                    }

                    Repeater {
                      model: root.snapperConfigs

                      Rectangle {
                        id: cfgChip
                        required property var modelData
                        readonly property bool selected: root.isSnapperConfigSelected(modelData.name)
                        height: Style.space(20)
                        width: cfgChipText.implicitWidth + Style.space(12)
                        radius: Style.space(4)
                        color: selected
                          ? Qt.alpha(Commons.Color.accent, 0.22)
                          : Qt.alpha(Commons.Color.popups.text, 0.06)
                        border.width: 1
                        border.color: selected
                          ? Commons.Color.accent
                          : Qt.alpha(Commons.Color.popups.text, 0.16)

                        PlainText {
                          id: cfgChipText
                          anchors.centerIn: parent
                          text: (cfgChip.selected ? "✓ " : "") + cfgChip.modelData.name
                            + (cfgChip.modelData.subvolume !== "" ? " (" + cfgChip.modelData.subvolume + ")" : "")
                          color: cfgChip.selected ? Commons.Color.accent : root.subtleText
                          font.family: Style.font.family
                          font.pixelSize: Math.max(10, Style.font.caption - 1)
                          font.bold: cfgChip.selected
                        }

                        MouseArea {
                          anchors.fill: parent
                          enabled: !root.running
                          cursorShape: Qt.PointingHandCursor
                          onClicked: function(mouse) {
                            mouse.accepted = true
                            root.toggleSnapperConfig(cfgChip.modelData.name)
                          }
                        }
                      }
                    }

                    PlainText {
                      visible: root.snapperConfigs.length === 0
                      text: strings.t("snapshots.noConfigs")
                      color: Commons.Color.warning
                      font.family: Style.font.family
                      font.pixelSize: Math.max(10, Style.font.caption - 1)
                      height: Style.space(20)
                      verticalAlignment: Text.AlignVCenter
                    }
                  }
                }

                PlainText {
                  id: statusBadge
                  anchors.verticalCenter: parent.verticalCenter
                  visible: taskCard.modelData.status !== "idle" && taskCard.modelData.status !== "skipped"
                  text: {
                    var st = taskCard.modelData.status
                    if (st === "running") return "…"
                    if (st === "done") return "✓"
                    if (st === "warning") return "!"
                    if (st === "error") return "×"
                    return ""
                  }
                  color: {
                    var st = taskCard.modelData.status
                    if (st === "done") return Commons.Color.accent
                    if (st === "warning") return Commons.Color.warning
                    if (st === "error") return Commons.Color.urgent
                    return Commons.Color.popups.text
                  }
                  font.family: Style.font.family
                  font.pixelSize: Style.font.body
                  font.bold: true
                }
              }
            }
          }
        }

        // Pre-authorization snapshot cleanup plan review
        Rectangle {
          visible: root.confirmingSnapshots && !root.running
          width: parent.width
          height: planColumn.implicitHeight + Style.space(16)
          radius: Style.cornerRadius
          color: Qt.alpha(Commons.Color.warning, 0.08)
          border.width: 1
          border.color: Qt.alpha(Commons.Color.warning, 0.45)

          Column {
            id: planColumn
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.top: parent.top
            anchors.margins: Style.space(8)
            spacing: Style.space(6)

            PlainText {
              width: parent.width
              text: strings.t("plan.title")
              color: Commons.Color.warning
              font.family: Style.font.family
              font.pixelSize: Style.font.body
              font.bold: true
            }

            PlainText {
              width: parent.width
              wrapMode: Text.WordWrap
              text: strings.t("plan.policy")
              color: root.subtleText
              font.family: Style.font.family
              font.pixelSize: Style.font.caption
            }

            PlainText {
              visible: root.snapshotPlanChangedNotice
              width: parent.width
              wrapMode: Text.WordWrap
              text: strings.t("plan.changedNotice")
              color: Commons.Color.urgent
              font.family: Style.font.family
              font.pixelSize: Style.font.caption
              font.bold: true
            }

            PlainText {
              visible: root.snapshotPlanAuthCancelled
              width: parent.width
              wrapMode: Text.WordWrap
              text: strings.t("plan.previewAuthCancelled")
              color: Commons.Color.urgent
              font.family: Style.font.family
              font.pixelSize: Style.font.caption
            }

            PlainText {
              visible: root.loadingSnapshotPlan
              width: parent.width
              text: root.snapshotPlanPrivilegedRun ? strings.t("plan.loadingAdmin") : strings.t("plan.loading")
              color: root.labelText
              font.family: Style.font.family
              font.pixelSize: Style.font.caption
            }

            PlainText {
              visible: !root.loadingSnapshotPlan && root.selectedSnapperConfigs.length === 0
              width: parent.width
              wrapMode: Text.WordWrap
              text: strings.t("plan.noConfigs")
              color: Commons.Color.urgent
              font.family: Style.font.family
              font.pixelSize: Style.font.caption
            }

            PlainText {
              visible: !root.loadingSnapshotPlan && root.snapshotPlanSnapperMissing
              width: parent.width
              wrapMode: Text.WordWrap
              text: strings.t("plan.snapperMissing")
              color: Commons.Color.urgent
              font.family: Style.font.family
              font.pixelSize: Style.font.caption
            }

            PlainText {
              visible: !root.loadingSnapshotPlan && root.snapshotPlanHelperOutdated
              width: parent.width
              wrapMode: Text.WordWrap
              text: strings.t("plan.helperOutdated")
              color: Commons.Color.urgent
              font.family: Style.font.family
              font.pixelSize: Style.font.caption
            }

            Repeater {
              model: root.snapshotPlanEntries

              PlainText {
                required property var modelData
                width: planColumn.width
                wrapMode: Text.WordWrap
                text: {
                  var label = modelData.config + (modelData.subvolume !== "" ? " (" + modelData.subvolume + ")" : "")
                  if (modelData.mode === "readable") {
                    if (modelData.deleteIds.length > 0) {
                      var idList = modelData.deleteIds.map(function(id) { return "#" + id }).join(", ")
                      return strings.t("plan.entryDelete").arg(label).arg(idList).arg(Commons.I18n.formatNumber(modelData.preserveCount))
                    }
                    return strings.t("plan.entryClean").arg(label).arg(Commons.I18n.formatNumber(modelData.preserveCount))
                  }
                  if (modelData.mode === "error") {
                    if (modelData.errorReason === "boot_state_unknown") return strings.t("plan.entryErrorUnknownBoot").arg(label)
                    if (modelData.errorReason === "unknown_subvol") return strings.t("plan.entryErrorUnknownSubvol").arg(label)
                    return strings.t("plan.entryErrorGeneric").arg(label)
                  }
                  return strings.t("plan.entryNeedsAuth").arg(label)
                }
                color: modelData.mode === "error" ? Commons.Color.urgent : Commons.Color.popups.text
                font.family: Style.font.family
                font.pixelSize: Style.font.caption
              }
            }

            Row {
              anchors.right: parent.right
              spacing: Style.space(8)

              Button {
                text: strings.t("plan.cancel")
                foreground: Commons.Color.popups.text
                bordered: true
                onClicked: root.cancelSnapshotPlan()
              }

              Button {
                visible: !root.loadingSnapshotPlan && (root.snapshotPlanNeedsPrivilege || root.snapshotPlanAuthCancelled) && root.selectedSnapperConfigs.length > 0 && !root.snapshotPlanSnapperMissing && !root.snapshotPlanHelperOutdated
                text: strings.t("plan.loadAdminPreview")
                foreground: Commons.Color.popups.text
                bordered: true
                selected: true
                onClicked: root.requestPrivilegedSnapshotPlan()
              }

              Button {
                text: strings.t("plan.confirm")
                foreground: Commons.Color.popups.text
                bordered: true
                selected: root.snapshotPlanReady
                enabled: root.snapshotPlanReady
                onClicked: root.confirmAndRunMaintenance()
              }
            }
          }
        }

        // Collapsible live output log
        Rectangle {
          visible: root.showLog
          width: parent.width
          height: Style.space(120)
          radius: Style.cornerRadius
          color: Qt.alpha(Commons.Color.popups.background, 0.7)
          border.width: 1
          border.color: Qt.alpha(Commons.Color.popups.text, 0.12)
          clip: true

          Flickable {
            anchors.fill: parent
            anchors.margins: Style.space(8)
            contentWidth: width
            contentHeight: logBody.implicitHeight
            clip: true

            PlainText {
              id: logBody
              width: parent.width
              wrapMode: Text.WrapAnywhere
              text: root.logText !== "" ? root.logText : strings.t("log.empty")
              color: Commons.Color.popups.text
              font.family: Style.font.family
              font.pixelSize: Style.font.caption
            }
          }
        }

        // Progress bar while running
        Rectangle {
          visible: root.running
          width: parent.width
          height: Style.space(3)
          radius: Style.space(2)
          color: Qt.alpha(Commons.Color.popups.text, 0.12)

          Rectangle {
            width: parent.width * root.progress
            height: parent.height
            radius: parent.radius
            color: Commons.Color.accent
            Behavior on width {
              NumberAnimation {
                duration: Style.duration(180)
                easing.type: Easing.Bezier
                easing.bezierCurve: Style.easeOut
              }
            }
          }
        }

        // Footer
        Row {
          width: parent.width
          spacing: Style.space(8)

          PlainText {
            width: parent.width - runButton.implicitWidth - Style.space(8)
            anchors.verticalCenter: parent.verticalCenter
            elide: Text.ElideRight
            text: root.scanning && !root.running ? strings.t("status.scanning") : root.statusDisplay
            color: root.subtleText
            font.family: Style.font.family
            font.pixelSize: Style.font.caption
          }

          Button {
            id: runButton
            text: root.running ? strings.t("action.cancel") : strings.t("action.run")
            foreground: Commons.Color.popups.text
            bordered: true
            selected: !root.running
            enabled: root.running || root.hasSelectedTasks
            onClicked: {
              if (root.running) root.cancelMaintenance()
              else root.startMaintenance()
            }
          }
        }
      }
    }
  }
}
