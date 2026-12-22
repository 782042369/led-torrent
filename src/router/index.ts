/*
 * @Author: yanghongxuan
 * @Date: 2026-01-14 23:50:00
 * @LastEditors: yanghongxuan
 * @LastEditTime: 2026-12-20 00:00:00
 * @Description: 路由主入口 - 初始化 Shadow DOM 面板、分发适配器与安全执行领种/弃种
 */

import type { ISiteAdapter } from '@/adapters'
import type { SpeedMode } from '@/core'
import type { IUIManager, UserSettings } from '@/ui'

import { commonAdapter, pterAdapter, springAdapter } from '@/adapters'
import { getErrorMessage, isAbortError, SPEED_PROFILES } from '@/core'
import { ButtonAnimator, DEFAULT_USER_SETTINGS, normalizeUserSettings, UICreator, UIManager } from '@/ui'
import { getPersistedValue, isValidNumericId, registerMenuCommand, setPersistedValue, watchPersistedValue } from '@/utils'

import type { RouteAction, RouteConfig } from './routes'

import { extractUserId, matchRoute } from './routes'

export type { RouteAction, RouteConfig, UserIdParam } from './routes'
export { extractUserId, matchRoute, ROUTES } from './routes'

const ROOT_SELECTOR = '[data-led-torrent-root="true"]'
const SETTINGS_STORAGE_KEY = 'led-torrent:settings:v1'
const LEGACY_CLAIM_SPEED_KEY = 'led-torrent:speed-mode:claim'
const LEGACY_ABANDON_SPEED_KEY = 'led-torrent:speed-mode:abandon'
const LEGACY_COLLAPSED_KEY = 'led-torrent:panel-collapsed'
const LEGACY_OPACITY_KEY = 'led-torrent:panel-opacity'

const LEGACY_OPACITY_MAP: Record<string, number> = {
  solid: 100,
  medium: 65,
  low: 35,
}

let activeUI: IUIManager | null = null
let menuRegistered = false

function loadUnifiedSettings(): UserSettings {
  const stored = getPersistedValue<unknown>(SETTINGS_STORAGE_KEY, null)
  if (stored !== null && typeof stored === 'object') {
    return normalizeUserSettings(stored)
  }

  // 平滑迁移 v1.9.0 / v1.10.0 旧版独立配置键
  const legacyOpacity = getPersistedValue<unknown>(LEGACY_OPACITY_KEY, undefined)
  const mappedOpacity = typeof legacyOpacity === 'string' && legacyOpacity in LEGACY_OPACITY_MAP
    ? LEGACY_OPACITY_MAP[legacyOpacity]
    : typeof legacyOpacity === 'number'
      ? legacyOpacity
      : DEFAULT_USER_SETTINGS.opacity

  return normalizeUserSettings({
    collapsed: getPersistedValue<unknown>(LEGACY_COLLAPSED_KEY, DEFAULT_USER_SETTINGS.collapsed),
    opacity: mappedOpacity,
    claimSpeedMode: getPersistedValue<unknown>(LEGACY_CLAIM_SPEED_KEY, DEFAULT_USER_SETTINGS.claimSpeedMode),
    abandonSpeedMode: getPersistedValue<unknown>(LEGACY_ABANDON_SPEED_KEY, DEFAULT_USER_SETTINGS.abandonSpeedMode),
  })
}

function saveUnifiedSettings(settings: UserSettings): void {
  setPersistedValue(SETTINGS_STORAGE_KEY, settings)
}

function ensureMenuRegistered(): void {
  if (menuRegistered) {
    return
  }
  registerMenuCommand('⚙️ LED Torrent 统一设置', () => {
    activeUI?.openSettings()
  })
  menuRegistered = true
}

function formatProfileHint(mode: SpeedMode): string {
  const profile = SPEED_PROFILES[mode]
  return `${profile.label}节奏（${profile.maxConcurrency} 并发 · 拟人防风控）`
}

function getClaimAdapter(action: Exclude<RouteAction, 'abandon'>): ISiteAdapter {
  switch (action) {
    case 'claimPter':
      return pterAdapter
    case 'claimSpring':
      return springAdapter
    case 'claim':
      return commonAdapter
  }
}

function attachCancelHandler(ui: IUIManager, controller: AbortController): void {
  ui.setOnCancel(() => {
    ui.setStatus('cancelling', '正在停止...')
    controller.abort()
  })
}

async function runAbandonFlow(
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

async function runClaimFlow(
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

/**
 * 初始化应用：匹配路由、防重复挂载、创建 Shadow DOM 面板并绑定安全操作流
 */
export function initApp(href: string = globalThis.location?.href ?? ''): IUIManager | null {
  const route = matchRoute(href)
  if (!route) {
    return null
  }

  if (!document.body || document.querySelector(ROOT_SELECTOR)) {
    return null
  }

  const elements = UICreator.createPanel()
  const ui = new UIManager(elements)
  const button = ui.getButton()

  const applySpeedFromSettings = (settings: UserSettings) => {
    ui.setSpeedMode(route.action === 'abandon' ? settings.abandonSpeedMode : settings.claimSpeedMode)
  }

  const initialSettings = loadUnifiedSettings()
  ui.setTitle(route.name)
  ui.applySettings(initialSettings)
  applySpeedFromSettings(initialSettings)

  ui.onSettingsChange((nextSettings) => {
    saveUnifiedSettings(nextSettings)
    applySpeedFromSettings(nextSettings)
  })

  ui.onSpeedModeChange((mode) => {
    const current = ui.getSettings()
    const updated: UserSettings = route.action === 'abandon'
      ? { ...current, abandonSpeedMode: mode }
      : { ...current, claimSpeedMode: mode }
    ui.applySettings(updated)
    saveUnifiedSettings(updated)
  })

  const stopWatchingSettings = watchPersistedValue<unknown>(SETTINGS_STORAGE_KEY, (rawValue) => {
    const synced = normalizeUserSettings(rawValue)
    ui.applySettings(synced)
    applySpeedFromSettings(synced)
  })

  activeUI = ui
  ensureMenuRegistered()

  ui.onDestroy(() => {
    stopWatchingSettings()
    if (activeUI === ui) {
      activeUI = null
    }
  })

  ui.setStatus('idle', route.buttonText)

  if (route.danger) {
    button.classList.add('lt-btn--danger')
  }

  if (route.initMessage) {
    ui.addMessage(route.initMessage, 'info')
    ui.flush()
  }

  let running = false

  button.addEventListener('click', async (event: MouseEvent) => {
    if (running) {
      event.preventDefault()
      return
    }

    ButtonAnimator.animate(event)

    const userId = extractUserId(href, route)
    if (!isValidNumericId(userId)) {
      ui.addMessage('未检测到有效的数字用户 ID，无法执行操作', 'error')
      ui.flush()
      ui.setStatus('error', '参数无效')
      return
    }

    running = true
    const controller = new AbortController()

    try {
      if (route.action === 'abandon') {
        await runAbandonFlow(userId, route, ui, controller)
      }
      else {
        await runClaimFlow(userId, route.action, ui, controller)
      }
    }
    catch (error: unknown) {
      if (isAbortError(error)) {
        ui.addMessage('操作已取消', 'warning')
        ui.flush()
        ui.setStatus('cancelled', '已取消，点击重试')
      }
      else {
        console.error('[LED Torrent] Action failed:', error)
        ui.addMessage(`执行失败：${getErrorMessage(error)}`, 'error')
        ui.flush()
        ui.setStatus('error', '执行失败，点击重试')
      }
    }
    finally {
      running = false
      ui.setOnCancel(null)
    }
  })

  document.body.appendChild(ui.getHost())
  return ui
}
