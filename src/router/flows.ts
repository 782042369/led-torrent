/**
 * 一键领种与高危弃种操作流程编排
 */

import type { ISiteAdapter } from '@/adapters'
import type { SpeedMode } from '@/core'
import type { IUIManager } from '@/ui'

import { commonAdapter, pterAdapter, springAdapter } from '@/adapters'
import { SPEED_PROFILES } from '@/core'

import type { RouteAction, RouteConfig } from './routes'

function formatProfileHint(mode: SpeedMode): string {
  const profile = SPEED_PROFILES[mode]
  return `${profile.label}节奏（${profile.maxConcurrency} 并发 · 拟人防风控）`
}

const CLAIM_ADAPTERS: Readonly<Record<Exclude<RouteAction, 'abandon'>, ISiteAdapter>> = {
  claimPter: pterAdapter,
  claimSpring: springAdapter,
  claim: commonAdapter,
}

function getClaimAdapter(action: Exclude<RouteAction, 'abandon'>): ISiteAdapter {
  return CLAIM_ADAPTERS[action]
}

function attachCancelHandler(ui: IUIManager, controller: AbortController): void {
  ui.setOnCancel(() => {
    ui.setStatus('cancelling', '正在停止...')
    controller.abort()
  })
}

/**
 * 执行一键弃种安全流程（完整做种列表校验 + ID 隔离 + 双重面板内确认）
 */
export async function runAbandonFlow(
  userId: string,
  route: RouteConfig,
  ui: IUIManager,
  controller: AbortController,
): Promise<void> {
  const { signal } = controller

  const startConfirmed = await ui.requestConfirm({
    title: '确认执行一键弃种？',
    message: '将先扫描当前做种列表，再对比认领记录筛选未在做种的种子（不会立即弃种）。',
    confirmText: '开始扫描',
    cancelText: '取消',
    danger: true,
  })
  if (!startConfirmed) {
    ui.addMessage('已取消弃种', 'info')
    ui.flush()
    ui.setStatus('idle', route.buttonText)
    return
  }

  attachCancelHandler(ui, controller)

  // 严守 82283f4 防回归约束：先拉取当前做种已认领集合，任何错误直接抛出中止，绝不继续弃种
  ui.setStatus('loading', '正在扫描做种列表...')
  const seedingResult = await commonAdapter.loadUserTorrents(userId, {
    signal,
    onPageProgress: (page) => {
      ui.updateButton(`正在扫描做种第 ${page} 页...`)
    },
  })
  const seedingClaimedSet = new Set(seedingResult.claimedIds)
  ui.addMessage(
    `做种列表扫描完成：已认领 ${seedingClaimedSet.size} 个（共 ${seedingResult.pagesLoaded} 页）`,
    'info',
  )
  ui.flush()

  ui.setStatus('loading', '正在扫描认领记录...')
  const abandonClaimIds = await commonAdapter.loadAbandonCandidates(userId, seedingClaimedSet, {
    signal,
    onPageProgress: (page) => {
      ui.updateButton(`正在扫描认领记录第 ${page} 页...`)
    },
  })

  if (abandonClaimIds.length === 0) {
    ui.addMessage('没有检测到未在做种的认领记录', 'success')
    ui.flush()
    ui.setStatus('success', '无待弃种子')
    return
  }

  ui.addMessage(`检测到 ${abandonClaimIds.length} 个未在做种的认领记录`, 'warning')
  ui.flush()

  ui.setOnCancel(null)
  const abandonConfirmed = await ui.requestConfirm({
    title: '二次确认放弃领种',
    message: `检测到 ${abandonClaimIds.length} 个未在做种状态的认领记录，确认全部放弃吗？此操作不可撤销。`,
    confirmText: `确认放弃 (${abandonClaimIds.length})`,
    cancelText: '取消',
    danger: true,
  })
  if (!abandonConfirmed) {
    ui.addMessage('已取消弃种', 'info')
    ui.flush()
    ui.setStatus('idle', route.buttonText)
    return
  }

  const speedMode = ui.getSpeedMode()
  attachCancelHandler(ui, controller)
  ui.setStatus('running', '正在批量弃种...')
  ui.addMessage(`开始批量弃种：${formatProfileHint(speedMode)}`, 'info')
  ui.flush()
  const summary = await commonAdapter.abandonTorrents(abandonClaimIds, ui, { signal, speedMode })

  if (summary.aborted) {
    ui.addMessage(`已取消弃种（已完成 ${summary.completed} / ${summary.total}）`, 'warning')
    ui.flush()
    ui.setStatus('cancelled', '已取消，点击重试')
  }
  else {
    ui.addMessage(`一键弃种完成（共 ${summary.total} 个）`, 'success')
    ui.flush()
    ui.setStatus('success', '操作完成，刷新查看')
  }
}

/**
 * 执行一键领种流程
 */
export async function runClaimFlow(
  userId: string,
  action: Exclude<RouteAction, 'abandon'>,
  ui: IUIManager,
  controller: AbortController,
): Promise<void> {
  const { signal } = controller
  const adapter = getClaimAdapter(action)

  attachCancelHandler(ui, controller)
  ui.setStatus('loading', '正在扫描做种列表...')

  const loadResult = await adapter.loadUserTorrents(userId, {
    signal,
    onPageProgress: (page) => {
      ui.updateButton(`正在扫描第 ${page} 页...`)
    },
  })

  ui.addMessage(
    `扫描完成：可认领 ${loadResult.claimableIds.length} 个，已认领 ${loadResult.claimedIds.length} 个（共 ${loadResult.pagesLoaded} 页）`,
    'info',
  )
  ui.flush()

  if (loadResult.claimableIds.length === 0) {
    ui.addMessage('没有可认领的种子（或当前站点暂不支持）', 'info')
    ui.flush()
    ui.setStatus('success', '无待认领种子')
    return
  }

  const speedMode = ui.getSpeedMode()
  ui.setStatus('running', '正在批量认领...')
  ui.addMessage(`开始批量认领：${formatProfileHint(speedMode)}`, 'info')
  ui.flush()
  const summary = await adapter.handleLedTorrent(loadResult.claimableIds, ui, { signal, speedMode })

  if (summary.aborted) {
    ui.addMessage(`已取消认领（已完成 ${summary.completed} / ${summary.total}）`, 'warning')
    ui.flush()
    ui.setStatus('cancelled', '已取消，点击重试')
  }
  else {
    ui.addMessage(`一键认领完成（共 ${summary.total} 个）`, 'success')
    ui.flush()
    ui.setStatus('success', '操作完成，刷新查看')
  }
}
