/*
 * @Description: Shadow DOM UI 组件（UICreator / UIManager / ButtonAnimator）单元测试
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  ButtonAnimator,
  DEFAULT_MAX_LOG_ITEMS,
  DEFAULT_USER_SETTINGS,
  normalizeUserSettings,
  UICreator,
  UIManager,
} from '@/ui/components'

function createMountedPanel(maxLogItems = DEFAULT_MAX_LOG_ITEMS) {
  const elements = UICreator.createPanel()
  document.body.appendChild(elements.host)
  const manager = new UIManager(elements, maxLogItems)
  return { elements, manager }
}

describe('ui - UICreator & UIManager', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('createPanel() 挂载 Shadow DOM、data-led-torrent-root、注入 <style> 并包含完整 ARIA 属性', () => {
    const { elements, manager } = createMountedPanel()

    expect(elements.host.getAttribute('data-led-torrent-root')).toBe('true')
    expect(elements.shadowRoot).toBeInstanceOf(ShadowRoot)
    expect(elements.shadowRoot.querySelector('style')).not.toBeNull()

    expect(elements.panel.getAttribute('role')).toBe('region')
    expect(elements.panel.getAttribute('aria-label')).toBeTruthy()
    expect(elements.collapseButton.getAttribute('aria-expanded')).toBe('true')
    expect(elements.button.getAttribute('aria-busy')).toBe('false')
    expect(elements.progressBar.getAttribute('role')).toBe('progressbar')
    expect(elements.progressBar.getAttribute('aria-valuemin')).toBe('0')
    expect(elements.confirmContainer.getAttribute('role')).toBe('alertdialog')
    expect(elements.statsList.getAttribute('role')).toBe('status')
    expect(elements.statsList.getAttribute('aria-live')).toBe('polite')
    expect(elements.messageList.getAttribute('role')).toBe('log')
    expect(elements.messageList.getAttribute('aria-live')).toBe('polite')
    expect(elements.messageList.getAttribute('aria-atomic')).toBe('false')

    manager.destroy()
  })

  it('安全测试(XSS)：addMessage 与 showStats 均按纯文本渲染，ShadowRoot 内无注入元素', () => {
    const { elements, manager } = createMountedPanel()

    manager.addMessage('<img src=x onerror=alert(1)>', 'warning')
    manager.flush()
    manager.showStats({ '<b>tag</b>': 2 })

    expect(elements.shadowRoot.querySelector('img')).toBeNull()
    expect(elements.shadowRoot.querySelector('b')).toBeNull()
    expect(elements.messageList.textContent).toContain('<img src=x onerror=alert(1)>')
    expect(elements.statsList.textContent).toContain('<b>tag</b>:')
    expect(elements.statsList.textContent).toContain('2')

    manager.destroy()
  })

  it('防抖饥饿回归：每 20ms 持续调用 addMessage 10 次，50ms 节流窗口到达后立即刷新', async () => {
    vi.useFakeTimers()
    const { elements, manager } = createMountedPanel()

    for (let i = 1; i <= 10; i++) {
      manager.addMessage(`msg-${i}`)

      if (i === 3) {
        // t=40ms：尚未满 50ms，仍未刷新
        expect(elements.messageList.childElementCount).toBe(0)
        // 再过 10ms 到达 t=50ms，应立即刷新前 3 条而不是被后续调用无限推迟
        await vi.advanceTimersByTimeAsync(10)
        expect(elements.messageList.childElementCount).toBe(3)
        await vi.advanceTimersByTimeAsync(10)
      }
      else if (i < 10) {
        await vi.advanceTimersByTimeAsync(20)
      }
    }

    await vi.advanceTimersByTimeAsync(50)
    expect(elements.messageList.childElementCount).toBe(10)
    expect(elements.messageList.firstElementChild?.textContent).toBe('msg-1')
    expect(elements.messageList.lastElementChild?.textContent).toBe('msg-10')

    manager.destroy()
  })

  it('达到 30 条批量阈值时立即刷新，无需等待定时器', () => {
    vi.useFakeTimers()
    const { elements, manager } = createMountedPanel()

    for (let i = 1; i <= 30; i++) {
      manager.addMessage(`batch-${i}`)
    }

    expect(elements.messageList.childElementCount).toBe(30)
    expect(vi.getTimerCount()).toBe(0)

    manager.destroy()
  })

  it('超过 200 条上限时环形裁剪最旧节点并显示省略计数', () => {
    const { elements, manager } = createMountedPanel()

    for (let i = 1; i <= 205; i++) {
      manager.addMessage(`log-${i}`)
    }
    manager.flush()

    expect(elements.messageList.childElementCount).toBe(200)
    expect(elements.messageList.firstElementChild?.textContent).toBe('log-6')
    expect(elements.messageList.lastElementChild?.textContent).toBe('log-205')
    expect(elements.logNotice.hidden).toBe(false)
    expect(elements.logNotice.textContent).toBe('已省略 5 条更早日志')

    manager.destroy()
  })

  it('clearMessages() 取消挂起定时器并清空队列、DOM 与省略计数', async () => {
    vi.useFakeTimers()
    const { elements, manager } = createMountedPanel()

    manager.addMessage('pending-message')
    expect(vi.getTimerCount()).toBe(1)

    manager.clearMessages()
    expect(vi.getTimerCount()).toBe(0)
    expect(elements.messageList.childElementCount).toBe(0)
    expect(elements.logNotice.hidden).toBe(true)

    await vi.advanceTimersByTimeAsync(100)
    expect(elements.messageList.childElementCount).toBe(0)

    manager.destroy()
  })

  it('updateProgress(3, 10) 渲染 3 / 10 (30%) 并同步进度条与 ARIA 属性', () => {
    const { elements, manager } = createMountedPanel()

    manager.updateProgress(3, 10, '认领中')

    expect(elements.progressContainer.hidden).toBe(false)
    expect(elements.progressLabel.textContent).toBe('认领中')
    expect(elements.progressText.textContent).toBe('3 / 10 (30%)')
    expect(elements.progressFill.style.width).toBe('30%')
    expect(elements.progressBar.getAttribute('aria-valuemin')).toBe('0')
    expect(elements.progressBar.getAttribute('aria-valuemax')).toBe('10')
    expect(elements.progressBar.getAttribute('aria-valuenow')).toBe('3')
    expect(elements.progressBar.getAttribute('aria-valuetext')).toBe('3 / 10 (30%)')

    manager.destroy()
  })

  describe('requestConfirm', () => {
    it('点击确认返回 true', async () => {
      const { elements, manager } = createMountedPanel()

      const promise = manager.requestConfirm({ title: '确认认领', message: '继续？' })
      expect(elements.confirmContainer.hidden).toBe(false)
      elements.confirmOkButton.click()

      await expect(promise).resolves.toBe(true)
      expect(elements.confirmContainer.hidden).toBe(true)
      manager.destroy()
    })

    it('点击取消返回 false', async () => {
      const { elements, manager } = createMountedPanel()

      const promise = manager.requestConfirm({ title: '确认认领', message: '继续？' })
      elements.confirmCancelButton.click()

      await expect(promise).resolves.toBe(false)
      expect(elements.confirmContainer.hidden).toBe(true)
      manager.destroy()
    })

    it('按 Escape 返回 false', async () => {
      const { elements, manager } = createMountedPanel()

      const promise = manager.requestConfirm({ title: '确认认领', message: '继续？' })
      elements.confirmContainer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

      await expect(promise).resolves.toBe(false)
      expect(elements.confirmContainer.hidden).toBe(true)
      manager.destroy()
    })

    it('重复调用时使前一个挂起确认返回 false', async () => {
      const { elements, manager } = createMountedPanel()

      const first = manager.requestConfirm({ title: '第一次', message: '1' })
      const second = manager.requestConfirm({ title: '第二次', message: '2' })

      await expect(first).resolves.toBe(false)
      elements.confirmOkButton.click()
      await expect(second).resolves.toBe(true)

      manager.destroy()
    })

    it('destroy() 时使挂起确认返回 false，且销毁后调用直接返回 false', async () => {
      const { manager } = createMountedPanel()

      const pending = manager.requestConfirm({ title: '待处理', message: 'x' })
      manager.destroy()

      await expect(pending).resolves.toBe(false)
      await expect(manager.requestConfirm({ title: '已销毁', message: 'y' })).resolves.toBe(false)
    })
  })

  it('setOnCancel() 控制停止按钮显隐与回调触发', () => {
    const { elements, manager } = createMountedPanel()
    const onCancel = vi.fn()

    expect(elements.cancelButton.hidden).toBe(true)

    manager.setOnCancel(onCancel)
    expect(elements.cancelButton.hidden).toBe(false)
    expect(elements.cancelButton.disabled).toBe(false)

    elements.cancelButton.click()
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(elements.cancelButton.disabled).toBe(true)

    manager.setOnCancel(null)
    expect(elements.cancelButton.hidden).toBe(true)

    manager.destroy()
  })

  it('destroy() 移除 host 并清理待执行定时器', () => {
    vi.useFakeTimers()
    const { elements, manager } = createMountedPanel()

    manager.addMessage('queued')
    expect(elements.host.isConnected).toBe(true)
    expect(vi.getTimerCount()).toBe(1)

    manager.destroy()
    expect(elements.host.isConnected).toBe(false)
    expect(vi.getTimerCount()).toBe(0)

    // 重复 destroy 安全幂等，且销毁后 addMessage 无副作用
    manager.destroy()
    manager.addMessage('after destroy')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('速度档位切换器默认 balanced，支持点击切换、繁忙禁用与 destroy 解绑', () => {
    const { elements, manager } = createMountedPanel()
    const onChange = vi.fn()
    manager.onSpeedModeChange(onChange)

    expect(manager.getSpeedMode()).toBe('balanced')
    expect(elements.speedButtons.balanced.getAttribute('aria-checked')).toBe('true')
    expect(elements.speedButtons.safe.getAttribute('aria-checked')).toBe('false')

    elements.speedButtons.fast.click()
    expect(manager.getSpeedMode()).toBe('fast')
    expect(elements.speedButtons.fast.getAttribute('aria-checked')).toBe('true')
    expect(elements.speedButtons.balanced.getAttribute('aria-checked')).toBe('false')
    expect(onChange).toHaveBeenCalledWith('fast')

    // 繁忙状态下禁用切换
    manager.setStatus('running', '运行中...')
    expect(elements.speedButtons.safe.disabled).toBe(true)
    elements.speedButtons.safe.click()
    expect(manager.getSpeedMode()).toBe('fast')
    expect(onChange).toHaveBeenCalledTimes(1)

    // setSpeedMode 不触发回调
    manager.setStatus('idle', '就绪')
    manager.setSpeedMode('safe')
    expect(manager.getSpeedMode()).toBe('safe')
    expect(onChange).toHaveBeenCalledTimes(1)

    manager.destroy()
    elements.speedButtons.fast.click()
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('updateProgress 支持 ETA 格式化，完成后自动隐藏 ETA', () => {
    const { elements, manager } = createMountedPanel()

    manager.updateProgress(10, 100, undefined, 45)
    expect(elements.progressText.textContent).toBe('10 / 100 (10%) · 约 45秒')

    manager.updateProgress(20, 100, undefined, 120)
    expect(elements.progressText.textContent).toBe('20 / 100 (20%) · 约 2分钟')

    manager.updateProgress(30, 100, undefined, 125)
    expect(elements.progressText.textContent).toBe('30 / 100 (30%) · 约 2分5秒')

    manager.updateProgress(100, 100, undefined, 10)
    expect(elements.progressText.textContent).toBe('100 / 100 (100%)')

    manager.destroy()
  })

  it('折叠状态切换支持 isCollapsed / setCollapsed / onCollapsedChange 与 destroy 解绑', () => {
    const { elements, manager } = createMountedPanel()
    const onCollapsed = vi.fn()
    manager.onCollapsedChange(onCollapsed)

    expect(manager.isCollapsed()).toBe(false)
    expect(elements.panel.classList.contains('lt-panel--collapsed')).toBe(false)

    elements.collapseButton.click()
    expect(manager.isCollapsed()).toBe(true)
    expect(elements.panel.classList.contains('lt-panel--collapsed')).toBe(true)
    expect(elements.collapseButton.getAttribute('aria-expanded')).toBe('false')
    expect(onCollapsed).toHaveBeenCalledWith(true)

    // setCollapsed 不触发回调
    manager.setCollapsed(false)
    expect(manager.isCollapsed()).toBe(false)
    expect(onCollapsed).toHaveBeenCalledTimes(1)

    manager.destroy()
    elements.collapseButton.click()
    expect(onCollapsed).toHaveBeenCalledTimes(1)
  })

  it('统一设置面板支持滑块/预设透明度、悬停恢复、尺寸、折叠双向同步、默认节奏与恢复默认', () => {
    vi.useFakeTimers()
    const { elements, manager } = createMountedPanel()
    const onSettingsChange = vi.fn()
    manager.onSettingsChange(onSettingsChange)

    // 先折叠，打开统一设置时应自动展开
    manager.setCollapsed(true)
    elements.settingsButton.click()
    expect(manager.isCollapsed()).toBe(false)
    expect(elements.settingsContainer.hidden).toBe(false)
    expect(elements.panel.dataset.settingsOpen).toBe('true')

    // 透明度滑块与预览标记
    elements.opacityRange.value = '40'
    elements.opacityRange.dispatchEvent(new Event('input', { bubbles: true }))
    expect(manager.getSettings().opacity).toBe(40)
    expect(elements.opacityValueEl.textContent).toBe('40%')
    expect(elements.panel.style.getPropertyValue('--lt-idle-opacity')).toBe('0.4')
    expect(elements.panel.dataset.previewOpacity).toBe('true')

    // 快捷预设 30%
    const preset30 = elements.opacityPresetButtons.find(p => p.value === 30)!.button
    preset30.click()
    expect(manager.getSettings().opacity).toBe(30)
    expect(elements.opacityValueEl.textContent).toBe('30%')

    // 悬停自动恢复清晰开关
    elements.hoverRestoreCheckbox.checked = false
    elements.hoverRestoreCheckbox.dispatchEvent(new Event('change', { bubbles: true }))
    expect(manager.getSettings().hoverRestoreOpacity).toBe(false)
    expect(elements.panel.dataset.hoverRestore).toBe('false')

    // 面板尺寸切换为迷你
    elements.sizeButtons.mini.click()
    expect(manager.getSettings().panelSize).toBe('mini')
    expect(elements.panel.dataset.size).toBe('mini')

    // 默认领种/弃种节奏
    elements.claimSpeedButtons.fast.click()
    elements.abandonSpeedButtons.balanced.click()
    expect(manager.getSettings().claimSpeedMode).toBe('fast')
    expect(manager.getSettings().abandonSpeedMode).toBe('balanced')

    // 折叠复选框与标题栏按钮双向同步
    elements.collapsedCheckbox.checked = true
    elements.collapsedCheckbox.dispatchEvent(new Event('change', { bubbles: true }))
    expect(manager.isCollapsed()).toBe(true)
    expect(elements.collapseButton.getAttribute('aria-expanded')).toBe('false')

    // 恢复默认
    elements.settingsResetButton.click()
    expect(manager.getSettings()).toEqual(DEFAULT_USER_SETTINGS)
    expect(elements.panel.style.getPropertyValue('--lt-idle-opacity')).toBe('1')
    expect(elements.panel.dataset.size).toBe('compact')

    // 按 Escape 关闭设置视图
    elements.settingsContainer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(elements.settingsContainer.hidden).toBe(true)
    expect(elements.panel.dataset.settingsOpen).toBeUndefined()

    expect(onSettingsChange).toHaveBeenCalled()
    const callsBeforeDestroy = onSettingsChange.mock.calls.length
    manager.destroy()
    preset30.click()
    expect(onSettingsChange).toHaveBeenCalledTimes(callsBeforeDestroy)
  })

  it('normalizeUserSettings 正确钳制透明度边界并回落非法字段', () => {
    expect(normalizeUserSettings(null)).toEqual(DEFAULT_USER_SETTINGS)
    expect(normalizeUserSettings({
      collapsed: 'bad',
      opacity: 5,
      hoverRestoreOpacity: 'yes',
      panelSize: 'huge',
      claimSpeedMode: 'turbo',
      abandonSpeedMode: 'fast',
    })).toEqual({
      collapsed: false,
      opacity: 20,
      hoverRestoreOpacity: true,
      panelSize: 'compact',
      claimSpeedMode: 'balanced',
      abandonSpeedMode: 'fast',
    })
    expect(normalizeUserSettings({ opacity: 150 }).opacity).toBe(100)
  })

  it('requestConfirm 期间设置 data-confirming=true 并在关闭后清除', async () => {
    const { elements, manager } = createMountedPanel()

    const promise = manager.requestConfirm({ title: '确认', message: '继续？', danger: true })
    expect(elements.panel.dataset.confirming).toBe('true')

    elements.confirmCancelButton.click()
    await expect(promise).resolves.toBe(false)
    expect(elements.panel.dataset.confirming).toBeUndefined()

    manager.destroy()
  })
})

describe('ui - ButtonAnimator', () => {
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('对 HTMLElement 添加动画类并在 750ms 后移除，快速连点取消旧 timer', async () => {
    vi.useFakeTimers()
    const button = document.createElement('button')
    document.body.appendChild(button)

    const clickEvent = new MouseEvent('click')
    Object.defineProperty(clickEvent, 'currentTarget', { value: button })

    ButtonAnimator.animate(clickEvent)
    expect(button.classList.contains('lt-btn--animate')).toBe(true)

    // 500ms 后再次点击，旧定时器被取消，应重新计时 750ms
    await vi.advanceTimersByTimeAsync(500)
    ButtonAnimator.animate(clickEvent)
    expect(button.classList.contains('lt-btn--animate')).toBe(true)

    // 再过 300ms（距第一次 800ms，距第二次 300ms），动画类仍应保留
    await vi.advanceTimersByTimeAsync(300)
    expect(button.classList.contains('lt-btn--animate')).toBe(true)

    // 再过 450ms（距第二次满 750ms），动画类移除
    await vi.advanceTimersByTimeAsync(450)
    expect(button.classList.contains('lt-btn--animate')).toBe(false)
  })

  it('对非 HTMLElement 安全忽略且不抛出异常', () => {
    vi.useFakeTimers()
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    const event = new MouseEvent('click')
    Object.defineProperty(event, 'currentTarget', { value: svg })

    expect(() => ButtonAnimator.animate(event)).not.toThrow()
    expect(vi.getTimerCount()).toBe(0)
  })
})
