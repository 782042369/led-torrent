/**
 * 单调时钟拟人速率限制器（支持 AIMD 自适应降速与 AbortSignal 中断）
 */

import type { RateLimiterOptions } from '../types'

import { DEFAULTS } from '../constants'
import { createAbortError } from '../errors'
import { assertValidRange, sampleInt, sampleTriangular } from './helpers'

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
    const safeCooldown = Number.isFinite(cooldownMs)
      ? Math.max(0, cooldownMs)
      : 0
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
    this.delayMultiplier = next <= 1.05
      ? 1
      : Math.round(next * 100) / 100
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
