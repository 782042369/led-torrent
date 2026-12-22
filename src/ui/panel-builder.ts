/**
 * Shadow DOM 面板构建器（纯 DOM API，按区域拆分构建函数）
 */

import panelStyles from '@/styles/led-torrent.scss?inline'

import type { LogLevel, PanelSize, SpeedMode, UIPanelElements } from './types'

import {
  DEFAULT_USER_SETTINGS,
  MAX_OPACITY,
  MIN_OPACITY,
  OPACITY_PRESETS,
  PANEL_SIZE_OPTIONS,
  SPEED_MODE_OPTIONS,
} from './settings'

const ROOT_DATA_ATTR = 'data-led-torrent-root'

function createSegmentedSpeedGroup(
  ariaLabel: string,
  datasetKey: string,
): { group: HTMLDivElement, buttons: Record<SpeedMode, HTMLButtonElement> } {
  const group = document.createElement('div')
  group.className = 'lt-settings-segmented'
  group.setAttribute('role', 'radiogroup')
  group.setAttribute('aria-label', ariaLabel)

  const buttons = {} as Record<SpeedMode, HTMLButtonElement>
  for (const option of SPEED_MODE_OPTIONS) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'lt-settings-seg-btn'
    btn.setAttribute('role', 'radio')
    btn.setAttribute('aria-checked', 'false')
    btn.dataset[datasetKey] = option.mode
    btn.title = option.title
    btn.textContent = option.label
    buttons[option.mode] = btn
    group.appendChild(btn)
  }
  return { group, buttons }
}

function createHeader() {
  const header = document.createElement('header')
  header.className = 'lt-header'

  const titleGroup = document.createElement('div')
  titleGroup.className = 'lt-title-group'

  const statusDot = document.createElement('span')
  statusDot.className = 'lt-status-dot'
  statusDot.setAttribute('aria-hidden', 'true')

  const titleEl = document.createElement('h2')
  titleEl.className = 'lt-title'
  titleEl.textContent = 'LED Torrent'

  titleGroup.appendChild(statusDot)
  titleGroup.appendChild(titleEl)

  const headerActions = document.createElement('div')
  headerActions.className = 'lt-header-actions'

  const settingsButton = document.createElement('button')
  settingsButton.type = 'button'
  settingsButton.className = 'lt-icon-btn'
  settingsButton.dataset.action = 'settings'
  settingsButton.setAttribute('aria-label', '统一设置')
  settingsButton.setAttribute('aria-expanded', 'false')
  settingsButton.title = '统一设置（透明度、折叠记忆、尺寸与默认节奏）'
  settingsButton.textContent = '设'

  const clearButton = document.createElement('button')
  clearButton.type = 'button'
  clearButton.className = 'lt-icon-btn'
  clearButton.setAttribute('aria-label', '清空日志')
  clearButton.title = '清空日志'
  clearButton.textContent = '清'

  const collapseButton = document.createElement('button')
  collapseButton.type = 'button'
  collapseButton.className = 'lt-icon-btn'
  collapseButton.dataset.action = 'collapse'
  collapseButton.setAttribute('aria-label', '折叠面板')
  collapseButton.setAttribute('aria-expanded', 'true')
  collapseButton.title = '折叠面板'
  collapseButton.textContent = '−'

  headerActions.appendChild(settingsButton)
  headerActions.appendChild(clearButton)
  headerActions.appendChild(collapseButton)
  header.appendChild(titleGroup)
  header.appendChild(headerActions)

  return {
    header,
    titleEl,
    settingsButton,
    clearButton,
    collapseButton,
  }
}

function createActions() {
  const actions = document.createElement('div')
  actions.className = 'lt-actions'

  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'lt-btn'
  button.setAttribute('aria-busy', 'false')

  const cancelButton = document.createElement('button')
  cancelButton.type = 'button'
  cancelButton.className = 'lt-btn lt-btn--cancel'
  cancelButton.textContent = '停止'
  cancelButton.hidden = true

  actions.appendChild(button)
  actions.appendChild(cancelButton)

  return { actions, button, cancelButton }
}

function createSpeedControl() {
  const speedControl = document.createElement('div')
  speedControl.className = 'lt-speed-control'

  const speedLabel = document.createElement('span')
  speedLabel.className = 'lt-speed-label'
  speedLabel.textContent = '节奏'

  const speedGroup = document.createElement('div')
  speedGroup.className = 'lt-speed-group'
  speedGroup.setAttribute('role', 'radiogroup')
  speedGroup.setAttribute('aria-label', '并发节奏档位')

  const speedButtons = {} as Record<SpeedMode, HTMLButtonElement>
  for (const option of SPEED_MODE_OPTIONS) {
    const speedBtn = document.createElement('button')
    speedBtn.type = 'button'
    speedBtn.className = option.mode === 'balanced'
      ? 'lt-speed-btn lt-speed-btn--active'
      : 'lt-speed-btn'
    speedBtn.setAttribute('role', 'radio')
    speedBtn.setAttribute('aria-checked', String(option.mode === 'balanced'))
    speedBtn.dataset.speed = option.mode
    speedBtn.title = option.title
    speedBtn.textContent = option.label
    speedButtons[option.mode] = speedBtn
    speedGroup.appendChild(speedBtn)
  }

  speedControl.appendChild(speedLabel)
  speedControl.appendChild(speedGroup)

  return { speedControl, speedGroup, speedButtons }
}

function createSettingsDrawer() {
  const settingsContainer = document.createElement('div')
  settingsContainer.className = 'lt-settings'
  settingsContainer.hidden = true
  settingsContainer.setAttribute('role', 'dialog')
  settingsContainer.setAttribute('aria-modal', 'false')
  settingsContainer.setAttribute('aria-label', '统一设置')

  const settingsHeader = document.createElement('div')
  settingsHeader.className = 'lt-settings-header'

  const settingsTitle = document.createElement('p')
  settingsTitle.className = 'lt-settings-title'
  settingsTitle.textContent = '统一设置 · 全站同步'

  const settingsCloseButton = document.createElement('button')
  settingsCloseButton.type = 'button'
  settingsCloseButton.className = 'lt-text-btn'
  settingsCloseButton.dataset.action = 'close-settings'
  settingsCloseButton.textContent = '完成'

  settingsHeader.appendChild(settingsTitle)
  settingsHeader.appendChild(settingsCloseButton)

  // 透明度滑块与预设
  const opacityRow = document.createElement('div')
  opacityRow.className = 'lt-settings-row'

  const opacityLabelRow = document.createElement('div')
  opacityLabelRow.className = 'lt-settings-label-row'

  const opacityLabel = document.createElement('label')
  opacityLabel.className = 'lt-settings-label'
  opacityLabel.htmlFor = 'lt-opacity-range'
  opacityLabel.textContent = '面板透明度'

  const opacityValueEl = document.createElement('span')
  opacityValueEl.className = 'lt-settings-value'
  opacityValueEl.textContent = `${DEFAULT_USER_SETTINGS.opacity}%`

  opacityLabelRow.appendChild(opacityLabel)
  opacityLabelRow.appendChild(opacityValueEl)

  const opacityRange = document.createElement('input')
  opacityRange.id = 'lt-opacity-range'
  opacityRange.type = 'range'
  opacityRange.className = 'lt-settings-range'
  opacityRange.min = String(MIN_OPACITY)
  opacityRange.max = String(MAX_OPACITY)
  opacityRange.step = '5'
  opacityRange.value = String(DEFAULT_USER_SETTINGS.opacity)

  const opacityPresetsEl = document.createElement('div')
  opacityPresetsEl.className = 'lt-settings-presets'

  const opacityPresetButtons = OPACITY_PRESETS.map((value) => {
    const presetBtn = document.createElement('button')
    presetBtn.type = 'button'
    presetBtn.className = 'lt-settings-seg-btn'
    presetBtn.dataset.opacityPreset = String(value)
    presetBtn.setAttribute('aria-pressed', 'false')
    presetBtn.textContent = `${value}%`
    opacityPresetsEl.appendChild(presetBtn)
    return { value, button: presetBtn }
  })

  opacityRow.appendChild(opacityLabelRow)
  opacityRow.appendChild(opacityRange)
  opacityRow.appendChild(opacityPresetsEl)

  // 开关：悬停自动恢复清晰
  const hoverRestoreLabel = document.createElement('label')
  hoverRestoreLabel.className = 'lt-settings-toggle'
  const hoverRestoreText = document.createElement('span')
  hoverRestoreText.textContent = '悬停时自动恢复清晰'
  const hoverRestoreCheckbox = document.createElement('input')
  hoverRestoreCheckbox.type = 'checkbox'
  hoverRestoreCheckbox.dataset.setting = 'hoverRestoreOpacity'
  hoverRestoreCheckbox.checked = DEFAULT_USER_SETTINGS.hoverRestoreOpacity
  hoverRestoreLabel.appendChild(hoverRestoreText)
  hoverRestoreLabel.appendChild(hoverRestoreCheckbox)

  // 开关：跨站默认折叠
  const collapsedLabel = document.createElement('label')
  collapsedLabel.className = 'lt-settings-toggle'
  const collapsedText = document.createElement('span')
  collapsedText.textContent = '跨站默认折叠面板'
  const collapsedCheckbox = document.createElement('input')
  collapsedCheckbox.type = 'checkbox'
  collapsedCheckbox.dataset.setting = 'collapsed'
  collapsedCheckbox.checked = DEFAULT_USER_SETTINGS.collapsed
  collapsedLabel.appendChild(collapsedText)
  collapsedLabel.appendChild(collapsedCheckbox)

  // 面板尺寸
  const sizeRow = document.createElement('div')
  sizeRow.className = 'lt-settings-row'
  const sizeLabel = document.createElement('span')
  sizeLabel.className = 'lt-settings-label'
  sizeLabel.textContent = '面板尺寸'
  const sizeGroup = document.createElement('div')
  sizeGroup.className = 'lt-settings-segmented'
  sizeGroup.setAttribute('role', 'radiogroup')
  sizeGroup.setAttribute('aria-label', '面板尺寸')

  const sizeButtons = {} as Record<PanelSize, HTMLButtonElement>
  for (const option of PANEL_SIZE_OPTIONS) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'lt-settings-seg-btn'
    btn.setAttribute('role', 'radio')
    btn.setAttribute('aria-checked', 'false')
    btn.dataset.panelSize = option.size
    btn.title = option.title
    btn.textContent = option.label
    sizeButtons[option.size] = btn
    sizeGroup.appendChild(btn)
  }
  sizeRow.appendChild(sizeLabel)
  sizeRow.appendChild(sizeGroup)

  // 默认领种节奏
  const claimSpeedRow = document.createElement('div')
  claimSpeedRow.className = 'lt-settings-row'
  const claimSpeedLabel = document.createElement('span')
  claimSpeedLabel.className = 'lt-settings-label'
  claimSpeedLabel.textContent = '默认领种节奏'
  const { group: claimSpeedGroup, buttons: claimSpeedButtons } = createSegmentedSpeedGroup('默认领种节奏', 'claimSpeed')
  claimSpeedRow.appendChild(claimSpeedLabel)
  claimSpeedRow.appendChild(claimSpeedGroup)

  // 默认弃种节奏
  const abandonSpeedRow = document.createElement('div')
  abandonSpeedRow.className = 'lt-settings-row'
  const abandonSpeedLabel = document.createElement('span')
  abandonSpeedLabel.className = 'lt-settings-label'
  abandonSpeedLabel.textContent = '默认弃种节奏'
  const { group: abandonSpeedGroup, buttons: abandonSpeedButtons } = createSegmentedSpeedGroup('默认弃种节奏', 'abandonSpeed')
  abandonSpeedRow.appendChild(abandonSpeedLabel)
  abandonSpeedRow.appendChild(abandonSpeedGroup)

  // 页脚
  const settingsFooter = document.createElement('div')
  settingsFooter.className = 'lt-settings-footer'
  const settingsNote = document.createElement('p')
  settingsNote.className = 'lt-settings-note'
  settingsNote.textContent = '经油猴存储跨站实时同步'
  const settingsResetButton = document.createElement('button')
  settingsResetButton.type = 'button'
  settingsResetButton.className = 'lt-text-btn'
  settingsResetButton.dataset.action = 'reset-settings'
  settingsResetButton.textContent = '恢复默认'
  settingsFooter.appendChild(settingsNote)
  settingsFooter.appendChild(settingsResetButton)

  settingsContainer.appendChild(settingsHeader)
  settingsContainer.appendChild(opacityRow)
  settingsContainer.appendChild(hoverRestoreLabel)
  settingsContainer.appendChild(collapsedLabel)
  settingsContainer.appendChild(sizeRow)
  settingsContainer.appendChild(claimSpeedRow)
  settingsContainer.appendChild(abandonSpeedRow)
  settingsContainer.appendChild(settingsFooter)

  return {
    settingsContainer,
    opacityRange,
    opacityValueEl,
    opacityPresetButtons,
    hoverRestoreCheckbox,
    collapsedCheckbox,
    sizeButtons,
    claimSpeedButtons,
    abandonSpeedButtons,
    settingsResetButton,
    settingsCloseButton,
  }
}

function createProgressSection() {
  const progressContainer = document.createElement('div')
  progressContainer.className = 'lt-progress'
  progressContainer.hidden = true

  const progressHeader = document.createElement('div')
  progressHeader.className = 'lt-progress-header'

  const progressLabel = document.createElement('span')
  progressLabel.className = 'lt-progress-label'
  progressLabel.textContent = '处理进度'

  const progressText = document.createElement('span')
  progressText.className = 'lt-progress-text'
  progressText.textContent = '0 / 0 (0%)'

  progressHeader.appendChild(progressLabel)
  progressHeader.appendChild(progressText)

  const progressBar = document.createElement('div')
  progressBar.className = 'lt-progress-track'
  progressBar.setAttribute('role', 'progressbar')
  progressBar.setAttribute('aria-label', '任务进度')
  progressBar.setAttribute('aria-valuemin', '0')
  progressBar.setAttribute('aria-valuemax', '0')
  progressBar.setAttribute('aria-valuenow', '0')

  const progressFill = document.createElement('div')
  progressFill.className = 'lt-progress-fill'
  progressBar.appendChild(progressFill)

  progressContainer.appendChild(progressHeader)
  progressContainer.appendChild(progressBar)

  return {
    progressContainer,
    progressBar,
    progressFill,
    progressLabel,
    progressText,
  }
}

function createConfirmCard() {
  const confirmContainer = document.createElement('div')
  confirmContainer.className = 'lt-confirm'
  confirmContainer.hidden = true
  confirmContainer.setAttribute('role', 'alertdialog')
  confirmContainer.setAttribute('aria-modal', 'false')
  confirmContainer.setAttribute('aria-labelledby', 'lt-confirm-title')
  confirmContainer.setAttribute('aria-describedby', 'lt-confirm-message')

  const confirmTitle = document.createElement('p')
  confirmTitle.id = 'lt-confirm-title'
  confirmTitle.className = 'lt-confirm-title'

  const confirmMessage = document.createElement('p')
  confirmMessage.id = 'lt-confirm-message'
  confirmMessage.className = 'lt-confirm-message'

  const confirmActions = document.createElement('div')
  confirmActions.className = 'lt-confirm-actions'

  const confirmCancelButton = document.createElement('button')
  confirmCancelButton.type = 'button'
  confirmCancelButton.className = 'lt-btn lt-btn--secondary lt-btn--sm'
  confirmCancelButton.textContent = '取消'

  const confirmOkButton = document.createElement('button')
  confirmOkButton.type = 'button'
  confirmOkButton.className = 'lt-btn lt-btn--sm'
  confirmOkButton.textContent = '确认'

  confirmActions.appendChild(confirmCancelButton)
  confirmActions.appendChild(confirmOkButton)

  confirmContainer.appendChild(confirmTitle)
  confirmContainer.appendChild(confirmMessage)
  confirmContainer.appendChild(confirmActions)

  return {
    confirmContainer,
    confirmTitle,
    confirmMessage,
    confirmOkButton,
    confirmCancelButton,
  }
}

function createLogSection() {
  const statsList = document.createElement('ul')
  statsList.className = 'lt-stats'
  statsList.setAttribute('role', 'status')
  statsList.setAttribute('aria-live', 'polite')
  statsList.setAttribute('aria-label', '统计摘要')

  const logSection = document.createElement('div')
  logSection.className = 'lt-log-section'

  const logNotice = document.createElement('p')
  logNotice.className = 'lt-log-notice'
  logNotice.hidden = true

  const messageList = document.createElement('ul')
  messageList.className = 'lt-log-list'
  messageList.tabIndex = 0
  messageList.setAttribute('role', 'log')
  messageList.setAttribute('aria-live', 'polite')
  messageList.setAttribute('aria-atomic', 'false')
  messageList.setAttribute('aria-label', '操作日志')

  logSection.appendChild(logNotice)
  logSection.appendChild(messageList)

  return {
    statsList,
    logSection,
    logNotice,
    messageList,
  }
}

/**
 * UI 元素创建器
 * 使用 Shadow DOM 与纯 DOM API 构建隔离的操作面板
 */
export class UICreator {
  /**
   * 创建 Shadow DOM 隔离的操作面板
   */
  static createPanel(): UIPanelElements {
    const host = document.createElement('div')
    host.setAttribute(ROOT_DATA_ATTR, 'true')

    const shadowRoot = host.attachShadow({ mode: 'open' })

    const styleEl = document.createElement('style')
    styleEl.textContent = panelStyles

    const panel = document.createElement('section')
    panel.className = 'lt-panel'
    panel.dataset.status = 'idle'
    panel.dataset.size = DEFAULT_USER_SETTINGS.panelSize
    panel.dataset.hoverRestore = String(DEFAULT_USER_SETTINGS.hoverRestoreOpacity)
    panel.setAttribute('role', 'region')
    panel.setAttribute('aria-label', 'LED Torrent 操作面板')

    const { header, titleEl, settingsButton, clearButton, collapseButton } = createHeader()
    const { actions, button, cancelButton } = createActions()
    const { speedControl, speedGroup, speedButtons } = createSpeedControl()
    const settings = createSettingsDrawer()
    const progress = createProgressSection()
    const confirm = createConfirmCard()
    const { statsList, logSection, logNotice, messageList } = createLogSection()

    const body = document.createElement('div')
    body.className = 'lt-body'

    body.appendChild(actions)
    body.appendChild(speedControl)
    body.appendChild(settings.settingsContainer)
    body.appendChild(progress.progressContainer)
    body.appendChild(confirm.confirmContainer)
    body.appendChild(statsList)
    body.appendChild(logSection)

    panel.appendChild(header)
    panel.appendChild(body)

    shadowRoot.appendChild(styleEl)
    shadowRoot.appendChild(panel)

    return {
      host,
      shadowRoot,
      container: panel,
      panel,
      titleEl,
      settingsButton,
      collapseButton,
      clearButton,
      button,
      cancelButton,
      speedGroup,
      speedButtons,
      ...settings,
      ...progress,
      ...confirm,
      statsList,
      logNotice,
      messageList,
    }
  }

  /**
   * 创建带语义级别样式的消息项
   */
  static createMessageItem(text: string, level: LogLevel = 'info', animated = false): HTMLLIElement {
    const li = document.createElement('li')
    li.className = animated
      ? `lt-log-item lt-log-item--${level} lt-log-item--animated`
      : `lt-log-item lt-log-item--${level}`
    li.textContent = text
    return li
  }
}
