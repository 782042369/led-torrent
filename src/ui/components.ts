/*
 * @Description: Shadow DOM UI 组件（UIManager / UICreator / ButtonAnimator）
 */

import panelStyles from '@/styles/led-torrent.scss?inline'

import type { ConfirmOptions, IUIManager, LogLevel, UIPanelElements, UIStatus } from './types'

export const DEFAULT_MAX_LOG_ITEMS = 200

const ROOT_DATA_ATTR = 'data-led-torrent-root'
const FLUSH_INTERVAL_MS = 50
const FLUSH_BATCH_THRESHOLD = 30
const ANIMATED_ITEM_THRESHOLD = 10
const AUTO_SCROLL_THRESHOLD_PX = 24
const ANIMATION_DURATION_MS = 750
const ANIMATE_CLASS = 'lt-btn--animate'

const BUSY_STATUSES: ReadonlySet<UIStatus> = new Set(['loading', 'running', 'cancelling'])

interface QueuedLogEntry {
  message: string
  level: LogLevel
}

/**
 * UI 管理器
 * 基于 Shadow DOM 管理操作面板状态、进度、确认框、统计摘要与节流批量日志
 */
export class UIManager implements IUIManager {
  private readonly elements: UIPanelElements
  private readonly maxLogItems: number
  private messageQueue: QueuedLogEntry[] = []
  private updateTimer: number | null = null
  private trimmedCount = 0
  private collapsed = false
  private destroyed = false
  private cancelHandler: (() => void) | null = null
  private pendingConfirmResolve: ((confirmed: boolean) => void) | null = null

  private readonly onCollapseClick = (): void => {
    this.setCollapsed(!this.collapsed)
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

    this.elements.collapseButton.addEventListener('click', this.onCollapseClick)
    this.elements.clearButton.addEventListener('click', this.onClearClick)
    this.elements.cancelButton.addEventListener('click', this.onCancelClick)
    this.elements.confirmOkButton.addEventListener('click', this.onConfirmOkClick)
    this.elements.confirmCancelButton.addEventListener('click', this.onConfirmCancelClick)
    this.elements.confirmContainer.addEventListener('keydown', this.onConfirmKeyDown)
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
   * 更新可视化进度区（分子 / 分母 + 百分比 + 阶段标签）
   */
  updateProgress(current: number, total: number, label?: string): void {
    const safeTotal = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0
    const rawCurrent = Number.isFinite(current) ? Math.max(0, Math.floor(current)) : 0
    const safeCurrent = safeTotal > 0 ? Math.min(rawCurrent, safeTotal) : rawCurrent
    const percent = safeTotal > 0 ? Math.round((safeCurrent / safeTotal) * 100) : 0
    const formatted = `${safeCurrent} / ${safeTotal} (${percent}%)`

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
   * 展示面板内二次确认卡片，替代原生 window.confirm()
   */
  requestConfirm(options: ConfirmOptions): Promise<boolean> {
    if (this.destroyed) {
      return Promise.resolve(false)
    }

    if (this.pendingConfirmResolve) {
      this.resolvePendingConfirm(false)
    }

    if (this.collapsed) {
      this.setCollapsed(false)
    }

    const { confirmContainer, confirmTitle, confirmMessage, confirmOkButton, confirmCancelButton } = this.elements

    confirmTitle.textContent = options.title
    confirmMessage.textContent = options.message
    confirmOkButton.textContent = options.confirmText ?? '确认'
    confirmCancelButton.textContent = options.cancelText ?? '取消'
    confirmOkButton.classList.toggle('lt-btn--danger', Boolean(options.danger))
    confirmContainer.hidden = false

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

    this.messageQueue = []
    this.resolvePendingConfirm(false)
    this.cancelHandler = null

    ButtonAnimator.cancel(this.elements.button)
    ButtonAnimator.cancel(this.elements.cancelButton)

    this.elements.collapseButton.removeEventListener('click', this.onCollapseClick)
    this.elements.clearButton.removeEventListener('click', this.onClearClick)
    this.elements.cancelButton.removeEventListener('click', this.onCancelClick)
    this.elements.confirmOkButton.removeEventListener('click', this.onConfirmOkClick)
    this.elements.confirmCancelButton.removeEventListener('click', this.onConfirmCancelClick)
    this.elements.confirmContainer.removeEventListener('keydown', this.onConfirmKeyDown)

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

  private setCollapsed(collapsed: boolean): void {
    this.collapsed = collapsed
    const { panel, collapseButton } = this.elements
    panel.classList.toggle('lt-panel--collapsed', collapsed)
    collapseButton.setAttribute('aria-expanded', String(!collapsed))
    collapseButton.setAttribute('aria-label', collapsed ? '展开面板' : '折叠面板')
    collapseButton.title = collapsed ? '展开面板' : '折叠面板'
    collapseButton.textContent = collapsed ? '+' : '−'
  }

  private resolvePendingConfirm(confirmed: boolean): void {
    const resolve = this.pendingConfirmResolve
    this.pendingConfirmResolve = null
    this.elements.confirmContainer.hidden = true
    if (resolve) {
      resolve(confirmed)
    }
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

    const clearButton = document.createElement('button')
    clearButton.type = 'button'
    clearButton.className = 'lt-icon-btn'
    clearButton.setAttribute('aria-label', '清空日志')
    clearButton.title = '清空日志'
    clearButton.textContent = '清'

    const collapseButton = document.createElement('button')
    collapseButton.type = 'button'
    collapseButton.className = 'lt-icon-btn'
    collapseButton.setAttribute('aria-label', '折叠面板')
    collapseButton.setAttribute('aria-expanded', 'true')
    collapseButton.title = '折叠面板'
    collapseButton.textContent = '−'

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
      collapseButton,
      clearButton,
      button,
      cancelButton,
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
