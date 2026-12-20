/*
 * @Author: yanghongxuan
 * @Date: 2026-01-14 23:50:00
 * @LastEditors: yanghongxuan
 * @LastEditTime: 2026-12-20 00:00:00
 * @Description: 路由配置与纯函数匹配工具 - 基于 URL hostname/pathname 精确匹配
 */

import { SITE_DOMAINS } from '@/core'
import { getvl } from '@/utils'

/**
 * 路由动作类型
 */
export type RouteAction = 'claim' | 'abandon' | 'claimPter' | 'claimSpring'

/**
 * 用户 ID 查询参数名
 */
export type UserIdParam = 'id' | 'uid' | 'userid'

/**
 * 结构化路由配置接口
 */
export interface RouteConfig {
  /** 路由名称 */
  readonly name: string
  /** 匹配的域名列表（精确匹配或匹配子域名；省略表示任意站点） */
  readonly hostnames?: readonly string[]
  /** 精确匹配的路径列表 */
  readonly pathnames: readonly string[]
  /** 按钮文本 */
  readonly buttonText: string
  /** 初始消息（纯文本，严禁包含 HTML 标签） */
  readonly initMessage?: string
  /** 动作类型 */
  readonly action: RouteAction
  /** 用户 ID 查询参数名（按优先级顺序提取） */
  readonly userIdParams: readonly UserIdParam[]
  /** 是否为高危操作（如弃种） */
  readonly danger?: boolean
}

/**
 * 路由配置列表（按优先级排序，越靠前优先级越高）
 */
export const ROUTES: readonly RouteConfig[] = [
  {
    name: '猫站领种',
    hostnames: SITE_DOMAINS.PTER,
    pathnames: ['/getusertorrentlist.php', '/userdetails.php'],
    buttonText: '一键认领',
    action: 'claimPter',
    userIdParams: ['userid', 'id'],
  },
  {
    name: '春天站领种',
    hostnames: [SITE_DOMAINS.SPRING_SUNDAY],
    pathnames: ['/userdetails.php'],
    buttonText: '一键认领',
    action: 'claimSpring',
    userIdParams: ['id'],
  },
  {
    name: '通用站点领种',
    pathnames: ['/userdetails.php'],
    buttonText: '一键认领',
    action: 'claim',
    userIdParams: ['id'],
  },
  {
    name: '通用站点弃种',
    pathnames: ['/claim.php'],
    buttonText: '一键弃种',
    initMessage: '放弃本人没在做种的种子',
    action: 'abandon',
    userIdParams: ['uid', 'id'],
    danger: true,
  },
]

function parseHttpUrl(href: string): URL | null {
  if (!href) {
    return null
  }
  try {
    const parsed = new URL(href)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }
    return parsed
  }
  catch {
    return null
  }
}

function normalizePathname(pathname: string): string {
  const lower = pathname.toLowerCase()
  return lower.length > 1 ? lower.replace(/\/+$/, '') : lower
}

function matchesHostname(hostname: string, allowedHosts: readonly string[]): boolean {
  const normalizedHost = hostname.toLowerCase()
  return allowedHosts.some((domain) => {
    const normalizedDomain = domain.toLowerCase()
    return normalizedHost === normalizedDomain || normalizedHost.endsWith(`.${normalizedDomain}`)
  })
}

/**
 * 基于 URL hostname 与 pathname 精确匹配路由
 */
export function matchRoute(href: string): RouteConfig | null {
  const url = parseHttpUrl(href)
  if (!url) {
    return null
  }

  const pathname = normalizePathname(url.pathname)

  for (const route of ROUTES) {
    if (route.hostnames && !matchesHostname(url.hostname, route.hostnames)) {
      continue
    }

    const pathMatched = route.pathnames.some(
      candidate => normalizePathname(candidate) === pathname,
    )
    if (pathMatched) {
      return route
    }
  }

  return null
}

/**
 * 按路由配置优先级从 URL 查询参数中提取用户 ID
 */
export function extractUserId(href: string, route: RouteConfig): string {
  const url = parseHttpUrl(href)
  if (!url) {
    return ''
  }

  for (const param of route.userIdParams) {
    const value = getvl(param, url.search).trim()
    if (value) {
      return value
    }
  }

  return ''
}
