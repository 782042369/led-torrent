/*
 * @Description: 并发池、单调时钟速率限制器与批量任务执行器单元测试
 */

import { afterEach, describe, expect, it, vi } from 'vitest'

import { BatchTaskExecutor, ConcurrentPool, RateLimiter } from '@/core/concurrent'
import { SPEED_PROFILES } from '@/core/constants'
import { HttpError, isAbortError } from '@/core/errors'

describe('concurrency - ConcurrentPool', () => {
  it.each([
    0,
    -1,
    Number.NaN,
    1.5,
    Number.POSITIVE_INFINITY,
  ])(
    '非法 maxConcurrency (%s) 抛出 RangeError',
    (invalid) => {
      expect(() => new ConcurrentPool(invalid)).toThrow(RangeError)
    },
  )

  it('严格限制峰值并发不超过 maxConcurrency', async () => {
    const pool = new ConcurrentPool(3)
    let active = 0
    let peak = 0

    const tasks = Array.from({ length: 10 }, (_, idx) =>
      pool.add(async () => {
        active++
        peak = Math.max(peak, active)
        await new Promise(resolve => setTimeout(resolve, 10))
        active--
        return idx
      }))

    const results = await Promise.all(tasks)
    expect(results).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(peak).toBeLessThanOrEqual(3)
    expect(peak).toBe(3)
  })

  it('waitAll() 在空闲时立即 resolve，在任务完成时事件驱动结束', async () => {
    const pool = new ConcurrentPool(2)
    await expect(pool.waitAll()).resolves.toBeUndefined()

    const resolvers: Array<() => void> = []
    let idleResolved = false

    void pool.add(() => new Promise<void>(resolve => resolvers.push(resolve)))
    void pool.add(() => new Promise<void>(resolve => resolvers.push(resolve)))

    const waitPromise = pool.waitAll().then(() => {
      idleResolved = true
    })

    await Promise.resolve()
    expect(idleResolved).toBe(false)

    resolvers[0]?.()
    await Promise.resolve()
    expect(idleResolved).toBe(false)

    resolvers[1]?.()
    await waitPromise
    expect(idleResolved).toBe(true)
  })

  it('clear() 取消未启动的排队任务，同时保留正在运行的任务', async () => {
    const pool = new ConcurrentPool(1)
    let releaseFirst: (() => void) | undefined
    const secondTask = vi.fn(async () => 'second')

    const p1 = pool.add(() => new Promise<string>((resolve) => {
      releaseFirst = () => resolve('first')
    }))
    const p2 = pool.add(secondTask)

    pool.clear('cleared')

    await expect(p2).rejects.toSatisfy(isAbortError)
    expect(secondTask).not.toHaveBeenCalled()

    releaseFirst?.()
    await expect(p1).resolves.toBe('first')
    await pool.waitAll()
  })

  it('通过 AbortSignal 跳过预取消与排队中取消的任务', async () => {
    const pool = new ConcurrentPool(1)
    const preAborted = new AbortController()
    preAborted.abort()

    const neverRun = vi.fn(async () => 'never')
    await expect(pool.add(neverRun, preAborted.signal)).rejects.toSatisfy(isAbortError)
    expect(neverRun).not.toHaveBeenCalled()

    let releaseFirst: (() => void) | undefined
    const p1 = pool.add(() => new Promise<string>((resolve) => {
      releaseFirst = () => resolve('first')
    }))

    const queuedController = new AbortController()
    const queuedTask = vi.fn(async () => 'queued')
    const p2 = pool.add(queuedTask, queuedController.signal)

    queuedController.abort('cancelled while queued')
    await expect(p2).rejects.toSatisfy(isAbortError)
    expect(queuedTask).not.toHaveBeenCalled()

    releaseFirst?.()
    await expect(p1).resolves.toBe('first')
    await pool.waitAll()
  })
})

describe('concurrency - RateLimiter', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it.each([
    0,
    -5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
  ])(
    '非法 requestsPerMinute (%s) 抛出 RangeError',
    (invalid) => {
      expect(() => new RateLimiter(invalid)).toThrow(RangeError)
    },
  )

  it('回归测试(P0 竞态)：并发触发 5 次 wait() 时分配到互不重叠的顺序时间槽', async () => {
    vi.useFakeTimers()
    const startTime = performance.now()
    const limiter = new RateLimiter(60) // 每 1000ms 一个槽位
    const timestamps: number[] = []

    const promises = Array.from({ length: 5 }, (_, idx) =>
      limiter.wait().then(() => {
        timestamps.push(Math.round(performance.now() - startTime))
        return idx
      }))

    // t=0 时仅第 1 个请求立即通过，其余 4 个在各自定时器上等待
    await Promise.resolve()
    await Promise.resolve()
    expect(timestamps).toEqual([0])

    await vi.advanceTimersByTimeAsync(999)
    expect(timestamps).toEqual([0])

    await vi.advanceTimersByTimeAsync(1)
    expect(timestamps).toEqual([0, 1000])

    await vi.advanceTimersByTimeAsync(3000)
    const order = await Promise.all(promises)

    expect(order).toEqual([0, 1, 2, 3, 4])
    expect(timestamps).toEqual([0, 1000, 2000, 3000, 4000])
  })

  it('wait(signal) 中途 abort 立即 reject 并清理定时器', async () => {
    vi.useFakeTimers()
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
    const limiter = new RateLimiter(60)

    // 占用第一个槽位
    await limiter.wait()

    const controller = new AbortController()
    const secondWait = limiter.wait(controller.signal)
    const assertion = expect(secondWait).rejects.toSatisfy(isAbortError)

    expect(vi.getTimerCount()).toBe(1)
    controller.abort('stop waiting')

    await assertion
    expect(clearTimeoutSpy).toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('wait(signal) 预取消时立即 reject', async () => {
    const limiter = new RateLimiter(60)
    const controller = new AbortController()
    controller.abort()

    await expect(limiter.wait(controller.signal)).rejects.toSatisfy(isAbortError)
  })

  it('reset() 清空已预留时间槽', async () => {
    vi.useFakeTimers()
    const limiter = new RateLimiter(60)

    await limiter.wait()
    limiter.reset()

    let secondResolved = false
    const p = limiter.wait().then(() => {
      secondResolved = true
    })
    await p
    expect(secondResolved).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('concurrency - BatchTaskExecutor', () => {
  it('空任务列表直接返回空结果', async () => {
    const executor = new BatchTaskExecutor(2, 6000)
    const result = await executor.executeAll([])

    expect(result).toEqual({
      results: [],
      completed: 0,
      total: 0,
      aborted: false,
    })
  })

  it('部分任务失败时不 fail-fast，所有任务返回 PromiseSettledResult 且 onProgress 单调递增到 total', async () => {
    const executor = new BatchTaskExecutor(3, 60_000)
    const progressCalls: Array<[number, number]> = []

    const tasks = [
      async () => 'ok-0',
      async () => {
        throw new Error('boom-1')
      },
      async () => 'ok-2',
      async () => {
        throw new Error('boom-3')
      },
      async () => 'ok-4',
    ]

    const result = await executor.executeAll(tasks, {
      onProgress: (completed, total) => {
        progressCalls.push([completed, total])
      },
    })

    expect(result.aborted).toBe(false)
    expect(result.completed).toBe(5)
    expect(result.total).toBe(5)
    expect(result.results[0]).toEqual({ status: 'fulfilled', value: 'ok-0' })
    expect(result.results[1]?.status).toBe('rejected')
    expect(result.results[2]).toEqual({ status: 'fulfilled', value: 'ok-2' })
    expect(result.results[3]?.status).toBe('rejected')
    expect(result.results[4]).toEqual({ status: 'fulfilled', value: 'ok-4' })

    expect(progressCalls).toEqual([
      [1, 5],
      [2, 5],
      [3, 5],
      [4, 5],
      [5, 5],
    ])
  })

  it('中途 signal.abort() 跳过剩余任务并返回 aborted: true', async () => {
    const executor = new BatchTaskExecutor(1, 60_000)
    const controller = new AbortController()
    const ran: number[] = []

    const tasks = [
      async () => {
        ran.push(0)
        controller.abort()
        return 'first'
      },
      async () => {
        ran.push(1)
        return 'second'
      },
      async () => {
        ran.push(2)
        return 'third'
      },
    ]

    const result = await executor.executeAll(tasks, { signal: controller.signal })

    expect(result.aborted).toBe(true)
    expect(result.completed).toBe(3)
    expect(result.total).toBe(3)
    expect(ran).toEqual([0])
    expect(result.results[0]).toEqual({ status: 'fulfilled', value: 'first' })
    expect(result.results[1]?.status).toBe('rejected')
    expect(result.results[2]?.status).toBe('rejected')
    await executor.waitAll()
  })
})

describe('concurrency - humanized rhythm & AIMD adaptive throttling', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('sPEED_PROFILES 定义 safe / balanced / fast 三档合法预设且并发递增', () => {
    expect(SPEED_PROFILES.safe.maxConcurrency).toBe(2)
    expect(SPEED_PROFILES.balanced.maxConcurrency).toBe(3)
    expect(SPEED_PROFILES.fast.maxConcurrency).toBe(5)
    expect(SPEED_PROFILES.balanced.delayRangeMs[0]).toBeLessThan(SPEED_PROFILES.safe.delayRangeMs[0])
    expect(SPEED_PROFILES.fast.delayRangeMs[0]).toBeLessThan(SPEED_PROFILES.balanced.delayRangeMs[0])
  })

  it('rateLimiter 支持三角分布抖动区间与周期性换气停顿', async () => {
    vi.useFakeTimers()
    // 固定 random = 0.5 时：三角分布取区间中值，sampleInt(3, 3) = 3
    const limiter = new RateLimiter(60, {
      delayRangeMs: [200, 400],
      pauseEveryRange: [3, 3],
      pauseDurationRangeMs: [1000, 1000],
      random: () => 0.5,
    })

    const starts: number[] = []
    const t0 = performance.now()
    const waiters = Array.from({ length: 4 }, () =>
      limiter.wait().then(() => {
        starts.push(Math.round(performance.now() - t0))
      }))

    await vi.runAllTimersAsync()
    await Promise.all(waiters)

    // 第 1 次立即；第 2 次 +300；第 3 次 +300；第 4 次叠加换气停顿 +300 +1000
    expect(starts).toEqual([0, 300, 600, 1900])
  })

  it('rateLimiter 参数校验拒绝非法区间', () => {
    expect(() => new RateLimiter(60, {
      delayRangeMs: [500, 100],
    })).toThrow(RangeError)
    expect(() => new RateLimiter(60, {
      pauseEveryRange: [0, 5],
    })).toThrow(RangeError)
    expect(() => new RateLimiter(60, {
      pauseDurationRangeMs: [-1, 100],
    })).toThrow(RangeError)
  })

  it('rateLimiter penalize 降速与冷却、reward 渐进恢复、reset 重置状态', async () => {
    const limiter = new RateLimiter(60, {
      delayRangeMs: [200, 400],
      random: () => 0.5,
    })
    expect(limiter.getDelayMultiplier()).toBe(1)
    expect(limiter.reward()).toBe(false)

    const p1 = limiter.penalize(500)
    expect(p1.multiplier).toBe(1.8)
    expect(p1.cooldownMs).toBe(500)

    expect(limiter.reward()).toBe(true)
    expect(limiter.getDelayMultiplier()).toBeCloseTo(1.53, 2)

    limiter.reset()
    expect(limiter.getDelayMultiplier()).toBe(1)
  })

  it('batchTaskExecutor.fromProfile 支持 3 并发、429 Retry-After 降速与连续成功恢复', async () => {
    vi.useFakeTimers()
    const throttles: Array<{ reason: string, cooldownMs: number, multiplier: number }> = []
    const recovers: Array<{ multiplier: number }> = []

    let active = 0
    let peak = 0

    const executor = BatchTaskExecutor.fromProfile(SPEED_PROFILES.balanced, {
      random: () => 0.5,
      adaptive: true,
    })

    // 18 个任务：第 1 个抛 429(Retry-After: 2s)，后续 17 个均成功（第 17 个触发恢复）
    const tasks = Array.from({ length: 18 }, (_, index) => async () => {
      active++
      peak = Math.max(peak, active)
      await new Promise(resolve => setTimeout(resolve, 600))
      active--
      if (index === 0) {
        throw new HttpError(429, 'Too Many Requests', '/ajax.php', undefined, 2000)
      }
      return 'ok'
    })

    const promise = executor.executeAll(tasks, {
      onThrottle: event => throttles.push(event),
      onRecover: event => recovers.push(event),
    })

    await vi.runAllTimersAsync()
    const result = await promise

    expect(result.completed).toBe(18)
    expect(result.aborted).toBe(false)
    expect(peak).toBeGreaterThanOrEqual(2)
    expect(peak).toBeLessThanOrEqual(3)
    expect(throttles).toHaveLength(1)
    expect(throttles[0]).toEqual({ reason: 'HTTP 429', cooldownMs: 2000, multiplier: 1.8 })
    expect(recovers).toHaveLength(1)
    expect(recovers[0]!.multiplier).toBeCloseTo(1.53, 2)
  })
})
