/*
 * @Description: Shadow DOM UI 组件（UIManager / UICreator / ButtonAnimator / 统一设置中心）
 */

import panelStyles from '@/styles/led-torrent.scss?inline'

import type {
  ConfirmOptions,
  IUIManager,
  LogLevel,
  PanelSize,
  SpeedMode,
  UIPanelElements,
  UIStatus,
  UserSettings,
} from './types'

export const DEFAULT_MAX_LOG_ITEMS = 200

const ROOT_DATA_ATTR = 'data-led-torrent-root'
const FLUSH_INTERVAL_MS = 50
const FLUSH_BATCH_THRESHOLD = 30
const ANIMATED_ITEM_THRESHOLD = 10
const AUTO_SCROLL_THRESHOLD_PX = 24
const ANIMATION_DURATION_MS = 750
const ANIMATE_CLASS = 'lt-btn--animate'
const MIN_OPACITY = 20
const MAX_OPACITY = 100
const OPACITY_PREVIEW_MS = 900

const BUSY_STATUSES: ReadonlySet<UIStatus> = new Set(['loading', 'running', 'cancelling'])

const SPEED_MODE_OPTIONS: ReadonlyArray<{ mode: SpeedMode, label: string, title: string }> = [
  { mode: 'safe', label: '稳健', title: '2 并发 · 拟人慢速（约 60 次/分，适合风控较严站点）' },
  { mode: 'balanced', label: '均衡', title: '3 并发 · 拟人节奏 + 自动降速（约 135 次/分，推荐）' },
  { mode: 'fast', label: '极速', title: '5 并发 · 快速拟人 + 自动降速（约 240 次/分）' },
]

const PANEL_SIZE_OPTIONS: ReadonlyArray<{ size: PanelSize, label: string, title: string }> = [
  { size: 'mini', label: '迷你', title: '最紧凑（折叠态仅留状态点与 +）' },
  { size: 'compact', label: '紧凑', title: '推荐宽度，遮挡较少' },
  { size: 'normal', label: '标准', title: '更宽的日志与文字空间' },
]

const OPACITY_PRESETS: readonly number[] = [30, 60, 100]

export const DEFAULT_USER_SETTINGS: Readonly<UserSettings> = {
  collapsed: false,
  opacity: 100,
  hoverRestoreOpacity: true,
  panelSize: 'compact',
  claimSpeedMode: 'balanced',
  abandonSpeedMode: 'safe',
}

function isValidSpeedMode(value: unknown): value is SpeedMode {
  return value === 'safe' || value === 'balanced' || value === 'fast'
}

function isValidPanelSize(value: unknown): value is PanelSize {
  return value === 'mini' || value === 'compact' || value === 'normal'
}

function clampOpacity(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.min(MAX_OPACITY, Math.max(MIN_OPACITY, Math.round(value)))
  }
  return fallback
}

/**
 * 规范化任意来源的设置对象（非法字段回落默认值，透明度钳制到 20..100）
 */
export function normalizeUserSettings(input: unknown): UserSettings {
  if (typeof input !== 'object' || input === null) {
    return { ...DEFAULT_USER_SETTINGS }
  }
  const record = input as Record<string, unknown>
  return {
    collapsed: typeof record.collapsed === 'boolean' ? record.collapsed : DEFAULT_USER_SETTINGS.collapsed,
    opacity: clampOpacity(record.opacity, DEFAULT_USER_SETTINGS.opacity),
    hoverRestoreOpacity: typeof record.hoverRestoreOpacity === 'boolean'
      ? record.hoverRestoreOpacity
      : DEFAULT_USER_SETTINGS.hoverRestoreOpacity,
    panelSize: isValidPanelSize(record.panelSize) ? record.panelSize : DEFAULT_USER_SETTINGS.panelSize,
    claimSpeedMode: isValidSpeedMode(record.claimSpeedMode)
      ? record.claimSpeedMode
      : DEFAULT_USER_SETTINGS.claimSpeedMode,
    abandonSpeedMode: isValidSpeedMode(record.abandonSpeedMode)
      ? record.abandonSpeedMode
      : DEFAULT_USER_SETTINGS.abandonSpeedMode,
  }
}

/**
 * 格式化预计剩余时间（ETA）
 */
export function formatEta(seconds: number): string {
  const safeSeconds = Math.max(1, Math.ceil(seconds))
  if (safeSeconds < 60) {
    return `约 ${safeSeconds}秒`
  }
  const minutes = Math.floor(safeSeconds / 60)
  const remainder = safeSeconds % 60
  if (remainder === 0) {
    return `约 ${minutes}分钟`
  }
  return `约 ${minutes}分${remainder}秒`
}

interface QueuedLogEntry {
  message: string
  level: LogLevel
}

/**
 * UI 管理器
 * 基于 Shadow DOM 管理操作面板状态、进度、确认框、统一设置与节流批量日志
 */
export class UIManager implements IUIManager {
  private readonly elements: UIPanelElements
  private readonly maxLogItems: number
  private messageQueue: QueuedLogEntry[] = []
  private updateTimer: number | null = null
  private previewTimer: number | null = null
  private trimmedCount = 0
  private settings: UserSettings = { ...DEFAULT_USER_SETTINGS }
  private settingsOpen = false
  private settingsChangeHandler: ((settings: UserSettings) => void) | null = null
  private collapsedChangeHandler: ((collapsed: boolean) => void) | null = null
  private destroyHandlers: Array<() => void> = []
  private destroyed = false
  private cancelHandler: (() => void) | null = null
  private pendingConfirmResolve: ((confirmed: boolean) => void) | null = null
  private speedMode: SpeedMode = 'balanced'
  private speedModeChangeHandler: ((mode: SpeedMode) => void) | null = null
  private readonly speedButtonHandlers: Record<SpeedMode, () => void>
  private readonly sizeButtonHandlers: Record<PanelSize, () => void>
  private readonly claimSpeedButtonHandlers: Record<SpeedMode, () => void>
  private readonly abandonSpeedButtonHandlers: Record<SpeedMode, () => void>
  private readonly opacityPresetHandlers: Map<HTMLButtonElement, () => void> = new Map()

  private readonly onSettingsButtonClick = (): void => {
    if (this.settingsOpen) {
      this.closeSettings()
    }
    else {
      this.openSettings()
    }
  }

  private readonly onSettingsCloseClick = (): void => {
    this.closeSettings()
  }

  private readonly onSettingsResetClick = (): void => {
    if (this.destroyed) {
      return
    }
    this.settings = { ...DEFAULT_USER_SETTINGS }
    this.applySettingsToDOM()
    this.emitSettingsChange()
  }

  private readonly onSettingsKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && this.settingsOpen) {
      event.stopPropagation()
      this.closeSettings()
    }
  }

  private readonly onOpacityRangeInput = (): void => {
    if (this.destroyed) {
      return
    }
    const next = clampOpacity(Number(this.elements.opacityRange.value), this.settings.opacity)
    this.settings.opacity = next
    this.applyOpacityToDOM()
    this.triggerOpacityPreview()
    this.emitSettingsChange()
  }

  private readonly onHoverRestoreChange = (): void => {
    if (this.destroyed) {
      return
    }
    this.settings.hoverRestoreOpacity = this.elements.hoverRestoreCheckbox.checked
    this.applyOpacityToDOM()
    this.emitSettingsChange()
  }

  private readonly onCollapsedCheckboxChange = (): void => {
    if (this.destroyed) {
      return
    }
    const next = this.elements.collapsedCheckbox.checked
    this.setCollapsed(next)
    this.collapsedChangeHandler?.(next)
    this.emitSettingsChange()
  }

  private readonly onCollapseClick = (): void => {
    const next = !this.settings.collapsed
    this.setCollapsed(next)
    this.collapsedChangeHandler?.(next)
    this.emitSettingsChange()
  }

  private readonly onClearClick = (): void => {
    this.clearMessages()
  }

  private readonly onCancelClick = (): void => {
    if (!this.cancelHandler)
      return
    this.elements.cancelButton.disabled = true
    this.cancelHandler()
  }

  private readonly onConfirmOkClick = (): void => {
    this.resolvePendingConfirm(true)
  }

  private readonly onConfirmCancelClick = (): void => {
    this.resolvePendingConfirm(false)
  }

  private readonly onConfirmKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && this.pendingConfirmResolve) {
      event.stopPropagation()
      this.resolvePendingConfirm(false)
    }
  }

  constructor(elements: UIPanelElements, maxLogItems = DEFAULT_MAX_LOG_ITEMS) {
    this.elements = elements
    this.maxLogItems = Math.max(1, Math.floor(maxLogItems))

    this.speedButtonHandlers = {
      safe: () => this.selectSpeedMode('safe'),
      balanced: () => this.selectSpeedMode('balanced'),
      fast: () => this.selectSpeedMode('fast'),
    }

    this.sizeButtonHandlers = {
      mini: () => this.updateSetting('panelSize', 'mini'),
      compact: () => this.updateSetting('panelSize', 'compact'),
      normal: () => this.updateSetting('panelSize', 'normal'),
    }

    this.claimSpeedButtonHandlers = {
      safe: () => this.updateSetting('claimSpeedMode', 'safe'),
      balanced: () => this.updateSetting('claimSpeedMode', 'balanced'),
      fast: () => this.updateSetting('claimSpeedMode', 'fast'),
    }

    this.abandonSpeedButtonHandlers = {
      safe: () => this.updateSetting('abandonSpeedMode', 'safe'),
      balanced: () => this.updateSetting('abandonSpeedMode', 'balanced'),
      fast: () => this.updateSetting('abandonSpeedMode', 'fast'),
    }

    this.elements.settingsButton.addEventListener('click', this.onSettingsButtonClick)
    this.elements.settingsCloseButton.addEventListener('click', this.onSettingsCloseClick)
    this.elements.settingsResetButton.addEventListener('click', this.onSettingsResetClick)
    this.elements.settingsContainer.addEventListener('keydown', this.onSettingsKeyDown)
    this.elements.opacityRange.addEventListener('input', this.onOpacityRangeInput)
    this.elements.hoverRestoreCheckbox.addEventListener('change', this.onHoverRestoreChange)
    this.elements.collapsedCheckbox.addEventListener('change', this.onCollapsedCheckboxChange)
    this.elements.collapseButton.addEventListener('click', this.onCollapseClick)
    this.elements.clearButton.addEventListener('click', this.onClearClick)
    this.elements.cancelButton.addEventListener('click', this.onCancelClick)
    this.elements.confirmOkButton.addEventListener('click', this.onConfirmOkClick)
    this.elements.confirmCancelButton.addEventListener('click', this.onConfirmCancelClick)
    this.elements.confirmContainer.addEventListener('keydown', this.onConfirmKeyDown)

    for (const option of SPEED_MODE_OPTIONS) {
      this.elements.speedButtons[option.mode].addEventListener('click', this.speedButtonHandlers[option.mode])
      this.elements.claimSpeedButtons[option.mode].addEventListener('click', this.claimSpeedButtonHandlers[option.mode])
      this.elements.abandonSpeedButtons[option.mode].addEventListener('click', this.abandonSpeedButtonHandlers[option.mode])
    }

    for (const option of PANEL_SIZE_OPTIONS) {
      this.elements.sizeButtons[option.size].addEventListener('click', this.sizeButtonHandlers[option.size])
    }

    for (const preset of this.elements.opacityPresetButtons) {
      const handler = () => {
        if (this.destroyed) {
          return
        }
        this.settings.opacity = preset.value
        this.applyOpacityToDOM()
        this.triggerOpacityPreview()
        this.emitSettingsChange()
      }
      this.opacityPresetHandlers.set(preset.button, handler)
      preset.button.addEventListener('click', handler)
    }

    this.applySettingsToDOM()
    this.applySpeedModeUI()
  }

  /**
   * 设置面板标题
   */
  setTitle(title: string): void {
    this.elements.titleEl.textContent = title
    this.elements.panel.setAttribute('aria-label', title)
  }

  /**
   * 切换面板与主按钮状态
   */
  setStatus(status: UIStatus, buttonText?: string): void {
    const isBusy = BUSY_STATUSES.has(status)
    const { panel, button } = this.elements

    panel.dataset.status = status
    button.setAttribute('aria-busy', String(isBusy))
    button.disabled = isBusy
    button.classList.toggle('lt-btn--success', status === 'success')
    button.classList.toggle('lt-btn--error', status === 'error')

    for (const option of SPEED_MODE_OPTIONS) {
      this.elements.speedButtons[option.mode].disabled = isBusy
    }

    if (buttonText !== undefined) {
      this.updateButton(buttonText)
    }
  }

  /**
   * 更新主按钮文本
   */
  updateButton(text: string): void {
    this.elements.button.textContent = text
  }

  /**
   * 更新可视化进度区（分子 / 分母 + 百分比 + 可选 ETA + 阶段标签）
   */
  updateProgress(current: number, total: number, label?: string, etaSeconds?: number | null): void {
    const safeTotal = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0
    const rawCurrent = Number.isFinite(current) ? Math.max(0, Math.floor(current)) : 0
    const safeCurrent = safeTotal > 0 ? Math.min(rawCurrent, safeTotal) : rawCurrent
    const percent = safeTotal > 0 ? Math.round((safeCurrent / safeTotal) * 100) : 0
    const baseText = `${safeCurrent} / ${safeTotal} (${percent}%)`
    const showEta = etaSeconds != null && Number.isFinite(etaSeconds) && etaSeconds > 0 && safeCurrent < safeTotal
    const formatted = showEta ? `${baseText} · ${formatEta(etaSeconds)}` : baseText

    const { progressContainer, progressBar, progressFill, progressLabel, progressText } = this.elements

    progressContainer.hidden = false
    progressText.textContent = formatted
    if (label !== undefined) {
      progressLabel.textContent = label
    }

    progressFill.style.width = `${percent}%`
    progressBar.setAttribute('aria-valuemin', '0')
    progressBar.setAttribute('aria-valuemax', String(safeTotal))
    progressBar.setAttribute('aria-valuenow', String(safeCurrent))
    progressBar.setAttribute('aria-valuetext', formatted)
  }

  /**
   * 添加日志消息（节流合批刷新，避免 trailing debounce 饥饿）
   */
  addMessage(message: string, level: LogLevel = 'info'): void {
    if (this.destroyed)
      return

    this.messageQueue.push({ message, level })

    if (this.messageQueue.length >= FLUSH_BATCH_THRESHOLD) {
      this.flush()
      return
    }

    if (this.updateTimer === null) {
      this.updateTimer = window.setTimeout(() => {
        this.flushMessages()
      }, FLUSH_INTERVAL_MS)
    }
  }

  /**
   * 立即刷新全部待渲染日志
   */
  flush(): void {
    if (this.updateTimer !== null) {
      clearTimeout(this.updateTimer)
      this.updateTimer = null
    }
    this.flushMessages()
  }

  /**
   * 清空日志队列、定时器、DOM 与省略计数
   */
  clearMessages(): void {
    if (this.updateTimer !== null) {
      clearTimeout(this.updateTimer)
      this.updateTimer = null
    }

    this.messageQueue = []
    this.trimmedCount = 0
    this.elements.messageList.replaceChildren()
    this.updateLogNotice()
  }

  /**
   * 单次 DocumentFragment 渲染统计摘要徽章（不创建多余定时器）
   */
  showStats(stats: Record<string, number>): void {
    const fragment = document.createDocumentFragment()

    for (const [key, value] of Object.entries(stats)) {
      const item = document.createElement('li')
      item.className = 'lt-stat-badge'

      const labelEl = document.createElement('span')
      labelEl.textContent = `${key}:`

      const valueEl = document.createElement('strong')
      valueEl.className = 'lt-stat-value'
      valueEl.textContent = String(value)

      item.appendChild(labelEl)
      item.appendChild(valueEl)
      fragment.appendChild(item)
    }

    this.elements.statsList.replaceChildren(fragment)
  }

  /**
   * 设置主按钮禁用状态
   */
  setDisabled(disabled: boolean): void {
    this.elements.button.disabled = disabled
  }

  /**
   * 设置取消回调；传入 null 时隐藏停止按钮
   */
  setOnCancel(handler: (() => void) | null): void {
    this.cancelHandler = handler
    this.elements.cancelButton.hidden = handler === null
    this.elements.cancelButton.disabled = false
  }

  /**
   * 获取当前选中的速度档位
   */
  getSpeedMode(): SpeedMode {
    return this.speedMode
  }

  /**
   * 设置当前速度档位（不触发 onSpeedModeChange 回调）
   */
  setSpeedMode(mode: SpeedMode): void {
    this.speedMode = mode
    this.applySpeedModeUI()
  }

  /**
   * 监听用户点击切换速度档位
   */
  onSpeedModeChange(handler: ((mode: SpeedMode) => void) | null): void {
    this.speedModeChangeHandler = handler
  }

  /**
   * 获取当前是否处于折叠状态
   */
  isCollapsed(): boolean {
    return this.settings.collapsed
  }

  /**
   * 设置折叠状态（不触发 onCollapsedChange / onSettingsChange 回调）
   */
  setCollapsed(collapsed: boolean): void {
    this.settings.collapsed = collapsed
    this.applyCollapsedToDOM()
  }

  /**
   * 监听用户点击切换折叠状态
   */
  onCollapsedChange(handler: ((collapsed: boolean) => void) | null): void {
    this.collapsedChangeHandler = handler
  }

  /**
   * 获取当前统一设置快照
   */
  getSettings(): UserSettings {
    return { ...this.settings }
  }

  /**
   * 将统一设置应用到面板（不触发 onSettingsChange 回调）
   */
  applySettings(settings: UserSettings): void {
    this.settings = normalizeUserSettings(settings)
    this.applySettingsToDOM()
  }

  /**
   * 监听统一设置变更
   */
  onSettingsChange(handler: ((settings: UserSettings) => void) | null): void {
    this.settingsChangeHandler = handler
  }

  /**
   * 展开面板并打开统一设置视图
   */
  openSettings(): void {
    if (this.destroyed) {
      return
    }
    if (this.settings.collapsed) {
      this.settings.collapsed = false
      this.applyCollapsedToDOM()
    }
    this.settingsOpen = true
    this.elements.settingsContainer.hidden = false
    this.elements.panel.dataset.settingsOpen = 'true'
    this.elements.settingsButton.classList.add('lt-icon-btn--active')
    this.elements.settingsButton.setAttribute('aria-expanded', 'true')
    this.elements.opacityRange.focus()
  }

  /**
   * 关闭统一设置视图
   */
  closeSettings(): void {
    this.settingsOpen = false
    this.clearOpacityPreview()
    this.elements.settingsContainer.hidden = true
    delete this.elements.panel.dataset.settingsOpen
    this.elements.settingsButton.classList.remove('lt-icon-btn--active')
    this.elements.settingsButton.setAttribute('aria-expanded', 'false')
  }

  /**
   * 注册销毁时的外部清理回调
   */
  onDestroy(handler: () => void): void {
    if (this.destroyed) {
      handler()
      return
    }
    this.destroyHandlers.push(handler)
  }

  /**
   * 展示面板内二次确认卡片，替代原生 window.confirm()
   */
  requestConfirm(options: ConfirmOptions): Promise<boolean> {
    if (this.destroyed) {
      return Promise.resolve(false)
    }

    if (this.pendingConfirmResolve) {
      this.resolvePendingConfirm(false)
    }

    if (this.settings.collapsed) {
      this.setCollapsed(false)
    }

    const { confirmContainer, confirmTitle, confirmMessage, confirmOkButton, confirmCancelButton } = this.elements

    confirmTitle.textContent = options.title
    confirmMessage.textContent = options.message
    confirmOkButton.textContent = options.confirmText ?? '确认'
    confirmCancelButton.textContent = options.cancelText ?? '取消'
    confirmOkButton.classList.toggle('lt-btn--danger', Boolean(options.danger))
    confirmContainer.hidden = false
    this.elements.panel.dataset.confirming = 'true'

    const focusTarget = options.danger ? confirmCancelButton : confirmOkButton
    focusTarget.focus()

    return new Promise<boolean>((resolve) => {
      this.pendingConfirmResolve = resolve
    })
  }

  /**
   * 获取主操作按钮元素
   */
  getButton(): HTMLButtonElement {
    return this.elements.button
  }

  /**
   * 获取 Shadow DOM 宿主元素
   */
  getHost(): HTMLDivElement {
    return this.elements.host
  }

  /**
   * 获取日志列表元素
   */
  getMessageList(): HTMLUListElement {
    return this.elements.messageList
  }

  /**
   * 清理全部定时器、事件监听、挂起确认并移除宿主元素
   */
  destroy(): void {
    if (this.destroyed)
      return
    this.destroyed = true

    if (this.updateTimer !== null) {
      clearTimeout(this.updateTimer)
      this.updateTimer = null
    }
    this.clearOpacityPreview()

    this.messageQueue = []
    this.resolvePendingConfirm(false)
    this.cancelHandler = null
    this.speedModeChangeHandler = null
    this.collapsedChangeHandler = null
    this.settingsChangeHandler = null

    ButtonAnimator.cancel(this.elements.button)
    ButtonAnimator.cancel(this.elements.cancelButton)

    this.elements.settingsButton.removeEventListener('click', this.onSettingsButtonClick)
    this.elements.settingsCloseButton.removeEventListener('click', this.onSettingsCloseClick)
    this.elements.settingsResetButton.removeEventListener('click', this.onSettingsResetClick)
    this.elements.settingsContainer.removeEventListener('keydown', this.onSettingsKeyDown)
    this.elements.opacityRange.removeEventListener('input', this.onOpacityRangeInput)
    this.elements.hoverRestoreCheckbox.removeEventListener('change', this.onHoverRestoreChange)
    this.elements.collapsedCheckbox.removeEventListener('change', this.onCollapsedCheckboxChange)
    this.elements.collapseButton.removeEventListener('click', this.onCollapseClick)
    this.elements.clearButton.removeEventListener('click', this.onClearClick)
    this.elements.cancelButton.removeEventListener('click', this.onCancelClick)
    this.elements.confirmOkButton.removeEventListener('click', this.onConfirmOkClick)
    this.elements.confirmCancelButton.removeEventListener('click', this.onConfirmCancelClick)
    this.elements.confirmContainer.removeEventListener('keydown', this.onConfirmKeyDown)

    for (const option of SPEED_MODE_OPTIONS) {
      this.elements.speedButtons[option.mode].removeEventListener('click', this.speedButtonHandlers[option.mode])
      this.elements.claimSpeedButtons[option.mode].removeEventListener('click', this.claimSpeedButtonHandlers[option.mode])
      this.elements.abandonSpeedButtons[option.mode].removeEventListener('click', this.abandonSpeedButtonHandlers[option.mode])
    }

    for (const option of PANEL_SIZE_OPTIONS) {
      this.elements.sizeButtons[option.size].removeEventListener('click', this.sizeButtonHandlers[option.size])
    }

    for (const [btn, handler] of this.opacityPresetHandlers) {
      btn.removeEventListener('click', handler)
    }
    this.opacityPresetHandlers.clear()

    const handlers = this.destroyHandlers
    this.destroyHandlers = []
    for (const handler of handlers) {
      try {
        handler()
      }
      catch {
        // 忽略外部销毁回调异常
      }
    }

    this.elements.host.remove()
  }

  private flushMessages(): void {
    this.updateTimer = null

    if (this.messageQueue.length === 0)
      return

    const { messageList } = this.elements
    const shouldScroll = this.isNearBottom(messageList)
    let batch = this.messageQueue
    this.messageQueue = []

    if (batch.length > this.maxLogItems) {
      const overflow = batch.length - this.maxLogItems
      this.trimmedCount += overflow
      batch = batch.slice(overflow)
      messageList.replaceChildren()
    }

    const animate = batch.length <= ANIMATED_ITEM_THRESHOLD
    const fragment = document.createDocumentFragment()

    for (const entry of batch) {
      fragment.appendChild(UICreator.createMessageItem(entry.message, entry.level, animate))
    }

    messageList.appendChild(fragment)

    while (messageList.childElementCount > this.maxLogItems && messageList.firstElementChild) {
      messageList.firstElementChild.remove()
      this.trimmedCount += 1
    }

    this.updateLogNotice()

    if (shouldScroll) {
      messageList.scrollTop = messageList.scrollHeight
    }
  }

  private isNearBottom(element: HTMLElement): boolean {
    if (element.scrollHeight <= element.clientHeight)
      return true
    return element.scrollHeight - element.scrollTop - element.clientHeight <= AUTO_SCROLL_THRESHOLD_PX
  }

  private updateLogNotice(): void {
    const { logNotice } = this.elements
    if (this.trimmedCount > 0) {
      logNotice.hidden = false
      logNotice.textContent = `已省略 ${this.trimmedCount} 条更早日志`
    }
    else {
      logNotice.hidden = true
      logNotice.textContent = ''
    }
  }

  private updateSetting<K extends keyof UserSettings>(key: K, value: UserSettings[K]): void {
    if (this.destroyed || this.settings[key] === value) {
      return
    }
    this.settings[key] = value
    this.applySettingsToDOM()
    this.emitSettingsChange()
  }

  private emitSettingsChange(): void {
    this.settingsChangeHandler?.(this.getSettings())
  }

  private applySettingsToDOM(): void {
    this.applyCollapsedToDOM()
    this.applyOpacityToDOM()
    this.elements.panel.dataset.size = this.settings.panelSize
    this.elements.hoverRestoreCheckbox.checked = this.settings.hoverRestoreOpacity
    this.elements.collapsedCheckbox.checked = this.settings.collapsed

    for (const option of PANEL_SIZE_OPTIONS) {
      const btn = this.elements.sizeButtons[option.size]
      const active = option.size === this.settings.panelSize
      btn.setAttribute('aria-checked', String(active))
      btn.classList.toggle('lt-settings-seg-btn--active', active)
    }

    for (const option of SPEED_MODE_OPTIONS) {
      const claimBtn = this.elements.claimSpeedButtons[option.mode]
      const claimActive = option.mode === this.settings.claimSpeedMode
      claimBtn.setAttribute('aria-checked', String(claimActive))
      claimBtn.classList.toggle('lt-settings-seg-btn--active', claimActive)

      const abandonBtn = this.elements.abandonSpeedButtons[option.mode]
      const abandonActive = option.mode === this.settings.abandonSpeedMode
      abandonBtn.setAttribute('aria-checked', String(abandonActive))
      abandonBtn.classList.toggle('lt-settings-seg-btn--active', abandonActive)
    }
  }

  private applyCollapsedToDOM(): void {
    const { panel, collapseButton, collapsedCheckbox } = this.elements
    const collapsed = this.settings.collapsed
    panel.classList.toggle('lt-panel--collapsed', collapsed)
    collapseButton.setAttribute('aria-expanded', String(!collapsed))
    collapseButton.setAttribute('aria-label', collapsed ? '展开面板' : '折叠面板')
    collapseButton.title = collapsed ? '展开面板' : '折叠面板'
    collapseButton.textContent = collapsed ? '+' : '−'
    collapsedCheckbox.checked = collapsed
  }

  private applyOpacityToDOM(): void {
    const { panel, opacityRange, opacityValueEl, opacityPresetButtons } = this.elements
    const percent = clampOpacity(this.settings.opacity, DEFAULT_USER_SETTINGS.opacity)
    this.settings.opacity = percent
    panel.style.setProperty('--lt-idle-opacity', String(percent / 100))
    panel.dataset.hoverRestore = String(this.settings.hoverRestoreOpacity)
    opacityRange.value = String(percent)
    opacityValueEl.textContent = `${percent}%`

    for (const preset of opacityPresetButtons) {
      const active = preset.value === percent
      preset.button.setAttribute('aria-pressed', String(active))
      preset.button.classList.toggle('lt-settings-seg-btn--active', active)
    }
  }

  private triggerOpacityPreview(): void {
    this.clearOpacityPreview()
    this.elements.panel.dataset.previewOpacity = 'true'
    this.previewTimer = window.setTimeout(() => {
      this.previewTimer = null
      delete this.elements.panel.dataset.previewOpacity
    }, OPACITY_PREVIEW_MS)
  }

  private clearOpacityPreview(): void {
    if (this.previewTimer !== null) {
      clearTimeout(this.previewTimer)
      this.previewTimer = null
    }
    delete this.elements.panel.dataset.previewOpacity
  }

  private selectSpeedMode(mode: SpeedMode): void {
    if (this.destroyed || this.elements.speedButtons[mode].disabled) {
      return
    }
    if (this.speedMode === mode) {
      return
    }
    this.speedMode = mode
    this.applySpeedModeUI()
    this.speedModeChangeHandler?.(mode)
  }

  private applySpeedModeUI(): void {
    for (const option of SPEED_MODE_OPTIONS) {
      const btn = this.elements.speedButtons[option.mode]
      const active = option.mode === this.speedMode
      btn.setAttribute('aria-checked', String(active))
      btn.classList.toggle('lt-speed-btn--active', active)
    }
  }

  private resolvePendingConfirm(confirmed: boolean): void {
    const resolve = this.pendingConfirmResolve
    this.pendingConfirmResolve = null
    this.elements.confirmContainer.hidden = true
    delete this.elements.panel.dataset.confirming
    if (resolve) {
      resolve(confirmed)
    }
  }
}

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

    // Header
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

    // Body
    const body = document.createElement('div')
    body.className = 'lt-body'

    // Actions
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

    // Speed selector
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

    // Unified settings drawer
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

    // Opacity row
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

    // Toggle: hover restore opacity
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

    // Toggle: default collapsed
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

    // Panel size row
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

    // Default claim speed
    const claimSpeedRow = document.createElement('div')
    claimSpeedRow.className = 'lt-settings-row'
    const claimSpeedLabel = document.createElement('span')
    claimSpeedLabel.className = 'lt-settings-label'
    claimSpeedLabel.textContent = '默认领种节奏'
    const { group: claimSpeedGroup, buttons: claimSpeedButtons } = createSegmentedSpeedGroup('默认领种节奏', 'claimSpeed')
    claimSpeedRow.appendChild(claimSpeedLabel)
    claimSpeedRow.appendChild(claimSpeedGroup)

    // Default abandon speed
    const abandonSpeedRow = document.createElement('div')
    abandonSpeedRow.className = 'lt-settings-row'
    const abandonSpeedLabel = document.createElement('span')
    abandonSpeedLabel.className = 'lt-settings-label'
    abandonSpeedLabel.textContent = '默认弃种节奏'
    const { group: abandonSpeedGroup, buttons: abandonSpeedButtons } = createSegmentedSpeedGroup('默认弃种节奏', 'abandonSpeed')
    abandonSpeedRow.appendChild(abandonSpeedLabel)
    abandonSpeedRow.appendChild(abandonSpeedGroup)

    // Settings footer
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

    // Progress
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

    // In-panel confirm card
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

    // Stats summary
    const statsList = document.createElement('ul')
    statsList.className = 'lt-stats'
    statsList.setAttribute('role', 'status')
    statsList.setAttribute('aria-live', 'polite')
    statsList.setAttribute('aria-label', '统计摘要')

    // Log section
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

    body.appendChild(actions)
    body.appendChild(speedControl)
    body.appendChild(settingsContainer)
    body.appendChild(progressContainer)
    body.appendChild(confirmContainer)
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
      progressContainer,
      progressBar,
      progressFill,
      progressLabel,
      progressText,
      confirmContainer,
      confirmTitle,
      confirmMessage,
      confirmOkButton,
      confirmCancelButton,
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

/**
 * 按钮气泡动画控制器
 * 使用 WeakMap 追踪每元素定时器，避免连点时旧定时器提前清除动画类
 */
export class ButtonAnimator {
  private static readonly timers = new WeakMap<HTMLElement, number>()

  /**
   * 触发按钮气泡动画
   */
  static animate(event: MouseEvent): void {
    const target = event.currentTarget instanceof HTMLElement
      ? event.currentTarget
      : event.target instanceof HTMLElement
        ? event.target
        : null

    if (!target)
      return

    ButtonAnimator.cancel(target)

    // 强制重绘以重新触发 CSS keyframes
    void target.offsetWidth

    target.classList.add(ANIMATE_CLASS)

    const timer = window.setTimeout(() => {
      target.classList.remove(ANIMATE_CLASS)
      ButtonAnimator.timers.delete(target)
    }, ANIMATION_DURATION_MS)

    ButtonAnimator.timers.set(target, timer)
  }

  /**
   * 取消元素上挂起的气泡动画定时器并移除动画类
   */
  static cancel(element: HTMLElement): void {
    const existingTimer = ButtonAnimator.timers.get(element)
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer)
      ButtonAnimator.timers.delete(element)
    }
    element.classList.remove(ANIMATE_CLASS)
  }
}
