/**
 * 路由主入口 - 初始化 Shadow DOM 面板、同步跨站设置并分发领种/弃种流程
 */

import type { IUIManager, UserSettings } from '@/ui'

import { getErrorMessage, isAbortError } from '@/core'
import { ButtonAnimator, UICreator, UIManager } from '@/ui'
import { isValidNumericId, registerMenuCommand } from '@/utils'

import { runAbandonFlow, runClaimFlow } from './flows'
import { extractUserId, matchRoute } from './routes'
import { loadUnifiedSettings, saveUnifiedSettings, watchUnifiedSettings } from './settings-store'

export type { RouteAction, RouteConfig, UserIdParam } from './routes'
export { extractUserId, matchRoute, ROUTES } from './routes'

const ROOT_SELECTOR = '[data-led-torrent-root="true"]'

let activeUI: IUIManager | null = null
let menuRegistered = false

function ensureMenuRegistered(): void {
  if (menuRegistered) {
    return
  }
  registerMenuCommand('⚙️ LED Torrent 统一设置', () => {
    activeUI?.openSettings()
  })
  menuRegistered = true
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
    ui.setSpeedMode(route.action === 'abandon'
      ? settings.abandonSpeedMode
      : settings.claimSpeedMode)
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

  const stopWatchingSettings = watchUnifiedSettings((synced) => {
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
