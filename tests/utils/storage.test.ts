/*
 * @Description: 跨站点持久化存储工具单元测试
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getPersistedValue, setPersistedValue } from '@/utils/storage'

interface GMGlobal {
  GM_getValue?: <T>(key: string, defaultValue?: T) => T
  GM_setValue?: (key: string, value: unknown) => void
}

function getGMGlobal(): GMGlobal {
  return globalThis as unknown as GMGlobal
}

describe('utils - storage', () => {
  beforeEach(() => {
    globalThis.localStorage.clear()
    delete getGMGlobal().GM_getValue
    delete getGMGlobal().GM_setValue
  })

  afterEach(() => {
    delete getGMGlobal().GM_getValue
    delete getGMGlobal().GM_setValue
    vi.restoreAllMocks()
  })

  it('优先使用 GM_getValue / GM_setValue 实现跨站点共享存储', () => {
    const store = new Map<string, unknown>()
    const gmGet = vi.fn((key: string, fallback?: unknown) => (
      store.has(key) ? store.get(key) : fallback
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
    getGMGlobal().GM_getValue = <T>(key: string, fallback?: T): T => (
      store.has(key) ? store.get(key) as T : fallback as T
    )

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
})
