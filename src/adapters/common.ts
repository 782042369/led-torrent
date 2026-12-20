/*
 * @Author: yanghongxuan
 * @Date: 2024-12-23 12:50:14
 * @LastEditors: yanghongxuan
 * @LastEditTime: 2026-12-20 00:00:00
 * @Description: 通用站点适配器（Nexus PHP 标准 PT 站点）
 */

import type { IUIManager } from '@/ui'

import {
  addNPHPClaim,
  DEFAULTS,
  getNPHPUsertorrentHistory,
  getNPHPUsertorrentlistajax,
  removeNPHPClaim,
} from '@/core'
import { hasNextPageLink } from '@/utils'

import type { BatchExecutionOptions, BatchExecutionSummary, LoadOptions } from './base'

import { BaseSiteAdapter, DOMHelper, throwIfAborted } from './base'

function isAbandonButton(button: Element): boolean {
  const text = button.textContent?.trim() ?? ''
  return text.includes('弃') || text.includes('棄') || /remove|abandon/i.test(text)
}

function isClaimButton(button: Element): boolean {
  const text = button.textContent?.trim() ?? ''
  if (/remove|abandon/i.test(text)) {
    return false
  }
  return text.includes('领') || text.includes('領') || /claim/i.test(text)
}

/**
 * 通用 Nexus PHP 站点适配器
 * 继承 BaseSiteAdapter 获得统一分页与并发限流能力，并独立提供安全的弃种流程
 */
export class CommonSiteAdapter extends BaseSiteAdapter {
  readonly siteName = '通用站点'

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
    const tdList = Array.from(doc.querySelectorAll('td'))
    for (const td of tdList) {
      const buttons = td.querySelectorAll('button')
      if (buttons.length < 2) {
        continue
      }

      const claimButton = buttons[0]
      const abandonButton = buttons[1]
      const torrentId = claimButton.getAttribute('data-torrent_id')?.trim()
        || abandonButton.getAttribute('data-torrent_id')?.trim()
        || ''

      if (!torrentId) {
        continue
      }

      if (isClaimButton(claimButton) && !DOMHelper.isVisible(abandonButton)) {
        claimableSet.add(torrentId)
      }

      if (!DOMHelper.isVisible(claimButton) && isAbandonButton(abandonButton)) {
        claimedSet.add(torrentId)
      }
    }
  }

  protected hasNextPage(doc: Document, nextPage: number): boolean {
    return hasNextPageLink(doc, { page: nextPage }, 'getusertorrentlistajax.php')
  }

  protected async claimOneTorrent(torrentId: string, signal?: AbortSignal): Promise<string> {
    const data = await addNPHPClaim(torrentId, signal)
    return data.msg || (data.ret === 0 ? '领取成功' : '领取失败')
  }

  /**
   * 加载待弃种的领取记录 claim_id 列表
   * 仅当认领记录对应的 torrent_id 不在当前做种集合 seedingClaimedIds 中时才纳入候选，
   * 且严格只返回 claim_id（绝不混入 torrent_id，严守 82283f4 防回归红线）
   */
  async loadAbandonCandidates(
    uid: string,
    seedingClaimedIds: ReadonlySet<string>,
    options?: LoadOptions,
  ): Promise<string[]> {
    const signal = options?.signal
    const maxPages = Math.max(1, Math.floor(options?.maxPages ?? DEFAULTS.MAX_PAGES))
    const abandonClaimIds = new Set<string>()
    const parser = new DOMParser()

    let page = 0
    let pagesLoaded = 0
    let hasMore = true

    while (hasMore && pagesLoaded < maxPages) {
      throwIfAborted(signal)
      options?.onPageProgress?.(page + 1)

      const html = await getNPHPUsertorrentHistory({ page, uid }, signal)
      throwIfAborted(signal)

      const doc = parser.parseFromString(html, 'text/html')
      const tdList = Array.from(doc.querySelectorAll('#claim-table td'))

      for (const td of tdList) {
        const buttons = td.querySelectorAll('button')
        if (buttons.length < 2) {
          continue
        }

        const claimButton = buttons[0]
        const abandonButton = buttons[1]
        const torrentId = abandonButton.getAttribute('data-torrent_id')?.trim() ?? ''
        const claimId = abandonButton.getAttribute('data-claim_id')?.trim() ?? ''

        if (!torrentId || !claimId) {
          continue
        }

        if (
          !DOMHelper.isVisible(claimButton)
          && isAbandonButton(abandonButton)
          && !seedingClaimedIds.has(torrentId)
        ) {
          abandonClaimIds.add(claimId)
        }
      }

      pagesLoaded++
      hasMore = hasNextPageLink(doc, { uid, page: page + 1 })
      page++
    }

    return Array.from(abandonClaimIds)
  }

  /**
   * 批量并发限流执行弃种操作（参数必须为领取记录 claim_id 列表）
   */
  async abandonTorrents(
    claimIds: readonly string[],
    ui: IUIManager,
    options?: BatchExecutionOptions,
  ): Promise<BatchExecutionSummary> {
    return this.executeBatch(
      claimIds,
      ui,
      async (claimId, signal) => {
        const data = await removeNPHPClaim(claimId, signal)
        return data.msg || (data.ret === 0 ? '放弃成功' : '放弃失败')
      },
      options,
    )
  }
}

/**
 * 通用站点适配器单例
 */
export const commonAdapter = new CommonSiteAdapter()
