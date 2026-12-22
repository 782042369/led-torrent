/**
 * 面板设置常量、规范化与时间格式化工具
 */

import type { PanelSize, SpeedMode, UserSettings } from './types'

export const MIN_OPACITY = 20
export const MAX_OPACITY = 100

export const OPACITY_PRESETS: readonly number[] = [30, 60, 100]

export const SPEED_MODE_OPTIONS: ReadonlyArray<{ mode: SpeedMode, label: string, title: string }> = [
  { mode: 'safe', label: '稳健', title: '2 并发 · 拟人慢速（约 60 次/分，适合风控较严站点）' },
  { mode: 'balanced', label: '均衡', title: '3 并发 · 拟人节奏 + 自动降速（约 135 次/分，推荐）' },
  { mode: 'fast', label: '极速', title: '5 并发 · 快速拟人 + 自动降速（约 240 次/分）' },
]

export const PANEL_SIZE_OPTIONS: ReadonlyArray<{ size: PanelSize, label: string, title: string }> = [
  { size: 'mini', label: '迷你', title: '最紧凑（折叠态仅留状态点与 +）' },
  { size: 'compact', label: '紧凑', title: '推荐宽度，遮挡较少' },
  { size: 'normal', label: '标准', title: '更宽的日志与文字空间' },
]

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

/**
 * 将透明度数值钳制在 20..100 整数范围，非法值回落到 fallback
 */
export function clampOpacity(value: unknown, fallback: number): number {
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
    collapsed: typeof record.collapsed === 'boolean'
      ? record.collapsed
      : DEFAULT_USER_SETTINGS.collapsed,
    opacity: clampOpacity(record.opacity, DEFAULT_USER_SETTINGS.opacity),
    hoverRestoreOpacity: typeof record.hoverRestoreOpacity === 'boolean'
      ? record.hoverRestoreOpacity
      : DEFAULT_USER_SETTINGS.hoverRestoreOpacity,
    panelSize: isValidPanelSize(record.panelSize)
      ? record.panelSize
      : DEFAULT_USER_SETTINGS.panelSize,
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
