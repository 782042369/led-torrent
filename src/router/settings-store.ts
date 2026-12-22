/**
 * 跨站点统一设置持久化与旧版配置迁移（经油猴 GM_* 存储全站同步）
 */

import type { UserSettings } from '@/ui'

import { DEFAULT_USER_SETTINGS, normalizeUserSettings } from '@/ui'
import { getPersistedValue, setPersistedValue, watchPersistedValue } from '@/utils'

export const SETTINGS_STORAGE_KEY = 'led-torrent:settings:v1'

const LEGACY_CLAIM_SPEED_KEY = 'led-torrent:speed-mode:claim'
const LEGACY_ABANDON_SPEED_KEY = 'led-torrent:speed-mode:abandon'
const LEGACY_COLLAPSED_KEY = 'led-torrent:panel-collapsed'
const LEGACY_OPACITY_KEY = 'led-torrent:panel-opacity'

const LEGACY_OPACITY_MAP: Record<string, number> = {
  solid: 100,
  medium: 65,
  low: 35,
}

/**
 * 读取跨站点统一设置；若不存在则自动平滑迁移旧版独立配置键
 */
export function loadUnifiedSettings(): UserSettings {
  const stored = getPersistedValue<unknown>(SETTINGS_STORAGE_KEY, null)
  if (stored !== null && typeof stored === 'object') {
    return normalizeUserSettings(stored)
  }

  // 平滑迁移 v1.9.0 / v1.10.0 旧版独立配置键
  const legacyOpacity = getPersistedValue<unknown>(LEGACY_OPACITY_KEY, undefined)
  const mappedOpacity = typeof legacyOpacity === 'string' && legacyOpacity in LEGACY_OPACITY_MAP
    ? LEGACY_OPACITY_MAP[legacyOpacity]
    : typeof legacyOpacity === 'number'
      ? legacyOpacity
      : DEFAULT_USER_SETTINGS.opacity

  return normalizeUserSettings({
    collapsed: getPersistedValue<unknown>(LEGACY_COLLAPSED_KEY, DEFAULT_USER_SETTINGS.collapsed),
    opacity: mappedOpacity,
    claimSpeedMode: getPersistedValue<unknown>(LEGACY_CLAIM_SPEED_KEY, DEFAULT_USER_SETTINGS.claimSpeedMode),
    abandonSpeedMode: getPersistedValue<unknown>(LEGACY_ABANDON_SPEED_KEY, DEFAULT_USER_SETTINGS.abandonSpeedMode),
  })
}

/**
 * 保存跨站点统一设置
 */
export function saveUnifiedSettings(settings: UserSettings): void {
  setPersistedValue(SETTINGS_STORAGE_KEY, settings)
}

/**
 * 监听其他标签页/站点的统一设置变更，返回取消监听函数
 */
export function watchUnifiedSettings(listener: (settings: UserSettings) => void): () => void {
  return watchPersistedValue<unknown>(SETTINGS_STORAGE_KEY, (rawValue) => {
    listener(normalizeUserSettings(rawValue))
  })
}
