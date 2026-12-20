/*
 * @Author: yanghongxuan
 * @Date: 2024-12-23 12:50:14
 * @LastEditors: yanghongxuan
 * @LastEditTime: 2026-12-20 00:00:00
 * @Description: Springsunday 站点适配器 - 适配春天站（springsunday.net）
 */

import { claimSSDTorrent, getNPHPUsertorrentlistajax } from '@/core'
import { hasNextPageLink, isValidNumericId } from '@/utils'

import { BaseSiteAdapter, DOMHelper } from './base'

const BTN_ID_PATTERN = /^btn(\d+)$/

function getFallbackOrigin(): string {
  const origin = globalThis.location?.origin
  if (origin && origin !== 'null') {
    return origin
  }
  return 'http://localhost'
}

function extractBtnTorrentId(el: Element): string {
  const rawId = DOMHelper.getAttr(el, 'id').trim()
  const match = BTN_ID_PATTERN.exec(rawId)
  return match ? match[1] : ''
}

function extractClaimedTorrentId(el: Element): string {
  const fromBtnId = extractBtnTorrentId(el)
  if (fromBtnId) {
    return fromBtnId
  }

  const fromDataId = DOMHelper.getAttr(el, 'data-id').trim()
  if (isValidNumericId(fromDataId)) {
    return fromDataId
  }

  const detailsLink = el.closest('tr')?.querySelector('a[href*="details.php"]')
  const href = detailsLink?.getAttribute('href')
  if (!href) {
    return ''
  }

  try {
    const parsed = new URL(href, getFallbackOrigin())
    const id = parsed.searchParams.get('id')?.trim() ?? ''
    return isValidNumericId(id) ? id : ''
  }
  catch {
    return ''
  }
}

/**
 * 春天站适配器
 */
export class SpringSiteAdapter extends BaseSiteAdapter {
  readonly siteName = '春天站'

  protected async fetchPageData(
    page: number,
    userid: string,
    signal?: AbortSignal,
  ): Promise<string> {
    return getNPHPUsertorrentlistajax({
      page,
      userid,
      type: 'seeding',
    }, signal)
  }

  protected parsePageData(
    doc: Document,
    claimableSet: Set<string>,
    claimedSet: Set<string>,
  ): void {
    const claimDoms = Array.from(doc.querySelectorAll('.btn[id^="btn"]'))
    for (const el of claimDoms) {
      const id = extractBtnTorrentId(el)
      if (id && isValidNumericId(id)) {
        claimableSet.add(id)
      }
    }

    const nowrapDoms = Array.from(doc.querySelectorAll('.nowrap'))
    for (const el of nowrapDoms) {
      if (el.textContent?.trim() !== '已认领') {
        continue
      }
      const id = extractClaimedTorrentId(el)
      if (id && isValidNumericId(id)) {
        claimedSet.add(id)
      }
    }
  }

  protected hasNextPage(doc: Document, nextPage: number, userid: string): boolean {
    return hasNextPageLink(doc, { userid, type: 'seeding', page: nextPage })
  }

  protected async claimOneTorrent(id: string, signal?: AbortSignal): Promise<string> {
    const data = await claimSSDTorrent(id, signal)
    const msg = typeof data.msg === 'string' ? data.msg.trim() : ''
    return msg || (data.ret === 0 ? '领取成功' : '领取失败')
  }
}

/**
 * 春天站适配器单例
 */
export const springAdapter = new SpringSiteAdapter()
