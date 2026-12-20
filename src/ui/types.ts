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
  updateProgress: (current: number, total: number, label?: string) => void
  addMessage: (message: string, level?: LogLevel) => void
  flush: () => void
  clearMessages: () => void
  showStats: (stats: Record<string, number>) => void
  setDisabled: (disabled: boolean) => void
  setOnCancel: (handler: (() => void) | null) => void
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
  collapseButton: HTMLButtonElement
  clearButton: HTMLButtonElement
  button: HTMLButtonElement
  cancelButton: HTMLButtonElement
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
