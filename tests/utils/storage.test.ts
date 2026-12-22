/*
 * @Description: 跨站点持久化存储、多标签页监听与油猴菜单单元测试
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  getPersistedValue,
  registerMenuCommand,
  setPersistedValue,
  watchPersistedValue,
} from '@/utils/storage'

interface GMGlobal {
  GM_getValue?: <T>(key: string, defaultValue?: T) => T
  GM_setValue?: (key: string, value: unknown) => void
  GM_addValueChangeListener?: (
    key: string,
    listener: (name: string, oldValue: unknown, newValue: unknown, remote: boolean) => void,
  ) => string | number
  GM_removeValueChangeListener?: (listenerId: string | number) => void
  GM_registerMenuCommand?: (caption: string, onClick: () => void) => string | number
}

function getGMGlobal(): GMGlobal {
  return globalThis as unknown as GMGlobal
}

describe('utils - storage', () => {
  beforeEach(() => {
    globalThis.localStorage.clear()
    const g = getGMGlobal()
    delete g.GM_getValue
    delete g.GM_setValue
    delete g.GM_addValueChangeListener
    delete g.GM_removeValueChangeListener
    delete g.GM_registerMenuCommand
  })

  afterEach(() => {
    const g = getGMGlobal()
    delete g.GM_getValue
    delete g.GM_setValue
    delete g.GM_addValueChangeListener
    delete g.GM_removeValueChangeListener
    delete g.GM_registerMenuCommand
    vi.restoreAllMocks()
  })

  it('优先使用 GM_getValue / GM_setValue 实现跨站点共享存储', () => {
    const store = new Map<string, unknown>()
    const gmGet = vi.fn((key: string, fallback?: unknown) => (
      store.has(key)
        ? store.get(key)
        : fallback
    ))
    const gmSet = vi.fn((key: string, value: unknown) => {
      store.set(key, value)
    })

    getGMGlobal().GM_getValue = gmGet as GMGlobal['GM_getValue']
    getGMGlobal().GM_setValue = gmSet

    expect(getPersistedValue('panel-collapsed', false)).toBe(false)

    setPersistedValue('panel-collapsed', true)
    expect(gmSet).toHaveBeenCalledWith('panel-collapsed', true)
    expect(getPersistedValue('panel-collapsed', false)).toBe(true)
    expect(globalThis.localStorage.getItem('panel-collapsed')).toBeNull()
  })

  it('gM 未命中时平滑回退读取旧 localStorage 纯字符串或 JSON 值', () => {
    const store = new Map<string, unknown>()
    getGMGlobal().GM_getValue = ((key: string, fallback?: unknown) => (
      store.has(key)
        ? store.get(key)
        : fallback
    )) as GMGlobal['GM_getValue']

    globalThis.localStorage.setItem('led-torrent:speed-mode:claim', 'fast')
    globalThis.localStorage.setItem('led-torrent:panel-collapsed', 'true')

    expect(getPersistedValue('led-torrent:speed-mode:claim', 'balanced')).toBe('fast')
    expect(getPersistedValue('led-torrent:panel-collapsed', false)).toBe(true)
  })

  it('gM 不存在时降级读写 localStorage', () => {
    setPersistedValue('led-torrent:panel-opacity', 'low')
    expect(globalThis.localStorage.getItem('led-torrent:panel-opacity')).toBe('low')
    expect(getPersistedValue('led-torrent:panel-opacity', 'solid')).toBe('low')

    setPersistedValue('led-torrent:panel-collapsed', true)
    expect(globalThis.localStorage.getItem('led-torrent:panel-collapsed')).toBe('true')
    expect(getPersistedValue('led-torrent:panel-collapsed', false)).toBe(true)
  })

  it('gM API 抛出异常时安全回退到 localStorage 或默认值', () => {
    getGMGlobal().GM_getValue = () => {
      throw new Error('gm read failed')
    }
    getGMGlobal().GM_setValue = () => {
      throw new Error('gm write failed')
    }

    expect(getPersistedValue('missing-key', 'fallback')).toBe('fallback')

    setPersistedValue('fallback-key', 'medium')
    expect(getPersistedValue('fallback-key', 'solid')).toBe('medium')
  })

  it('watchPersistedValue 支持监听跨标签页变更并清理监听器', () => {
    let capturedListener: ((name: string, oldValue: unknown, newValue: unknown, remote: boolean) => void) | undefined
    const removeMock = vi.fn()

    getGMGlobal().GM_addValueChangeListener = vi.fn((_key, cb) => {
      capturedListener = cb
      return 'listener-1'
    })
    getGMGlobal().GM_removeValueChangeListener = removeMock

    const onChange = vi.fn()
    const stop = watchPersistedValue<{ opacity: number }>('settings', onChange)

    capturedListener?.('settings', { opacity: 100 }, { opacity: 35 }, true)
    expect(onChange).toHaveBeenCalledWith({ opacity: 35 })

    // undefined 不应触发回调
    capturedListener?.('settings', { opacity: 35 }, undefined, true)
    expect(onChange).toHaveBeenCalledTimes(1)

    stop()
    expect(removeMock).toHaveBeenCalledWith('listener-1')
  })

  it('registerMenuCommand 安全调用 GM_registerMenuCommand 并在缺失/异常时静默忽略', () => {
    expect(() => registerMenuCommand('菜单', vi.fn())).not.toThrow()

    const registerMock = vi.fn(() => 'menu-1')
    getGMGlobal().GM_registerMenuCommand = registerMock
    const onClick = vi.fn()

    registerMenuCommand('⚙️ 设置', onClick)
    expect(registerMock).toHaveBeenCalledWith('⚙️ 设置', onClick)
  })
})
