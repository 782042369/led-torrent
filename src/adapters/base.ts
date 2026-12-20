/*
 * @Author: yanghongxuan
 * @Date: 2026-01-14 23:10:00
 * @LastEditors: yanghongxuan
 * @LastEditTime: 2026-12-20 00:00:00
 * @Description: 站点适配器基类与公共契约 - 统一分页加载与并发限流批量执行
 */

import type { SpeedMode } from '@/core'
import type { IUIManager } from '@/ui'

import { BatchTaskExecutor, DEFAULTS, getErrorMessage, isAbortError, SPEED_PROFILES } from '@/core'

/**
 * 分页加载选项
 */
export interface LoadOptions {
  signal?: AbortSignal
  maxPages?: number
  onPageProgress?: (page: number) => void
}

/**
 * 种子列表加载结果
 */
export interface LoadTorrentsResult {
  claimableIds: string[]
  claimedIds: string[]
  pagesLoaded: number
}

/**
 * 批量任务执行选项
 */
export interface BatchExecutionOptions {
  signal?: AbortSignal
  maxConcurrency?: number
  requestsPerMinute?: number
  speedMode?: SpeedMode
  adaptive?: boolean
}

/**
 * 批量任务执行汇总结果
 */
export interface BatchExecutionSummary {
  stats: Record<string, number>
  total: number
  completed: number
  aborted: boolean
}

/**
 * 站点适配器统一接口
 */
export interface ISiteAdapter {
  readonly siteName: string
  loadUserTorrents: (userid: string, options?: LoadOptions) => Promise<LoadTorrentsResult>
  handleLedTorrent: (
    ids: readonly string[],
    ui: IUIManager,
    options?: BatchExecutionOptions,
  ) => Promise<BatchExecutionSummary>
}

/**
 * 若 signal 已中止则抛出标准 AbortError
 */
export function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) {
    return
  }
  const reason: unknown = signal.reason
  if (typeof DOMException !== 'undefined' && reason instanceof DOMException && reason.name === 'AbortError') {
    throw reason
  }
  const message = reason instanceof Error && reason.message
    ? reason.message
    : typeof reason === 'string' && reason
      ? reason
      : 'The operation was aborted.'
  throw new DOMException(message, 'AbortError')
}

/**
 * 站点适配器基类
 * 提供带 maxPages / AbortSignal 保护的分页加载与单一并发限流批量执行
 */
export abstract class BaseSiteAdapter implements ISiteAdapter {
  abstract readonly siteName: string

  /**
   * 子类实现：获取指定页的 HTML 数据
   */
  protected abstract fetchPageData(
    page: number,
    userid: string,
    signal?: AbortSignal,
  ): Promise<string>

  /**
   * 子类实现：从已解析的 Document 中提取可认领与已认领种子 ID（使用 Set 去重）
   */
  protected abstract parsePageData(
    doc: Document,
    claimableSet: Set<string>,
    claimedSet: Set<string>,
  ): void

  /**
   * 子类实现：检查是否存在下一页
   */
  protected abstract hasNextPage(
    doc: Document,
    nextPage: number,
    userid: string,
  ): boolean

  /**
   * 子类实现：执行单个种子的领种请求
   */
  protected abstract claimOneTorrent(id: string, signal?: AbortSignal): Promise<string>

  /**
   * 分页加载用户种子列表
   * - 使用 Set O(1) 去重
   * - 每页仅解析一次 DOMParser
   * - 任意页面请求异常均直接向上抛出，严禁吞错返回空结果
   */
  async loadUserTorrents(
    userid: string,
    options?: LoadOptions,
  ): Promise<LoadTorrentsResult> {
    const signal = options?.signal
    const maxPages = Math.max(1, Math.floor(options?.maxPages ?? DEFAULTS.MAX_PAGES))
    const claimableSet = new Set<string>()
    const claimedSet = new Set<string>()
    const parser = new DOMParser()

    let page = 0
    let pagesLoaded = 0
    let hasMore = true

    while (hasMore && pagesLoaded < maxPages) {
      throwIfAborted(signal)
      options?.onPageProgress?.(page + 1)

      const html = await this.fetchPageData(page, userid, signal)
      throwIfAborted(signal)

      const doc = parser.parseFromString(html, 'text/html')
      this.parsePageData(doc, claimableSet, claimedSet)

      pagesLoaded++
      hasMore = this.hasNextPage(doc, page + 1, userid)
      page++
    }

    return {
      claimableIds: Array.from(claimableSet),
      claimedIds: Array.from(claimedSet),
      pagesLoaded,
    }
  }

  /**
   * 执行批量并发限流任务并统计结果（单次执行，严禁二次请求）
   */
  protected async executeBatch(
    ids: readonly string[],
    ui: IUIManager,
    executeOne: (id: string, signal?: AbortSignal) => Promise<string>,
    options?: BatchExecutionOptions,
  ): Promise<BatchExecutionSummary> {
    const stats: Record<string, number> = {}
    const signal = options?.signal

    if (ids.length === 0) {
      ui.addMessage('没有需要操作的种子', 'info')
      ui.flush()
      return {
        stats,
        total: 0,
        completed: 0,
        aborted: Boolean(signal?.aborted),
      }
    }

    const hasCustomLimits = options?.speedMode === undefined
      && (options?.maxConcurrency !== undefined || options?.requestsPerMinute !== undefined)
    const executor = hasCustomLimits
      ? new BatchTaskExecutor(
          options?.maxConcurrency ?? DEFAULTS.MAX_CONCURRENCY,
          options?.requestsPerMinute ?? DEFAULTS.REQUESTS_PER_MINUTE,
          undefined,
          options?.adaptive ?? false,
        )
      : BatchTaskExecutor.fromProfile(
          SPEED_PROFILES[options?.speedMode ?? DEFAULTS.DEFAULT_SPEED_MODE],
          { adaptive: options?.adaptive ?? true },
        )

    const startedAt = performance.now()
    const tasks = ids.map(id => () => executeOne(id, signal))
    const batchResult = await executor.executeAll(tasks, {
      signal,
      onProgress: (current, total) => {
        let etaSeconds: number | undefined
        if (current >= 3 && current < total) {
          const elapsedSec = (performance.now() - startedAt) / 1000
          if (elapsedSec > 0) {
            etaSeconds = (elapsedSec / current) * (total - current)
          }
        }
        ui.updateProgress(current, total, undefined, etaSeconds)
      },
      onThrottle: ({ reason, cooldownMs, multiplier }) => {
        const seconds = Math.max(1, Math.round(cooldownMs / 1000))
        ui.addMessage(
          `检测到 ${reason}，已自动降速（×${multiplier}）并冷却 ${seconds} 秒`,
          'warning',
        )
        ui.flush()
      },
      onRecover: ({ multiplier }) => {
        const suffix = multiplier <= 1 ? '已恢复至目标节奏' : `当前倍率 ×${multiplier}`
        ui.addMessage(`站点响应恢复正常，${suffix}`, 'info')
        ui.flush()
      },
    })

    for (const result of batchResult.results) {
      if (result.status === 'fulfilled') {
        const message = result.value
        stats[message] = (stats[message] ?? 0) + 1
      }
      else if (!isAbortError(result.reason)) {
        stats['操作失败'] = (stats['操作失败'] ?? 0) + 1
        ui.addMessage(`操作失败：${getErrorMessage(result.reason)}`, 'warning')
      }
    }

    ui.showStats(stats)
    ui.flush()

    return {
      stats,
      total: batchResult.total,
      completed: batchResult.completed,
      aborted: batchResult.aborted,
    }
  }

  /**
   * 执行批量领种操作
   */
  async handleLedTorrent(
    ids: readonly string[],
    ui: IUIManager,
    options?: BatchExecutionOptions,
  ): Promise<BatchExecutionSummary> {
    return this.executeBatch(
      ids,
      ui,
      (id, signal) => this.claimOneTorrent(id, signal),
      options,
    )
  }
}

/**
 * DOM 解析纯辅助工具类
 */
export class DOMHelper {
  /**
   * 提取元素属性值
   */
  static getAttr(
    element: Element,
    attrName: string,
    defaultValue = '',
  ): string {
    return element.getAttribute(attrName) ?? defaultValue
  }

  /**
   * 检查元素文本是否包含指定内容
   */
  static textContains(element: Element, searchText: string): boolean {
    return element.textContent?.includes(searchText) ?? false
  }

  /**
   * 检查元素是否可见（同时检查 inline style.display、hidden 属性及 .hidden 类）
   */
  static isVisible(element: Element): boolean {
    if (element.hasAttribute('hidden') || Boolean((element as HTMLElement).hidden)) {
      return false
    }
    if (element.classList.contains('hidden')) {
      return false
    }
    const style = (element as HTMLElement).style
    return style?.display !== 'none'
  }
}
