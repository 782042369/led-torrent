/*
 * @Author: yanghongxuan
 * @Date: 2023-11-01 15:56:38
 * @LastEditors: yanghongxuan
 * @LastEditTime: 2026-12-20 00:00:00
 * @Description: URL 与分页参数工具函数（纯函数，可测）
 */

function getFallbackOrigin(): string {
  const origin = globalThis.location?.origin
  if (origin && origin !== 'null') {
    return origin
  }
  return 'http://localhost'
}

/**
 * 解析 URL 查询参数
 * 使用 URLSearchParams.get() 避免原型链越界（如 toString / __proto__）
 */
export function getvl(
  name: string,
  search: string = globalThis.location?.search ?? '',
): string {
  return new URLSearchParams(search).get(name) ?? ''
}

/**
 * 校验字符串是否为纯数字 ID
 */
export function isValidNumericId(id: string): boolean {
  return /^\d+$/.test(id)
}

/**
 * 精确检查文档中是否存在匹配目标查询参数的下一页链接
 * 通过 URL 解析逐项比对 searchParams，避免 ?page=1 误匹配 ?page=10 及 CSS 注入
 */
export function hasNextPageLink(
  doc: Document,
  expectedParams: Record<string, string | number>,
  pathnameIncludes?: string,
): boolean {
  const entries = Object.entries(expectedParams)
  if (entries.length === 0) {
    return false
  }

  const baseOrigin = getFallbackOrigin()
  const links = Array.from(doc.querySelectorAll('a[href]'))

  for (const link of links) {
    const href = link.getAttribute('href')
    if (!href) {
      continue
    }

    let parsed: URL
    try {
      parsed = new URL(href, baseOrigin)
    }
    catch {
      continue
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      continue
    }

    if (pathnameIncludes && !parsed.pathname.includes(pathnameIncludes)) {
      continue
    }

    const matched = entries.every(
      ([key, value]) => parsed.searchParams.get(key) === String(value),
    )
    if (matched) {
      return true
    }
  }

  return false
}
