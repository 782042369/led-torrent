/**
 * UI 组件和类型契约统一导出入口
 */

export { ButtonAnimator } from './animator'
export { DEFAULT_MAX_LOG_ITEMS, UIManager } from './manager'
export { UICreator } from './panel-builder'
export { DEFAULT_USER_SETTINGS, formatEta, normalizeUserSettings } from './settings'
export type {
  ConfirmOptions,
  IUIManager,
  LogLevel,
  PanelOpacity,
  PanelSize,
  SpeedMode,
  UIPanelElements,
  UIStatus,
  UserSettings,
} from './types'
