/*
 * @Author: yanghongxuan
 * @Date: 2023-11-01 15:56:38
 * @LastEditors: yanghongxuan
 * @LastEditTime: 2026-12-20 00:00:00
 * @Description: 格式化与安全转义工具函数
 */

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '\'': '&#39;',
}

/**
 * 转义 HTML 特殊字符，防止 XSS
 */
export function escapeHtml(str: string): string {
  return str.replace(/[&<>"']/g, ch => HTML_ESCAPE_MAP[ch] ?? ch)
}

/**
 * 将统计对象格式化为纯文本行数组（无 HTML 注入风险）
 */
export function formatStatsEntries(stats: Record<string, number>): string[] {
  return Object.entries(stats).map(([key, value]) => `${key}: ${value}`)
}

/**
 * 拼接提示信息为经过 HTML 转义的安全列表项字符串
 */
export function getLedMsg(msglist: Record<string, number>): string {
  return Object.entries(msglist)
    .map(([key, value]) => `<li>${escapeHtml(key)}: ${escapeHtml(String(value))}</li>`)
    .join('')
}
