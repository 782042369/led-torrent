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
 * 面板透明度档位
 */
export type PanelOpacity = 'solid' | 'medium' | 'low'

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
  getOpacity: () => PanelOpacity
  setOpacity: (opacity: PanelOpacity) => void
  onOpacityChange: (handler: ((opacity: PanelOpacity) => void) | null) => void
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
  opacityButton: HTMLButtonElement
  collapseButton: HTMLButtonElement
  clearButton: HTMLButtonElement
  button: HTMLButtonElement
  cancelButton: HTMLButtonElement
  speedGroup: HTMLDivElement
  speedButtons: Record<SpeedMode, HTMLButtonElement>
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
