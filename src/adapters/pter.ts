/*
 * @Author: yanghongxuan
 * @Date: 2024-12-23 12:50:14
 * @LastEditors: yanghongxuan
 * @LastEditTime: 2026-12-20 00:00:00
 * @Description: Pter 站点适配器 - 适配猫站（pterclub.net / pterclub.com）
 */

import { claimPterTorrent, getNPHPPterUsertorrentlistajax } from '@/core'
import { hasNextPageLink } from '@/utils'

import { BaseSiteAdapter, DOMHelper } from './base'

/**
 * 猫站适配器
 * 补回 8e10736 修复：传 do_ajax=1，使用精确 URL 分页匹配与强类型响应解析
 */
export class PterSiteAdapter extends BaseSiteAdapter {
  readonly siteName = '猫站'

  protected async fetchPageData(
    page: number,
    userid: string,
    signal?: AbortSignal,
  ): Promise<string> {
    return getNPHPPterUsertorrentlistajax({
      userid,
      type: 'seeding',
      do_ajax: 1,
      ...(page > 0 ? { page } : {}),
    }, signal)
  }

  protected parsePageData(
    doc: Document,
    claimableSet: Set<string>,
    claimedSet: Set<string>,
  ): void {
    const claimDoms = Array.from(doc.querySelectorAll('.claim-confirm'))
    for (const el of claimDoms) {
      const claimUrl = DOMHelper.getAttr(el, 'data-url').trim()
      if (claimUrl) {
        claimableSet.add(claimUrl)
      }
    }

    const removeDoms = Array.from(doc.querySelectorAll('.remove-confirm'))
    for (const el of removeDoms) {
      const removeUrl = DOMHelper.getAttr(el, 'data-url').trim()
      if (removeUrl) {
        claimedSet.add(removeUrl)
      }
    }
  }

  protected hasNextPage(doc: Document, nextPage: number, userid: string): boolean {
    return hasNextPageLink(doc, { userid, type: 'seeding', page: nextPage })
  }

  protected async claimOneTorrent(claimUrl: string, signal?: AbortSignal): Promise<string> {
    const result = await claimPterTorrent(claimUrl, signal)
    return result.message
  }
}

/**
 * 猫站适配器单例
 */
export const pterAdapter = new PterSiteAdapter()
