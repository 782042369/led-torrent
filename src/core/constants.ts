/*
 * @Author: yanghongxuan
 * @Date: 2026-08-17 04:00:00
 * @LastEditors: yanghongxuan
 * @LastEditTime: 2026-12-20 00:00:00
 * @Description: 核心常量定义 - 统一收口 API 路径、站点域名与默认运行参数
 */

import type { SpeedMode, SpeedProfile } from './types'

/**
 * 各站点 API 路径（统一使用根相对路径）
 */
export const API_PATHS = {
  /** 通用站点 AJAX 操作接口（领种/弃种） */
  AJAX: '/ajax.php',
  /** 通用站点做种列表 */
  USER_TORRENT_LIST_AJAX: '/getusertorrentlistajax.php',
  /** 通用站点领取记录 */
  CLAIM_HISTORY: '/claim.php',
  /** 猫站做种列表 */
  PTER_USER_TORRENT_LIST: '/getusertorrentlist.php',
  /** 春天站领种接口 */
  SSD_ADOPT: '/adopt.php',
} as const

/**
 * 特殊站点域名常量
 */
export const SITE_DOMAINS = {
  PTER: ['pterclub.net', 'pterclub.com'] as const,
  SPRING_SUNDAY: 'springsunday.net' as const,
} as const

/**
 * 三档拟人并发速度预设
 */
export const SPEED_PROFILES: Readonly<Record<SpeedMode, SpeedProfile>> = {
  safe: {
    id: 'safe',
    label: '稳健',
    maxConcurrency: 2,
    delayRangeMs: [650, 1350],
    pauseEveryRange: [15, 25],
    pauseDurationRangeMs: [2000, 3500],
  },
  balanced: {
    id: 'balanced',
    label: '均衡',
    maxConcurrency: 3,
    delayRangeMs: [260, 620],
    pauseEveryRange: [20, 30],
    pauseDurationRangeMs: [1200, 2200],
  },
  fast: {
    id: 'fast',
    label: '极速',
    maxConcurrency: 5,
    delayRangeMs: [120, 320],
    pauseEveryRange: [30, 45],
    pauseDurationRangeMs: [800, 1500],
  },
} as const

/**
 * 网络请求、并发限流、自适应降速与分页的默认参数
 */
export const DEFAULTS = {
  REQUEST_TIMEOUT_MS: 30_000,
  MAX_CONCURRENCY: 3,
  REQUESTS_PER_MINUTE: 135,
  DEFAULT_SPEED_MODE: 'balanced' as SpeedMode,
  ABANDON_SPEED_MODE: 'safe' as SpeedMode,
  BACKOFF_MULTIPLIER: 1.8,
  MAX_DELAY_MULTIPLIER: 4,
  RECOVERY_STEP: 0.85,
  RECOVERY_SUCCESS_STREAK: 16,
  DEFAULT_COOLDOWN_RANGE_MS: [4000, 8000] as const,
  MAX_COOLDOWN_MS: 15_000,
  FAILURE_STREAK_THRESHOLD: 2,
  MAX_PAGES: 200,
  GET_RETRIES: 2,
  RETRY_BASE_DELAY_MS: 500,
  MAX_RETRY_DELAY_MS: 10_000,
} as const
