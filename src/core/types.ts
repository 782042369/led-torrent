/*
 * @Author: yanghongxuan
 * @Date: 2023-11-01 16:02:41
 * @LastEditors: yanghongxuan
 * @LastEditTime: 2026-12-20 00:00:00
 * @Description: 核心类型定义 - 统一管理所有核心数据结构与选项类型
 */

/** 种子数据ID列表类型定义 */
export type TorrentDataIdsType = string[]

/** 领取/弃种操作结果详情 */
export interface LedTorrentDetails {
  msg: string
  ret: number
  [key: string]: unknown
}

/** 猫站领种解析结果 */
export interface PterClaimResult {
  ok: boolean
  message: string
}

/** URL 查询参数允许的原始值类型 */
export type QueryParamValue = string | number | boolean | null | undefined

/** HTTP 响应体解析模式 */
export type ResponseType = 'json' | 'text'

/**
 * HTTP 请求选项
 */
export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  headers?: Record<string, string>
  body?: BodyInit | null
  params?: Record<string, QueryParamValue>
  timeout?: number
  responseType?: ResponseType
  signal?: AbortSignal
  credentials?: RequestCredentials
  retries?: number
  retryDelayMs?: number
}

/**
 * 速度档位标识
 */
export type SpeedMode = 'safe' | 'balanced' | 'fast'

/**
 * 拟人并发速度档位配置
 */
export interface SpeedProfile {
  readonly id: SpeedMode
  readonly label: string
  readonly maxConcurrency: number
  readonly delayRangeMs: readonly [number, number]
  readonly pauseEveryRange: readonly [number, number]
  readonly pauseDurationRangeMs: readonly [number, number]
}

/**
 * 速率限制器可选配置（三角分布抖动 + 周期性换气停顿）
 */
export interface RateLimiterOptions {
  delayRangeMs?: readonly [number, number]
  pauseEveryRange?: readonly [number, number]
  pauseDurationRangeMs?: readonly [number, number]
  random?: () => number
}

/**
 * 自适应降速事件详情
 */
export interface ThrottleEvent {
  reason: string
  cooldownMs: number
  multiplier: number
}

/**
 * 自适应恢复事件详情
 */
export interface RecoverEvent {
  multiplier: number
}

/**
 * 批量任务执行选项
 */
export interface BatchTaskOptions {
  signal?: AbortSignal
  onProgress?: (completed: number, total: number) => void
  adaptive?: boolean
  cooldownRangeMs?: readonly [number, number]
  random?: () => number
  onThrottle?: (event: ThrottleEvent) => void
  onRecover?: (event: RecoverEvent) => void
}

/**
 * 批量任务执行结果
 */
export interface BatchTaskResult<T> {
  results: PromiseSettledResult<T>[]
  completed: number
  total: number
  aborted: boolean
}
