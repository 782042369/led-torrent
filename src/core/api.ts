/*
 * @Author: yanghongxuan
 * @Date: 2023-11-01 12:15:00
 * @LastEditors: yanghongxuan
 * @LastEditTime: 2026-12-20 00:00:00
 * @Description: API 接口定义 - 包含各个 PT 站点的强类型请求接口
 */

import type { LedTorrentDetails, PterClaimResult } from './types'

import { API_PATHS } from './constants'
import request, { assertSameOriginUrl } from './request'

const AJAX_HEADERS = {
  'X-Requested-With': 'XMLHttpRequest',
} as const

function parsePterClaimResponse(rawText: string): PterClaimResult {
  const trimmed = rawText.trim()
  if (!trimmed) {
    return { ok: true, message: '领取成功' }
  }

  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (typeof parsed === 'boolean') {
      return { ok: parsed, message: parsed ? '领取成功' : '领取失败' }
    }
    if (typeof parsed === 'object' && parsed !== null) {
      const record = parsed as Record<string, unknown>
      if ('ret' in record) {
        const ok = Number(record.ret) === 0
        const msg = typeof record.msg === 'string' && record.msg.trim()
          ? record.msg.trim()
          : (ok ? '领取成功' : '领取失败')
        return { ok, message: msg }
      }
      if (typeof record.success === 'boolean') {
        const msg = typeof record.msg === 'string' && record.msg.trim()
          ? record.msg.trim()
          : typeof record.message === 'string' && record.message.trim()
            ? record.message.trim()
            : (record.success ? '领取成功' : '领取失败')
        return { ok: record.success, message: msg }
      }
      if (typeof record.msg === 'string' && record.msg.trim()) {
        return { ok: true, message: record.msg.trim() }
      }
      return { ok: true, message: '领取成功' }
    }
    if (typeof parsed === 'string') {
      return { ok: parsed.length > 0, message: parsed || '领取失败' }
    }
    if (typeof parsed === 'number') {
      const ok = parsed !== 0
      return { ok, message: ok ? '领取成功' : '领取失败' }
    }
  }
  catch {
    // 非 JSON 文本响应按普通文本处理
  }

  const lower = trimmed.toLowerCase()
  if (lower === 'false' || lower === '0') {
    return { ok: false, message: '领取失败' }
  }
  return { ok: true, message: trimmed.slice(0, 120) }
}

/**
 * 认领种子（通用站点 - Nexus PHP）
 */
export function addNPHPClaim(
  torrentId: string,
  signal?: AbortSignal,
): Promise<LedTorrentDetails> {
  const body = new FormData()
  body.append('action', 'addClaim')
  body.append('params[torrent_id]', torrentId)
  return request<LedTorrentDetails>(API_PATHS.AJAX, {
    method: 'POST',
    headers: AJAX_HEADERS,
    body,
    responseType: 'json',
    signal,
  })
}

/**
 * 放弃认领（通用站点 - Nexus PHP）
 */
export function removeNPHPClaim(
  claimId: string,
  signal?: AbortSignal,
): Promise<LedTorrentDetails> {
  const body = new FormData()
  body.append('action', 'removeClaim')
  body.append('params[id]', claimId)
  return request<LedTorrentDetails>(API_PATHS.AJAX, {
    method: 'POST',
    headers: AJAX_HEADERS,
    body,
    responseType: 'json',
    signal,
  })
}

/**
 * 获取用户种子详情 HTML（通用站点 - Nexus PHP）
 */
export function getNPHPUsertorrentlistajax(
  params: {
    page: number
    userid: string
    type: 'seeding'
  },
  signal?: AbortSignal,
): Promise<string> {
  return request<string>(API_PATHS.USER_TORRENT_LIST_AJAX, {
    method: 'GET',
    headers: AJAX_HEADERS,
    params,
    responseType: 'text',
    signal,
  })
}

/**
 * 获取用户领取历史 HTML（通用站点 - Nexus PHP）
 */
export function getNPHPUsertorrentHistory(
  params: {
    page: number
    uid: string
  },
  signal?: AbortSignal,
): Promise<string> {
  return request<string>(API_PATHS.CLAIM_HISTORY, {
    method: 'GET',
    params,
    responseType: 'text',
    signal,
  })
}

/**
 * 获取猫站（pterclub.net / pterclub.com）用户做种列表 HTML
 */
export function getNPHPPterUsertorrentlistajax(
  params: {
    page?: number
    userid: string
    type: 'seeding'
    do_ajax?: 1
  },
  signal?: AbortSignal,
): Promise<string> {
  return request<string>(API_PATHS.PTER_USER_TORRENT_LIST, {
    method: 'GET',
    headers: AJAX_HEADERS,
    params: {
      do_ajax: params.do_ajax ?? 1,
      userid: params.userid,
      type: params.type,
      ...(params.page && params.page > 0 ? { page: params.page } : {}),
    },
    responseType: 'text',
    signal,
  })
}

/**
 * 猫站（pterclub.net / pterclub.com）领取种子
 * 先校验同源路径，兼容 JSON boolean / { ret, msg } / 普通文本或空 200 响应
 */
export async function claimPterTorrent(
  claimUrl: string,
  signal?: AbortSignal,
): Promise<PterClaimResult> {
  const safeUrl = assertSameOriginUrl(claimUrl)
  const rawText = await request<string>(safeUrl, {
    method: 'POST',
    headers: AJAX_HEADERS,
    responseType: 'text',
    signal,
  })
  return parsePterClaimResponse(rawText)
}

/**
 * 春天站（springsunday.net）认领种子
 */
export function claimSSDTorrent(
  torrentId: string,
  signal?: AbortSignal,
): Promise<LedTorrentDetails> {
  const body = new FormData()
  body.append('action', 'add')
  body.append('id', torrentId)
  return request<LedTorrentDetails>(API_PATHS.SSD_ADOPT, {
    method: 'POST',
    headers: AJAX_HEADERS,
    body,
    responseType: 'json',
    signal,
  })
}
