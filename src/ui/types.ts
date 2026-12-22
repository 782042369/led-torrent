/*
 * @Description: UI 模块公共类型与契约定义
 */

/**
 * UI 面板运行状态
 */
export type UIStatus
  = | 'idle'
    | 'loading'
    | 'running'
    | 'cancelling'
    | 'success'
    | 'error'
    | 'cancelled'

/**
 * 日志消息级别
 */
export type LogLevel = 'info' | 'success' | 'warning' | 'error'

/**
 * 速度档位标识（与 core 层保持一致，避免 ui 层反向依赖 core）
 */
export type SpeedMode = 'safe' | 'balanced' | 'fast'

/**
 * 面板透明度档位（兼容旧版枚举迁移）
 */
export type PanelOpacity = 'solid' | 'medium' | 'low'

/**
 * 面板尺寸预设
 */
export type PanelSize = 'mini' | 'compact' | 'normal'

/**
 * 跨站点统一设置模型
 */
export interface UserSettings {
  collapsed: boolean
  opacity: number
  hoverRestoreOpacity: boolean
  panelSize: PanelSize
  claimSpeedMode: SpeedMode
  abandonSpeedMode: SpeedMode
}

/**
 * 面板内二次确认配置
 */
export interface ConfirmOptions {
  title: string
  message: string
  confirmText?: string
  cancelText?: string
  danger?: boolean
}

/**
 * UI 管理器接口契约
 */
export interface IUIManager {
  setTitle: (title: string) => void
  setStatus: (status: UIStatus, buttonText?: string) => void
  updateButton: (text: string) => void
  updateProgress: (current: number, total: number, label?: string, etaSeconds?: number | null) => void
  addMessage: (message: string, level?: LogLevel) => void
  flush: () => void
  clearMessages: () => void
  showStats: (stats: Record<string, number>) => void
  setDisabled: (disabled: boolean) => void
  setOnCancel: (handler: (() => void) | null) => void
  getSpeedMode: () => SpeedMode
  setSpeedMode: (mode: SpeedMode) => void
  onSpeedModeChange: (handler: ((mode: SpeedMode) => void) | null) => void
  isCollapsed: () => boolean
  setCollapsed: (collapsed: boolean) => void
  onCollapsedChange: (handler: ((collapsed: boolean) => void) | null) => void
  getSettings: () => UserSettings
  applySettings: (settings: UserSettings) => void
  onSettingsChange: (handler: ((settings: UserSettings) => void) | null) => void
  openSettings: () => void
  closeSettings: () => void
  onDestroy: (handler: () => void) => void
  requestConfirm: (options: ConfirmOptions) => Promise<boolean>
  getButton: () => HTMLButtonElement
  getHost: () => HTMLDivElement
  destroy: () => void
}

/**
 * UICreator 创建的面板 DOM 引用集合
 */
export interface UIPanelElements {
  host: HTMLDivElement
  shadowRoot: ShadowRoot
  container: HTMLElement
  panel: HTMLElement
  titleEl: HTMLHeadingElement
  settingsButton: HTMLButtonElement
  collapseButton: HTMLButtonElement
  clearButton: HTMLButtonElement
  button: HTMLButtonElement
  cancelButton: HTMLButtonElement
  speedGroup: HTMLDivElement
  speedButtons: Record<SpeedMode, HTMLButtonElement>
  settingsContainer: HTMLDivElement
  opacityRange: HTMLInputElement
  opacityValueEl: HTMLSpanElement
  opacityPresetButtons: ReadonlyArray<{ value: number, button: HTMLButtonElement }>
  hoverRestoreCheckbox: HTMLInputElement
  collapsedCheckbox: HTMLInputElement
  sizeButtons: Record<PanelSize, HTMLButtonElement>
  claimSpeedButtons: Record<SpeedMode, HTMLButtonElement>
  abandonSpeedButtons: Record<SpeedMode, HTMLButtonElement>
  settingsResetButton: HTMLButtonElement
  settingsCloseButton: HTMLButtonElement
  progressContainer: HTMLDivElement
  progressBar: HTMLDivElement
  progressFill: HTMLDivElement
  progressLabel: HTMLSpanElement
  progressText: HTMLSpanElement
  confirmContainer: HTMLDivElement
  confirmTitle: HTMLParagraphElement
  confirmMessage: HTMLParagraphElement
  confirmOkButton: HTMLButtonElement
  confirmCancelButton: HTMLButtonElement
  statsList: HTMLUListElement
  logNotice: HTMLParagraphElement
  messageList: HTMLUListElement
}
