/*
 * @Author: yanghongxuan
 * @Date: 2023-11-01 15:56:38
 * @LastEditors: yanghongxuan
 * @LastEditTime: 2026-12-20 00:00:00
 * @Description: DOM 工具函数 - 纯函数，无状态
 */

export { hasNextPageLink } from './url'

/**
 * 检查是否有下一页（捕获非法选择器异常避免崩溃）
 */
export function checkForNextPage(
  doc: Document,
  nextPageLinkSelector: string,
): boolean {
  try {
    return Boolean(doc.querySelector(nextPageLinkSelector))
  }
  catch {
    return false
  }
}
