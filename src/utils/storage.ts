/*
 * @Description: 跨站点持久化存储工具（优先使用 GM_getValue / GM_setValue，降级到 localStorage）
 */

const UNSET_SENTINEL = '__LED_TORRENT_UNSET__'

interface GMStorageGlobal {
  GM_getValue?: <T>(key: string, defaultValue?: T) => T
  GM_setValue?: (key: string, value: unknown) => void
}

function getGMStorage(): GMStorageGlobal {
  return globalThis as unknown as GMStorageGlobal
}

function readLocalStorage<T>(key: string): { found: boolean, value?: T } {
  try {
    const raw = globalThis.localStorage?.getItem(key)
    if (raw === null || raw === undefined) {
      return { found: false }
    }
    try {
      return { found: true, value: JSON.parse(raw) as T }
    }
    catch {
      return { found: true, value: raw as unknown as T }
    }
  }
  catch {
    return { found: false }
  }
}

/**
 * 读取跨站点持久化值
 * - 优先读取油猴全局存储 GM_getValue（跨所有域名共享）
 * - 未命中时平滑回退到 localStorage（兼容旧版本遗留配置）
 */
export function getPersistedValue<T>(key: string, defaultValue: T): T {
  try {
    const gmGet = getGMStorage().GM_getValue
    if (typeof gmGet === 'function') {
      const value = gmGet<T | typeof UNSET_SENTINEL>(key, UNSET_SENTINEL)
      if (value !== UNSET_SENTINEL && value !== undefined) {
        return value
      }
    }
  }
  catch {
    // GM 存储异常时继续尝试降级读取 localStorage
  }

  const local = readLocalStorage<T>(key)
  return local.found && local.value !== undefined ? local.value : defaultValue
}

/**
 * 写入跨站点持久化值
 * - 优先写入油猴全局存储 GM_setValue（跨所有域名共享）
 * - GM 不可用时降级写入 localStorage
 */
export function setPersistedValue<T>(key: string, value: T): void {
  try {
    const gmSet = getGMStorage().GM_setValue
    if (typeof gmSet === 'function') {
      gmSet(key, value)
      return
    }
  }
  catch {
    // GM 写入失败时尝试降级写入 localStorage
  }

  try {
    const serialized = typeof value === 'string' ? value : JSON.stringify(value)
    globalThis.localStorage?.setItem(key, serialized)
  }
  catch {
    // 忽略无痕模式或存储受限异常
  }
}
