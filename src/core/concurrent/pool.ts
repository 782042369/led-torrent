/**
 * 并发控制池（O(1) 头指针队列与事件驱动 idle 通知）
 */

import { createAbortError } from '../errors'

const QUEUE_COMPACT_THRESHOLD = 64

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
