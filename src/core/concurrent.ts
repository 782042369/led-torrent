/*
 * @Author: yanghongxuan
 * @Date: 2026-01-14 23:00:00
 * @LastEditors: yanghongxuan
 * @LastEditTime: 2026-12-20 00:00:00
 * @Description: 并发控制池、单调时钟速率限制器与批量任务执行器
 */

import type { BatchTaskOptions, BatchTaskResult } from './types'

import { DEFAULTS } from './constants'

const QUEUE_COMPACT_THRESHOLD = 64

function createAbortError(reason?: unknown): DOMException {
  if (typeof DOMException !== 'undefined' && reason instanceof DOMException && reason.name === 'AbortError') {
    return reason
  }
  const message = reason instanceof Error && reason.message
    ? reason.message
    : typeof reason === 'string' && reason
      ? reason
      : 'The operation was aborted.'
  return new DOMException(message, 'AbortError')
}

interface PoolEntry {
  cancelled: boolean
  run: () => Promise<void>
  cancel: (reason?: unknown) => void
}

/**
 * 并发控制池
 * 使用头指针 O(1) 队列与事件驱动 idle 通知，支持按任务 signal 取消与 clear()
 */
export class ConcurrentPool {
  private readonly maxConcurrency: number
  private runningCount = 0
  private pendingCount = 0
  private queue: Array<PoolEntry | undefined> = []
  private queueHead = 0
  private idleResolvers: Array<() => void> = []

  constructor(maxConcurrency: number) {
    if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1) {
      throw new RangeError(`maxConcurrency must be a finite integer >= 1, got ${maxConcurrency}`)
    }
    this.maxConcurrency = maxConcurrency
  }

  /**
   * 添加任务到队列
   */
  add<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(createAbortError(signal.reason))
    }

    return new Promise<T>((resolve, reject) => {
      let settled = false
      let onAbort: () => void = () => {}

      const cleanupAbort = () => {
        signal?.removeEventListener('abort', onAbort)
      }

      const entry: PoolEntry = {
        cancelled: false,
        run: async () => {
          cleanupAbort()
          if (entry.cancelled || settled) {
            return
          }
          try {
            const result = await task()
            if (!settled) {
              settled = true
              resolve(result)
            }
          }
          catch (error: unknown) {
            if (!settled) {
              settled = true
              reject(error)
            }
          }
        },
        cancel: (reason?: unknown) => {
          if (entry.cancelled || settled) {
            return
          }
          entry.cancelled = true
          settled = true
          this.pendingCount--
          cleanupAbort()
          reject(createAbortError(reason))
          this.notifyIfIdle()
        },
      }

      onAbort = () => {
        entry.cancel(signal?.reason)
      }

      signal?.addEventListener('abort', onAbort, { once: true })

      this.queue.push(entry)
      this.pendingCount++
      this.runNext()
    })
  }

  /**
   * 取消所有仍在排队、尚未开始的任务
   */
  clear(reason?: unknown): void {
    while (this.queueHead < this.queue.length) {
      const entry = this.queue[this.queueHead]
      this.queue[this.queueHead] = undefined
      this.queueHead++
      if (entry && !entry.cancelled) {
        entry.cancel(reason)
      }
    }
    this.queue = []
    this.queueHead = 0
    this.notifyIfIdle()
  }

  /**
   * 事件驱动等待所有运行中与排队中任务结束
   */
  waitAll(): Promise<void> {
    if (this.runningCount === 0 && this.pendingCount === 0) {
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => {
      this.idleResolvers.push(resolve)
    })
  }

  private runNext(): void {
    while (this.runningCount < this.maxConcurrency && this.queueHead < this.queue.length) {
      const entry = this.queue[this.queueHead]
      this.queue[this.queueHead] = undefined
      this.queueHead++

      this.compactQueueIfNeeded()

      if (!entry || entry.cancelled) {
        continue
      }

      this.pendingCount--
      this.runningCount++

      void entry.run().finally(() => {
        this.runningCount--
        this.runNext()
        this.notifyIfIdle()
      })
    }
  }

  private compactQueueIfNeeded(): void {
    if (this.queueHead > QUEUE_COMPACT_THRESHOLD && this.queueHead * 2 >= this.queue.length) {
      this.queue = this.queue.slice(this.queueHead)
      this.queueHead = 0
    }
  }

  private notifyIfIdle(): void {
    if (this.runningCount === 0 && this.pendingCount === 0 && this.idleResolvers.length > 0) {
      const resolvers = this.idleResolvers
      this.idleResolvers = []
      for (const resolve of resolvers) {
        resolve()
      }
    }
  }
}

/**
 * 速率限制器
 * 使用 performance.now() 单调时钟，在 await 前同步预留时间槽，消除并发竞态
 */
export class RateLimiter {
  private readonly minInterval: number
  private nextAvailableTime = 0

  constructor(requestsPerMinute: number) {
    if (typeof requestsPerMinute !== 'number' || !Number.isFinite(requestsPerMinute) || requestsPerMinute <= 0) {
      throw new RangeError(`requestsPerMinute must be a finite number > 0, got ${requestsPerMinute}`)
    }
    this.minInterval = 60_000 / requestsPerMinute
  }

  /**
   * 等待直到获得发送槽位，支持 AbortSignal 立即中断并清理定时器
   */
  async wait(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw createAbortError(signal.reason)
    }

    const now = performance.now()
    const scheduled = Math.max(now, this.nextAvailableTime)
    this.nextAvailableTime = scheduled + this.minInterval
    const waitTime = scheduled - now

    if (waitTime <= 0) {
      return
    }

    await new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const onAbort = () => {
        if (timer !== undefined) {
          clearTimeout(timer)
        }
        reject(createAbortError(signal?.reason))
      }

      timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }, waitTime)

      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  /**
   * 重置速率限制器状态
   */
  reset(): void {
    this.nextAvailableTime = 0
  }
}

/**
 * 批量任务执行器
 * 结合并发控制池与速率限制器，以 PromiseSettledResult 完整收集结果
 */
export class BatchTaskExecutor {
  private readonly pool: ConcurrentPool
  private readonly limiter: RateLimiter

  constructor(
    maxConcurrency: number = DEFAULTS.MAX_CONCURRENCY,
    requestsPerMinute: number = DEFAULTS.REQUESTS_PER_MINUTE,
  ) {
    this.pool = new ConcurrentPool(maxConcurrency)
    this.limiter = new RateLimiter(requestsPerMinute)
  }

  /**
   * 批量并发限流执行任务
   * - 任一任务失败不会中断其他任务
   * - 成功或失败均递增 completed 并触发 onProgress
   * - signal 中止时跳过未开始任务并返回 aborted: true
   */
  async executeAll<T>(
    tasks: Array<() => Promise<T>>,
    options: BatchTaskOptions = {},
  ): Promise<BatchTaskResult<T>> {
    const { signal, onProgress } = options
    const total = tasks.length

    if (total === 0) {
      return {
        results: [],
        completed: 0,
        total: 0,
        aborted: Boolean(signal?.aborted),
      }
    }

    const results: PromiseSettledResult<T>[] = Array.from({ length: total })
    let completed = 0
    let aborted = Boolean(signal?.aborted)

    const notifyProgress = () => {
      if (!onProgress) {
        return
      }
      try {
        onProgress(completed, total)
      }
      catch {
        // 避免进度回调异常影响结果收集
      }
    }

    const promises = tasks.map((task, index) =>
      this.pool
        .add(async () => {
          if (signal?.aborted) {
            aborted = true
            throw createAbortError(signal.reason)
          }
          await this.limiter.wait(signal)
          if (signal?.aborted) {
            aborted = true
            throw createAbortError(signal.reason)
          }
          return task()
        }, signal)
        .then(
          (value) => {
            results[index] = { status: 'fulfilled', value }
            completed++
            notifyProgress()
          },
          (reason: unknown) => {
            if (signal?.aborted) {
              aborted = true
            }
            results[index] = { status: 'rejected', reason }
            completed++
            notifyProgress()
          },
        ),
    )

    await Promise.all(promises)

    return {
      results,
      completed,
      total,
      aborted,
    }
  }

  /**
   * 等待当前池中所有任务完成
   */
  async waitAll(): Promise<void> {
    await this.pool.waitAll()
  }
}
