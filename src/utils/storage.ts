/*
 * @Description: 跨站点持久化存储、多标签页实时同步与油猴菜单工具
 * 优先探测油猴沙箱词法作用域的 GM_* 函数，其次回退 globalThis.GM_*（兼容测试 mock），最后降级 localStorage
 */

declare const GM_getValue: (<T>(key: string, defaultValue?: T) => T) | undefined
declare const GM_setValue: ((key: string, value: unknown) => void) | undefined
declare const GM_addValueChangeListener: (
  (
    key: string,
    listener: (name: string, oldValue: unknown, newValue: unknown, remote: boolean) => void,
  ) => string | number
) | undefined
declare const GM_removeValueChangeListener: ((listenerId: string | number) => void) | undefined
declare const GM_registerMenuCommand: ((caption: string, onClick: () => void) => string | number) | undefined

const UNSET_SENTINEL = '__LED_TORRENT_UNSET__'

type GMGetValueFn = <T>(key: string, defaultValue?: T) => T
type GMSetValueFn = (key: string, value: unknown) => void
type GMAddListenerFn = (
  key: string,
  listener: (name: string, oldValue: unknown, newValue: unknown, remote: boolean) => void,
) => string | number
type GMRemoveListenerFn = (listenerId: string | number) => void
type GMRegisterMenuFn = (caption: string, onClick: () => void) => string | number

interface GMStorageGlobal {
  GM_getValue?: GMGetValueFn
  GM_setValue?: GMSetValueFn
  GM_addValueChangeListener?: GMAddListenerFn
  GM_removeValueChangeListener?: GMRemoveListenerFn
  GM_registerMenuCommand?: GMRegisterMenuFn
}

function getGMGlobal(): GMStorageGlobal {
  return globalThis as unknown as GMStorageGlobal
}

function resolveGMGetValue(): GMGetValueFn | undefined {
  if (typeof GM_getValue === 'function') {
    return GM_getValue
  }
  const candidate = getGMGlobal().GM_getValue
  return typeof candidate === 'function'
    ? candidate
    : undefined
}

function resolveGMSetValue(): GMSetValueFn | undefined {
  if (typeof GM_setValue === 'function') {
    return GM_setValue
  }
  const candidate = getGMGlobal().GM_setValue
  return typeof candidate === 'function'
    ? candidate
    : undefined
}

function resolveGMAddListener(): GMAddListenerFn | undefined {
  if (typeof GM_addValueChangeListener === 'function') {
    return GM_addValueChangeListener
  }
  const candidate = getGMGlobal().GM_addValueChangeListener
  return typeof candidate === 'function'
    ? candidate
    : undefined
}

function resolveGMRemoveListener(): GMRemoveListenerFn | undefined {
  if (typeof GM_removeValueChangeListener === 'function') {
    return GM_removeValueChangeListener
  }
  const candidate = getGMGlobal().GM_removeValueChangeListener
  return typeof candidate === 'function'
    ? candidate
    : undefined
}

function resolveGMRegisterMenu(): GMRegisterMenuFn | undefined {
  if (typeof GM_registerMenuCommand === 'function') {
    return GM_registerMenuCommand
  }
  const candidate = getGMGlobal().GM_registerMenuCommand
  return typeof candidate === 'function'
    ? candidate
    : undefined
}

function readLocalStorage<T>(key: string): { found: boolean, value?: T } {
  try {
    const raw = globalThis.localStorage?.getItem(key)
    if (raw === null || raw === undefined) {
      return { found: false }
    }
    try {
      return {
        found: true,
        value: JSON.parse(raw) as T,
      }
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
 * - 优先读取油猴全局存储 GM_getValue（词法作用域优先，支持跨所有域名共享）
 * - 未命中时平滑回退到 localStorage（兼容旧版本遗留配置）
 */
export function getPersistedValue<T>(key: string, defaultValue: T): T {
  try {
    const gmGet = resolveGMGetValue()
    if (gmGet) {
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
  return local.found && local.value !== undefined
    ? local.value
    : defaultValue
}

/**
 * 写入跨站点持久化值
 * - 优先写入油猴全局存储 GM_setValue（词法作用域优先，支持跨所有域名共享）
 * - GM 不可用时降级写入 localStorage
 */
export function setPersistedValue<T>(key: string, value: T): void {
  try {
    const gmSet = resolveGMSetValue()
    if (gmSet) {
      gmSet(key, value)
      return
    }
  }
  catch {
    // GM 写入失败时尝试降级写入 localStorage
  }

  try {
    const serialized = typeof value === 'string'
      ? value
      : JSON.stringify(value)
    globalThis.localStorage?.setItem(key, serialized)
  }
  catch {
    // 忽略无痕模式或存储受限异常
  }
}

/**
 * 监听跨标签页/跨站点的配置变更，返回取消监听函数
 */
export function watchPersistedValue<T>(
  key: string,
  listener: (newValue: T) => void,
): () => void {
  try {
    const addListener = resolveGMAddListener()
    if (!addListener) {
      return () => {}
    }

    const listenerId = addListener(key, (_name, _oldValue, newValue) => {
      if (newValue !== undefined) {
        listener(newValue as T)
      }
    })

    return () => {
      try {
        const removeListener = resolveGMRemoveListener()
        if (removeListener) {
          removeListener(listenerId)
        }
      }
      catch {
        // 忽略清理异常
      }
    }
  }
  catch {
    return () => {}
  }
}

/**
 * 注册油猴扩展菜单项
 */
export function registerMenuCommand(caption: string, onClick: () => void): void {
  try {
    const register = resolveGMRegisterMenu()
    if (register) {
      register(caption, onClick)
    }
  }
  catch {
    // 忽略不支持菜单命令的宿主环境
  }
}
