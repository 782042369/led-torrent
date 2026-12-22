/**
 * 批量任务执行器（组合 ConcurrentPool、RateLimiter 与 AIMD 自适应防风控）
 */

import type { BatchTaskOptions, BatchTaskResult, RateLimiterOptions, SpeedProfile } from '../types'

import { DEFAULTS } from '../constants'
import { createAbortError, HttpError, isAbortError, TimeoutError } from '../errors'
import { sampleTriangular } from './helpers'
import { ConcurrentPool } from './pool'
import { RateLimiter } from './rate-limiter'

const MIN_THROTTLE_COOLDOWN_MS = 1000
const THROTTLE_HTTP_STATUSES = new Set([403, 429, 503])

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
    const equivalentRpm = avgDelayMs > 0
      ? 60_000 / avgDelayMs
      : DEFAULTS.REQUESTS_PER_MINUTE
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
