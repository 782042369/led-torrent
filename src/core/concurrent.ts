/*
 * @Author: yanghongxuan
 * @Date: 2026-01-14 23:00:00
 * @LastEditors: yanghongxuan
 * @LastEditTime: 2026-12-20 00:00:00
 * @Description: 并发控制池、单调时钟速率限制器与批量任务执行器
 */

import type { BatchTaskOptions, BatchTaskResult, RateLimiterOptions, SpeedProfile } from './types'

import { DEFAULTS } from './constants'
import { HttpError, isAbortError, TimeoutError } from './errors'

const QUEUE_COMPACT_THRESHOLD = 64
const MIN_THROTTLE_COOLDOWN_MS = 1000
const THROTTLE_HTTP_STATUSES = new Set([403, 429, 503])

function assertValidRange(
  name: string,
  range: readonly [number, number],
  minAllowed: number,
): readonly [number, number] {
  const [min, max] = range
  if (
    typeof min !== 'number'
    || typeof max !== 'number'
    || !Number.isFinite(min)
    || !Number.isFinite(max)
    || min < minAllowed
    || max < min
  ) {
    throw new RangeError(`${name} must be finite [min, max] with ${minAllowed} <= min <= max, got [${min}, ${max}]`)
  }
  return [min, max]
}

function sampleTriangular(min: number, max: number, random: () => number): number {
  if (min === max) {
    return min
  }
  const u = (random() + random()) / 2
  const clamped = Math.min(1, Math.max(0, u))
  return min + (max - min) * clamped
}

function sampleInt(min: number, max: number, random: () => number): number {
  const low = Math.ceil(min)
  const high = Math.floor(max)
  if (high <= low) {
    return low
  }
  const clamped = Math.min(0.999999, Math.max(0, random()))
  return low + Math.floor(clamped * (high - low + 1))
}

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
 * - 使用 performance.now() 单调时钟，在 await 前同步预留时间槽，消除并发竞态
 * - 可选启用三角分布抖动与周期性拟人停顿
 * - 支持 AIMD 自适应降速（penalize / reward）与 AbortSignal 立即中断
 */
export class RateLimiter {
  private readonly minInterval: number
  private readonly delayRangeMs?: readonly [number, number]
  private readonly pauseEveryRange?: readonly [number, number]
  private readonly pauseDurationRangeMs?: readonly [number, number]
  private readonly random: () => number
  private nextAvailableTime = 0
  private cooldownUntil = 0
  private delayMultiplier = 1
  private requestCount = 0
  private nextPauseAt = Number.POSITIVE_INFINITY

  constructor(requestsPerMinute: number, options: RateLimiterOptions = {}) {
    if (typeof requestsPerMinute !== 'number' || !Number.isFinite(requestsPerMinute) || requestsPerMinute <= 0) {
      throw new RangeError(`requestsPerMinute must be a finite number > 0, got ${requestsPerMinute}`)
    }
    this.minInterval = 60_000 / requestsPerMinute
    this.random = options.random ?? Math.random

    if (options.delayRangeMs) {
      this.delayRangeMs = assertValidRange('delayRangeMs', options.delayRangeMs, 0)
    }

    if (options.pauseEveryRange) {
      this.pauseEveryRange = assertValidRange('pauseEveryRange', options.pauseEveryRange, 1)
    }

    if (options.pauseDurationRangeMs) {
      this.pauseDurationRangeMs = assertValidRange('pauseDurationRangeMs', options.pauseDurationRangeMs, 0)
    }

    this.scheduleNextPause()
  }

  /**
   * 等待直到获得发送槽位，支持 AbortSignal 立即中断并清理定时器
   */
  async wait(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw createAbortError(signal.reason)
    }

    const now = performance.now()
    const baseStart = Math.max(now, this.nextAvailableTime, this.cooldownUntil)
    const baseStep = this.sampleStepDelay() * this.delayMultiplier

    this.requestCount++
    let extraPause = 0
    if (this.pauseDurationRangeMs && this.requestCount >= this.nextPauseAt) {
      extraPause = sampleTriangular(this.pauseDurationRangeMs[0], this.pauseDurationRangeMs[1], this.random)
      this.scheduleNextPause()
    }

    this.nextAvailableTime = baseStart + baseStep + extraPause
    const waitTime = baseStart - now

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
   * AIMD 降速惩罚：拉长有效间隔并可选插入冷却窗口
   */
  penalize(cooldownMs = 0): { multiplier: number, cooldownMs: number } {
    const safeCooldown = Number.isFinite(cooldownMs) ? Math.max(0, cooldownMs) : 0
    this.delayMultiplier = Math.min(
      DEFAULTS.MAX_DELAY_MULTIPLIER,
      Math.round(this.delayMultiplier * DEFAULTS.BACKOFF_MULTIPLIER * 100) / 100,
    )

    if (safeCooldown > 0) {
      const target = performance.now() + safeCooldown
      if (target > this.cooldownUntil) {
        this.cooldownUntil = target
      }
      if (target > this.nextAvailableTime) {
        this.nextAvailableTime = target
      }
    }

    return {
      multiplier: this.delayMultiplier,
      cooldownMs: safeCooldown,
    }
  }

  /**
   * AIMD 渐进恢复：连续成功后适度缩短间隔倍率，回到基准值 1
   */
  reward(): boolean {
    if (this.delayMultiplier <= 1) {
      return false
    }
    const next = this.delayMultiplier * DEFAULTS.RECOVERY_STEP
    this.delayMultiplier = next <= 1.05 ? 1 : Math.round(next * 100) / 100
    return true
  }

  /**
   * 获取当前间隔倍率
   */
  getDelayMultiplier(): number {
    return this.delayMultiplier
  }

  /**
   * 重置速率限制器状态
   */
  reset(): void {
    this.nextAvailableTime = 0
    this.cooldownUntil = 0
    this.delayMultiplier = 1
    this.requestCount = 0
    this.scheduleNextPause()
  }

  private sampleStepDelay(): number {
    if (!this.delayRangeMs) {
      return this.minInterval
    }
    return sampleTriangular(this.delayRangeMs[0], this.delayRangeMs[1], this.random)
  }

  private scheduleNextPause(): void {
    if (!this.pauseEveryRange || !this.pauseDurationRangeMs) {
      this.nextPauseAt = Number.POSITIVE_INFINITY
      return
    }
    this.nextPauseAt = this.requestCount + sampleInt(this.pauseEveryRange[0], this.pauseEveryRange[1], this.random)
  }
}

function getThrottleReason(error: unknown, consecutiveFailures: number): string | null {
  if (error instanceof HttpError && THROTTLE_HTTP_STATUSES.has(error.status)) {
    return `HTTP ${error.status}`
  }
  if (error instanceof TimeoutError) {
    return '请求超时'
  }
  if (consecutiveFailures >= DEFAULTS.FAILURE_STREAK_THRESHOLD) {
    return `连续失败 ${consecutiveFailures} 次`
  }
  return null
}

/**
 * 批量任务执行器
 * 结合并发控制池、拟人速率限制器与 AIMD 自适应降速，以 PromiseSettledResult 完整收集结果
 */
export class BatchTaskExecutor {
  private readonly pool: ConcurrentPool
  private readonly limiter: RateLimiter
  private readonly defaultAdaptive: boolean

  constructor(
    maxConcurrency: number = DEFAULTS.MAX_CONCURRENCY,
    requestsPerMinute: number = DEFAULTS.REQUESTS_PER_MINUTE,
    rateLimiterOptions?: RateLimiterOptions,
    defaultAdaptive = false,
  ) {
    this.pool = new ConcurrentPool(maxConcurrency)
    this.limiter = new RateLimiter(requestsPerMinute, rateLimiterOptions)
    this.defaultAdaptive = defaultAdaptive
  }

  /**
   * 根据速度档位创建拟人并发执行器（默认开启 AIMD 自适应防风控）
   */
  static fromProfile(
    profile: SpeedProfile,
    options: { random?: () => number, adaptive?: boolean } = {},
  ): BatchTaskExecutor {
    const avgDelayMs = (profile.delayRangeMs[0] + profile.delayRangeMs[1]) / 2
    const equivalentRpm = avgDelayMs > 0 ? 60_000 / avgDelayMs : DEFAULTS.REQUESTS_PER_MINUTE
    return new BatchTaskExecutor(
      profile.maxConcurrency,
      equivalentRpm,
      {
        delayRangeMs: profile.delayRangeMs,
        pauseEveryRange: profile.pauseEveryRange,
        pauseDurationRangeMs: profile.pauseDurationRangeMs,
        random: options.random,
      },
      options.adaptive ?? true,
    )
  }

  /**
   * 批量并发限流执行任务
   * - 任一任务失败不会中断其他任务
   * - 成功或失败均递增 completed 并触发 onProgress
   * - signal 中止时跳过未开始任务并返回 aborted: true
   * - 开启 adaptive 时在限流/超时/连续失败下自动冷却降速，连续成功后渐进恢复
   */
  async executeAll<T>(
    tasks: Array<() => Promise<T>>,
    options: BatchTaskOptions = {},
  ): Promise<BatchTaskResult<T>> {
    const {
      signal,
      onProgress,
      adaptive = this.defaultAdaptive,
      cooldownRangeMs = DEFAULTS.DEFAULT_COOLDOWN_RANGE_MS,
      random = Math.random,
      onThrottle,
      onRecover,
    } = options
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
    let consecutiveFailures = 0
    let consecutiveSuccesses = 0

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

    const safeNotify = (callback: (() => void)) => {
      try {
        callback()
      }
      catch {
        // 忽略观察者回调异常，避免影响主流程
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
            if (adaptive) {
              consecutiveFailures = 0
              consecutiveSuccesses++
              if (consecutiveSuccesses >= DEFAULTS.RECOVERY_SUCCESS_STREAK) {
                consecutiveSuccesses = 0
                if (this.limiter.reward() && onRecover) {
                  const multiplier = this.limiter.getDelayMultiplier()
                  safeNotify(() => onRecover({ multiplier }))
                }
              }
            }
            notifyProgress()
          },
          (reason: unknown) => {
            if (signal?.aborted || isAbortError(reason)) {
              aborted = true
            }
            else if (adaptive) {
              consecutiveSuccesses = 0
              consecutiveFailures++
              const throttleReason = getThrottleReason(reason, consecutiveFailures)
              if (throttleReason) {
                consecutiveFailures = 0
                const cooldownMs = reason instanceof HttpError && reason.retryAfterMs !== undefined
                  ? Math.min(DEFAULTS.MAX_COOLDOWN_MS, Math.max(MIN_THROTTLE_COOLDOWN_MS, reason.retryAfterMs))
                  : Math.round(sampleTriangular(cooldownRangeMs[0], cooldownRangeMs[1], random))
                const penalized = this.limiter.penalize(cooldownMs)
                if (onThrottle) {
                  safeNotify(() => onThrottle({
                    reason: throttleReason,
                    cooldownMs: penalized.cooldownMs,
                    multiplier: penalized.multiplier,
                  }))
                }
              }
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
