import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

BarWidget {
  id: root
  moduleName: "viper1d.systemop"

  Commons.Translations {
    id: strings
    directory: Qt.resolvedUrl("i18n")
  }

  readonly property bool opened: panelLoader.item ? panelLoader.item.opened === true : false
  readonly property bool popoutSwitchClosing: panelLoader.item ? panelLoader.item.popoutSwitchClosing === true : false
  readonly property bool maintenanceRunning: panelLoader.item ? panelLoader.item.running === true : false
  readonly property int pendingUpdates: panelLoader.item ? panelLoader.item.pendingUpdates : 0
  readonly property int failedUnits: panelLoader.item ? panelLoader.item.failedUnits : 0

  readonly property string barTooltip: {
    if (root.maintenanceRunning) return Model.sanitizePlainText(strings.t("tooltip.running"))
    if (root.failedUnits > 0)
      return Model.sanitizePlainText(strings.tn("tooltip.failed", root.failedUnits).arg(Commons.I18n.formatNumber(root.failedUnits)))
    if (root.pendingUpdates > 0)
      return Model.sanitizePlainText(strings.tn("tooltip.updates", root.pendingUpdates).arg(Commons.I18n.formatNumber(root.pendingUpdates)))
    return Model.sanitizePlainText(strings.t("tooltip.idle"))
  }

  function open() {
    if (panelLoader.item) panelLoader.item.open()
  }

  function close() {
    if (panelLoader.item) panelLoader.item.close()
  }

  function togglePanel() {
    if (panelLoader.item) panelLoader.item.toggle()
  }

  function refresh() {
    if (panelLoader.item) panelLoader.item.refreshStats()
  }

  function closeForPopoutSwitch() {
    if (panelLoader.item) panelLoader.item.closeForPopoutSwitch()
  }

  function injectPanel() {
    var target = panelLoader.item
    if (!target) return
    if ("bar" in target) target.bar = root.bar
    if ("settings" in target) target.settings = root.settings
    if ("anchorItem" in target) target.anchorItem = button
    if ("hostWidget" in target) target.hostWidget = root
  }

  implicitWidth: root.vertical ? root.barSize : button.implicitWidth
  implicitHeight: root.vertical ? button.implicitHeight : root.barSize

  onBarChanged: injectPanel()
  onSettingsChanged: injectPanel()

  Loader {
    id: panelLoader
    active: true
    source: Qt.resolvedUrl("Panel.qml")
    visible: false
    onLoaded: {
      root.injectPanel()
      Qt.callLater(root.injectPanel)
    }
  }

  ShellIpc {
    target: "viper1d.systemop"

    function open(): void { root.open() }
    function close(): void { root.close() }
    function show(): void { root.open() }
    function hide(): void { root.close() }
    function toggle(): void { root.togglePanel() }
    function refresh(): void { root.refresh() }
  }

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: "\u{F0565}"
    fixedHeight: root.vertical ? Style.bar.iconSlot : -1
    active: root.failedUnits > 0 || root.maintenanceRunning
    tooltipText: root.barTooltip

    onPressed: function(mouseButton) {
      if (mouseButton === Qt.RightButton) root.refresh()
      else root.togglePanel()
    }
  }
}
