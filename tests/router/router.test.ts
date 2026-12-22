/*
 * @Description: 路由匹配、用户script @match 一致性与 initApp 端到端集成/防回归测试套件
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { extractUserId, initApp, matchRoute, ROUTES } from '@/router'

import viteConfigRaw from '../../vite.config.ts?raw'

function createHtmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html' },
  })
}

function createJsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve()
  }
}

async function advanceUntil(
  predicate: () => boolean,
  stepMs = 500,
  maxSteps = 40,
): Promise<void> {
  for (let i = 0; i < maxSteps; i++) {
    await flushMicrotasks()
    if (predicate()) {
      return
    }
    await vi.advanceTimersByTimeAsync(stepMs)
  }
  await flushMicrotasks()
}

function readViteMatchPatterns(): string[] {
  const matchBlock = /match:\s*\[([\s\S]*?)\]/.exec(viteConfigRaw)
  if (!matchBlock) {
    throw new Error('Could not locate userscript match array in vite.config.ts')
  }
  const patterns: string[] = []
  const stringRegex = /['"]([^'"]+)['"]/g
  let item = stringRegex.exec(matchBlock[1])
  while (item) {
    patterns.push(item[1])
    item = stringRegex.exec(matchBlock[1])
  }
  return patterns
}

function userscriptMatchToRegExp(pattern: string): RegExp {
  const match = /^(\*|https?):\/\/([^/]+)(\/.*)$/.exec(pattern)
  if (!match) {
    throw new Error(`Unsupported @match pattern: ${pattern}`)
  }
  const [, scheme, host, path] = match
  const escapeRegex = (s: string) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
  const schemeRe = scheme === '*'
    ? 'https?'
    : escapeRegex(scheme)
  const hostRe = host === '*'
    ? '[^/]+'
    : host.startsWith('*.')
      ? `(?:[^/]+\\.)?${escapeRegex(host.slice(2))}`
      : escapeRegex(host)
  const pathRe = path.split('*').map(escapeRegex).join('.*')
  return new RegExp(`^${schemeRe}://${hostRe}${pathRe}$`)
}

function getShadowParts(host: HTMLDivElement) {
  const shadow = host.shadowRoot!
  return {
    shadow,
    panel: shadow.querySelector<HTMLElement>('.lt-panel')!,
    button: shadow.querySelector<HTMLButtonElement>('.lt-actions .lt-btn:not(.lt-btn--cancel)')!,
    cancelButton: shadow.querySelector<HTMLButtonElement>('.lt-btn--cancel')!,
    confirmContainer: shadow.querySelector<HTMLElement>('.lt-confirm')!,
    confirmOkButton: shadow.querySelector<HTMLButtonElement>('.lt-confirm-actions .lt-btn:not(.lt-btn--secondary)')!,
    confirmCancelButton: shadow.querySelector<HTMLButtonElement>('.lt-confirm-actions .lt-btn--secondary')!,
    statsList: shadow.querySelector<HTMLUListElement>('.lt-stats')!,
    messageList: shadow.querySelector<HTMLUListElement>('.lt-log-list')!,
  }
}

describe('router - matchRoute & extractUserId', () => {
  it.each([
    ['https://pterclub.net/userdetails.php?id=100', 'claimPter', '100'],
    ['https://www.pterclub.net/userdetails.php?id=101', 'claimPter', '101'],
    ['https://pterclub.net/getusertorrentlist.php?userid=100', 'claimPter', '100'],
    ['https://pterclub.com/getusertorrentlist.php?userid=100', 'claimPter', '100'],
    ['https://pterclub.com/getusertorrentlist.php?id=102', 'claimPter', '102'],
    ['https://springsunday.net/userdetails.php?id=200', 'claimSpring', '200'],
    ['https://kp.springsunday.net/userdetails.php?id=201', 'claimSpring', '201'],
    ['https://example.pt/userdetails.php?id=300', 'claim', '300'],
    ['https://example.pt/claim.php?uid=300', 'abandon', '300'],
    ['https://example.pt/claim.php?id=301', 'abandon', '301'],
  ])('正确匹配 %s → %s (userId=%s)', (url, expectedAction, expectedUserId) => {
    const route = matchRoute(url)
    expect(route).not.toBeNull()
    expect(route!.action).toBe(expectedAction)
    expect(extractUserId(url, route!)).toBe(expectedUserId)
  })

  it('p1 误匹配防回归：仿冒域名、跨路由查询参数、无关路径与非法 URL', () => {
    const fakeSpring = matchRoute('https://fake-springsunday.net/userdetails.php?id=1')
    expect(fakeSpring?.action).toBe('claim')

    const fakePter = matchRoute('https://fake-pterclub.net/userdetails.php?id=1')
    expect(fakePter?.action).toBe('claim')

    const abandonWithNext = matchRoute('https://example.pt/claim.php?uid=1&next=userdetails.php')
    expect(abandonWithNext?.action).toBe('abandon')

    expect(matchRoute('https://example.pt/index.php?ref=pterclub.net/userdetails.php')).toBeNull()
    expect(matchRoute('https://fake-pterclub.net/getusertorrentlist.php?userid=1')).toBeNull()
    expect(matchRoute('not-a-valid-url')).toBeNull()
    expect(matchRoute('')).toBeNull()
    expect(matchRoute('javascript:alert(1)')).toBeNull()
    expect(matchRoute('ftp://example.pt/userdetails.php?id=1')).toBeNull()
  })

  it('extractUserId 在非法 URL 或缺失参数时返回空字符串', () => {
    const claimRoute = ROUTES.find(r => r.action === 'claim')!
    expect(extractUserId('not-a-url', claimRoute)).toBe('')
    expect(extractUserId('https://example.pt/userdetails.php?foo=bar', claimRoute)).toBe('')
  })

  it('vite.config.ts @match 规则覆盖 ROUTES 全部关键目标 URL', () => {
    const matchPatterns = readViteMatchPatterns()
    expect(matchPatterns.length).toBeGreaterThanOrEqual(4)
    const matchRegexes = matchPatterns.map(userscriptMatchToRegExp)

    const criticalUrls = [
      'https://pterclub.net/userdetails.php?id=100',
      'https://pterclub.net/getusertorrentlist.php?userid=100',
      'https://pterclub.com/getusertorrentlist.php?userid=100',
      'https://springsunday.net/userdetails.php?id=200',
      'https://example.pt/userdetails.php?id=300',
      'https://example.pt/claim.php?uid=300',
    ]

    for (const url of criticalUrls) {
      expect(matchRegexes.some(re => re.test(url))).toBe(true)
      expect(matchRoute(url)).not.toBeNull()
    }
  })
})

describe('router - initApp 端到端集成测试', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof globalThis.fetch>>

  beforeEach(() => {
    document.body.innerHTML = ''
    fetchMock = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('未匹配 URL 返回 null 且不向 document.body 挂载任何 DOM', () => {
    const ui = initApp('https://example.pt/browse.php')
    expect(ui).toBeNull()
    expect(document.body.childElementCount).toBe(0)
  })

  it('重复调用 initApp() 返回 null（防重复挂载）', () => {
    const first = initApp('https://example.pt/userdetails.php?id=300')
    const second = initApp('https://example.pt/userdetails.php?id=300')

    expect(first).not.toBeNull()
    expect(second).toBeNull()
    expect(document.querySelectorAll('[data-led-torrent-root="true"]')).toHaveLength(1)
    first!.destroy()
  })

  it('缺失或非数字 userId 时输出错误日志且发 0 次 fetch', async () => {
    for (const href of [
      'https://example.pt/userdetails.php',
      'https://example.pt/userdetails.php?id=abc123',
    ]) {
      document.body.innerHTML = ''
      const ui = initApp(href)!
      const { panel, button, messageList } = getShadowParts(ui.getHost())

      button.click()
      await flushMicrotasks()

      expect(fetchMock).not.toHaveBeenCalled()
      expect(panel.dataset.status).toBe('error')
      expect(messageList.textContent).toContain('未检测到有效的数字用户 ID')
      ui.destroy()
    }
  })

  it('完整领种端到端流程（通用站）：分页扫描、单次请求、统计渲染且防 XSS', async () => {
    vi.useFakeTimers()
    const xssMsg = '<img src=x onerror=alert(1)>领种成功'

    fetchMock.mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/getusertorrentlistajax.php') && url.includes('page=0')) {
        return createHtmlResponse(`
          <table><tr><td>
            <button data-torrent_id="101">认领</button>
            <button data-torrent_id="101" style="display:none;">放弃</button>
          </td></tr></table>
          <a href="/getusertorrentlistajax.php?userid=300&type=seeding&page=1">下一页</a>
        `)
      }
      if (url.includes('/getusertorrentlistajax.php') && url.includes('page=1')) {
        return createHtmlResponse(`
          <table><tr><td>
            <button data-torrent_id="102">Claim</button>
            <button data-torrent_id="102" style="display:none;">Remove</button>
          </td></tr></table>
        `)
      }
      return createJsonResponse({ ret: 0, msg: xssMsg })
    })

    const ui = initApp('https://example.pt/userdetails.php?id=300')!
    const { shadow, panel, button, statsList, messageList } = getShadowParts(ui.getHost())

    button.click()
    await advanceUntil(() => panel.dataset.status === 'success')

    const claimCalls = fetchMock.mock.calls.filter(([url]) => String(url) === '/ajax.php')
    expect(claimCalls).toHaveLength(2)
    expect(claimCalls.map(([, init]) => (init?.body as FormData).get('params[torrent_id]'))).toEqual(['101', '102'])

    expect(statsList.textContent).toContain(xssMsg)
    expect(statsList.textContent).toContain('2')
    expect(shadow.querySelector('img')).toBeNull()
    expect(messageList.textContent).toContain('一键认领完成（共 2 个）')

    ui.destroy()
  })

  it('完整领种端到端流程（猫站 pterclub.net）：携带 do_ajax=1 且每个种子仅请求 1 次', async () => {
    vi.useFakeTimers()

    fetchMock.mockImplementation(async (input) => {
      const url = String(input)
      if (url.startsWith('/getusertorrentlist.php')) {
        expect(url).toBe('/getusertorrentlist.php?do_ajax=1&userid=100&type=seeding')
        return createHtmlResponse(`
          <a class="claim-confirm" data-url="/claim.php?action=add&id=51">认领51</a>
          <a class="claim-confirm" data-url="/claim.php?action=add&id=52">认领52</a>
        `)
      }
      return createJsonResponse({ ret: 0, msg: '猫站认领成功' })
    })

    const ui = initApp('https://pterclub.net/getusertorrentlist.php?userid=100')!
    const { panel, button, statsList } = getShadowParts(ui.getHost())

    button.click()
    await advanceUntil(() => panel.dataset.status === 'success')

    const claimCalls = fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/claim.php?action=add'))
    expect(claimCalls).toHaveLength(2)
    expect(statsList.textContent).toContain('猫站认领成功:')
    expect(statsList.textContent).toContain('2')

    ui.destroy()
  })

  it('issue #4 回归：在 pterclub.net/userdetails.php 页面请求正确的猫站做种列表地址', async () => {
    vi.useFakeTimers()

    fetchMock.mockImplementation(async (input) => {
      const url = String(input)
      expect(url).not.toContain('getusertorrentlistajax.php')
      if (url === '/getusertorrentlist.php?do_ajax=1&userid=100&type=seeding') {
        return createHtmlResponse(`
          <a class="claim-confirm" data-url="/claim.php?action=add&id=61">认领61</a>
        `)
      }
      return createJsonResponse({ ret: 0, msg: '猫站认领成功' })
    })

    const ui = initApp('https://pterclub.net/userdetails.php?id=100')!
    const { panel, button } = getShadowParts(ui.getHost())

    button.click()
    await advanceUntil(() => panel.dataset.status === 'success')

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/getusertorrentlist.php?do_ajax=1&userid=100&type=seeding')
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('getusertorrentlistajax.php'))).toBe(false)

    ui.destroy()
  })

  it('完整领种端到端流程（春天站 springsunday.net）：POST /adopt.php 且每个种子仅请求 1 次', async () => {
    vi.useFakeTimers()

    fetchMock.mockImplementation(async (input) => {
      const url = String(input)
      if (url.startsWith('/getusertorrentlistajax.php')) {
        return createHtmlResponse(`
          <button class="btn" id="closebtn">关闭</button>
          <button class="btn" id="btn801">认领801</button>
          <button class="btn" id="btn802">认领802</button>
        `)
      }
      return createJsonResponse({ ret: 0, msg: '春天认领成功' })
    })

    const ui = initApp('https://springsunday.net/userdetails.php?id=200')!
    const { panel, button, statsList } = getShadowParts(ui.getHost())

    button.click()
    await advanceUntil(() => panel.dataset.status === 'success')

    const adoptCalls = fetchMock.mock.calls.filter(([url]) => String(url) === '/adopt.php')
    expect(adoptCalls).toHaveLength(2)
    expect(adoptCalls.map(([, init]) => (init?.body as FormData).get('id'))).toEqual(['801', '802'])
    expect(statsList.textContent).toContain('春天认领成功:')
    expect(statsList.textContent).toContain('2')

    ui.destroy()
  })

  it('防连点重入锁：运行中再次点击不触发第二次并发扫描', async () => {
    let resolveList: ((res: Response) => void) | undefined
    fetchMock.mockImplementationOnce(
      () => new Promise<Response>((resolve) => {
        resolveList = resolve
      }),
    )

    const ui = initApp('https://example.pt/userdetails.php?id=300')!
    const { panel, button } = getShadowParts(ui.getHost())

    button.click()
    await flushMicrotasks()
    expect(panel.dataset.status).toBe('loading')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // 即使绕过 disabled 直接派发第二次点击事件，也应被 running 锁拦截
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await flushMicrotasks()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    resolveList!(createHtmlResponse('<table></table>'))
    await flushMicrotasks(12)
    expect(panel.dataset.status).toBe('success')

    ui.destroy()
  })

  it('点击停止按钮触发 AbortController 取消并进入 cancelled 状态', async () => {
    vi.useFakeTimers()

    fetchMock.mockImplementation(async (input) => {
      const url = String(input)
      if (url.startsWith('/getusertorrentlistajax.php')) {
        return createHtmlResponse(`
          <table>
            <tr><td><button data-torrent_id="1">Claim</button><button data-torrent_id="1" style="display:none;">Remove</button></td></tr>
            <tr><td><button data-torrent_id="2">Claim</button><button data-torrent_id="2" style="display:none;">Remove</button></td></tr>
            <tr><td><button data-torrent_id="3">Claim</button><button data-torrent_id="3" style="display:none;">Remove</button></td></tr>
          </table>
        `)
      }
      return createJsonResponse({ ret: 0, msg: '领取成功' })
    })

    const ui = initApp('https://example.pt/userdetails.php?id=300')!
    const { panel, button, cancelButton, messageList } = getShadowParts(ui.getHost())

    button.click()
    await advanceUntil(() => panel.dataset.status === 'running')
    expect(cancelButton.hidden).toBe(false)

    // 第 1 个请求发出后立即点击停止
    cancelButton.click()
    await advanceUntil(() => panel.dataset.status === 'cancelled')

    expect(panel.dataset.status).toBe('cancelled')
    expect(messageList.textContent).toContain('已取消认领')

    const claimCalls = fetchMock.mock.calls.filter(([url]) => String(url) === '/ajax.php')
    expect(claimCalls.length).toBeLessThan(3)

    ui.destroy()
  })

  describe('关键弃种安全端到端测试', () => {
    it('1) 第一次面板内确认点取消：发 0 次请求且状态不显示完成', async () => {
      const ui = initApp('https://example.pt/claim.php?uid=300')!
      const { panel, button, confirmContainer, confirmCancelButton, messageList } = getShadowParts(ui.getHost())

      button.click()
      await flushMicrotasks()
      expect(confirmContainer.hidden).toBe(false)

      confirmCancelButton.click()
      await flushMicrotasks()

      expect(fetchMock).not.toHaveBeenCalled()
      expect(panel.dataset.status).toBe('idle')
      expect(messageList.textContent).not.toContain('一键操作完毕')
      expect(messageList.textContent).not.toContain('操作完成')
      expect(messageList.textContent).toContain('已取消弃种')

      ui.destroy()
    })

    it('2) loadUserTorrents 第 2 页 HTTP 500：强制中止弃种，绝不请求 /claim.php 且 0 次 removeClaim', async () => {
      vi.useFakeTimers()

      fetchMock.mockImplementation(async (input) => {
        const url = String(input)
        if (url.includes('/getusertorrentlistajax.php') && url.includes('page=0')) {
          return createHtmlResponse(`
            <table><tr><td>
              <button data-torrent_id="1001" style="display:none;">Claim</button>
              <button data-torrent_id="1001">Remove</button>
            </td></tr></table>
            <a href="/getusertorrentlistajax.php?userid=300&type=seeding&page=1">下一页</a>
          `)
        }
        if (url.includes('/getusertorrentlistajax.php') && url.includes('page=1')) {
          return createHtmlResponse('Internal Server Error', 500)
        }
        throw new Error(`Unexpected request during aborted abandon: ${url}`)
      })

      const ui = initApp('https://example.pt/claim.php?uid=300')!
      const { panel, button, confirmOkButton, messageList } = getShadowParts(ui.getHost())

      button.click()
      await flushMicrotasks()
      confirmOkButton.click()

      await advanceUntil(() => panel.dataset.status === 'error')

      const calledUrls = fetchMock.mock.calls.map(([url]) => String(url))
      expect(calledUrls.some(u => u.includes('/claim.php'))).toBe(false)
      expect(calledUrls.some(u => u.includes('/ajax.php'))).toBe(false)
      expect(messageList.textContent).toContain('执行失败')

      ui.destroy()
    })

    it('3) 扫描出待弃种子后第二次面板内确认点取消：发 0 次 removeClaim', async () => {
      fetchMock.mockImplementation(async (input) => {
        const url = String(input)
        if (url.includes('/getusertorrentlistajax.php')) {
          return createHtmlResponse(`
            <table><tr><td>
              <button data-torrent_id="1001" style="display:none;">Claim</button>
              <button data-torrent_id="1001">Remove</button>
            </td></tr></table>
          `)
        }
        if (url.includes('/claim.php')) {
          return createHtmlResponse(`
            <table id="claim-table">
              <tr><td>
                <button style="display:none;" data-torrent_id="1002">Claim</button>
                <button data-torrent_id="1002" data-claim_id="7002">放弃</button>
              </td></tr>
            </table>
          `)
        }
        throw new Error(`Unexpected request: ${url}`)
      })

      const ui = initApp('https://example.pt/claim.php?uid=300')!
      const { panel, button, confirmContainer, confirmOkButton, confirmCancelButton, messageList } = getShadowParts(ui.getHost())

      button.click()
      await flushMicrotasks()
      confirmOkButton.click()

      await flushMicrotasks(16)
      expect(confirmContainer.hidden).toBe(false)

      confirmCancelButton.click()
      await flushMicrotasks()

      const ajaxCalls = fetchMock.mock.calls.filter(([url]) => String(url) === '/ajax.php')
      expect(ajaxCalls).toHaveLength(0)
      expect(panel.dataset.status).toBe('idle')
      expect(messageList.textContent).toContain('已取消弃种')

      ui.destroy()
    })

    it('4) 两次确认均通过：仅对未在做种的 claim_id 发送 removeClaim，绝不误弃做种中种子或误传 torrent_id', async () => {
      vi.useFakeTimers()

      fetchMock.mockImplementation(async (input) => {
        const url = String(input)
        if (url.includes('/getusertorrentlistajax.php')) {
          return createHtmlResponse(`
            <table><tr><td>
              <button data-torrent_id="1001" style="display:none;">Claim</button>
              <button data-torrent_id="1001">Remove</button>
            </td></tr></table>
          `)
        }
        if (url.includes('/claim.php')) {
          return createHtmlResponse(`
            <table id="claim-table">
              <tr><td>
                <button style="display:none;" data-torrent_id="1001">Claim</button>
                <button data-torrent_id="1001" data-claim_id="7001">放弃</button>
              </td></tr>
              <tr><td>
                <button style="display:none;" data-torrent_id="1002">Claim</button>
                <button data-torrent_id="1002" data-claim_id="7002">放弃</button>
              </td></tr>
              <tr><td>
                <button style="display:none;" data-torrent_id="1003">Claim</button>
                <button data-torrent_id="1003" data-claim_id="7003">Remove</button>
              </td></tr>
            </table>
          `)
        }
        return createJsonResponse({ ret: 0, msg: '放弃成功' })
      })

      const ui = initApp('https://example.pt/claim.php?uid=300')!
      const { panel, button, confirmContainer, confirmOkButton, statsList, messageList } = getShadowParts(ui.getHost())

      button.click()
      await flushMicrotasks()
      confirmOkButton.click()

      await advanceUntil(() => !confirmContainer.hidden)
      confirmOkButton.click()

      await advanceUntil(() => panel.dataset.status === 'success')

      const ajaxCalls = fetchMock.mock.calls.filter(([url]) => String(url) === '/ajax.php')
      expect(ajaxCalls).toHaveLength(2)

      const sentParams = ajaxCalls.map(([, init]) => {
        const formData = init?.body as FormData
        return {
          action: formData.get('action'),
          id: formData.get('params[id]'),
          torrentId: formData.get('params[torrent_id]'),
        }
      })

      expect(sentParams).toEqual([
        { action: 'removeClaim', id: '7002', torrentId: null },
        { action: 'removeClaim', id: '7003', torrentId: null },
      ])
      expect(statsList.textContent).toContain('放弃成功:')
      expect(statsList.textContent).toContain('2')
      expect(messageList.textContent).toContain('一键弃种完成（共 2 个）')

      ui.destroy()
    })
  })

  describe('速度档位默认与持久化', () => {
    beforeEach(() => {
      globalThis.localStorage.clear()
    })

    it('领种默认 balanced，弃种默认 safe，切换后持久化并在下次初始化恢复', () => {
      const claimUi = initApp('https://example.pt/userdetails.php?id=300')!
      expect(claimUi.getSpeedMode()).toBe('balanced')

      const claimFastBtn = claimUi.getHost().shadowRoot!.querySelector<HTMLButtonElement>('[data-speed="fast"]')!
      claimFastBtn.click()
      const saved = JSON.parse(globalThis.localStorage.getItem('led-torrent:settings:v1') ?? '{}') as Record<string, unknown>
      expect(saved.claimSpeedMode).toBe('fast')
      claimUi.destroy()

      const claimUiReloaded = initApp('https://example.pt/userdetails.php?id=300')!
      expect(claimUiReloaded.getSpeedMode()).toBe('fast')
      claimUiReloaded.destroy()

      const abandonUi = initApp('https://example.pt/claim.php?uid=300')!
      expect(abandonUi.getSpeedMode()).toBe('safe')
      abandonUi.destroy()
    })

    it('issue #5 回归：统一设置通过 GM 存储跨站点、刷新及多标签页实时同步', () => {
      const gmStore = new Map<string, unknown>()
      const listeners = new Map<string, (name: string, oldValue: unknown, newValue: unknown, remote: boolean) => void>()
      const g = globalThis as unknown as {
        GM_getValue?: <T>(key: string, fallback?: T) => T
        GM_setValue?: (key: string, value: unknown) => void
        GM_addValueChangeListener?: (
          key: string,
          cb: (name: string, oldValue: unknown, newValue: unknown, remote: boolean) => void,
        ) => string
        GM_removeValueChangeListener?: (id: string) => void
        GM_registerMenuCommand?: (caption: string, onClick: () => void) => void
      }
      g.GM_getValue = <T>(key: string, fallback?: T): T => (
        gmStore.has(key)
          ? gmStore.get(key) as T
          : fallback as T
      )
      g.GM_setValue = (key: string, value: unknown) => {
        const oldVal = gmStore.get(key)
        gmStore.set(key, value)
        listeners.get(key)?.(key, oldVal, value, true)
      }
      g.GM_addValueChangeListener = (key, cb) => {
        listeners.set(key, cb)
        return key
      }
      g.GM_removeValueChangeListener = (id) => {
        listeners.delete(id)
      }

      let menuHandler: (() => void) | undefined
      g.GM_registerMenuCommand = (_caption, onClick) => {
        menuHandler = onClick
      }

      try {
        // 在 A 站打开统一设置：调整透明度 30%、迷你尺寸、领种极速，并折叠面板
        const siteAUi = initApp('https://site-a.pt/userdetails.php?id=100')!
        const siteAShadow = siteAUi.getHost().shadowRoot!
        siteAShadow.querySelector<HTMLButtonElement>('[data-action="settings"]')!.click()
        siteAShadow.querySelector<HTMLButtonElement>('[data-opacity-preset="30"]')!.click()
        siteAShadow.querySelector<HTMLButtonElement>('[data-panel-size="mini"]')!.click()
        siteAShadow.querySelector<HTMLButtonElement>('[data-claim-speed="fast"]')!.click()
        siteAShadow.querySelector<HTMLButtonElement>('[data-action="collapse"]')!.click()

        expect(siteAUi.isCollapsed()).toBe(true)
        expect(siteAUi.getSettings()).toMatchObject({
          collapsed: true,
          opacity: 30,
          panelSize: 'mini',
          claimSpeedMode: 'fast',
        })
        siteAUi.destroy()

        // 模拟刷新 A 站
        const siteAReloaded = initApp('https://site-a.pt/userdetails.php?id=100')!
        expect(siteAReloaded.isCollapsed()).toBe(true)
        expect(siteAReloaded.getSettings().opacity).toBe(30)
        expect(siteAReloaded.getSettings().panelSize).toBe('mini')
        expect(siteAReloaded.getSpeedMode()).toBe('fast')
        siteAReloaded.destroy()

        // 模拟切换到 B 站（pterclub.net）
        const siteBUi = initApp('https://pterclub.net/userdetails.php?id=200')!
        expect(siteBUi.isCollapsed()).toBe(true)
        expect(siteBUi.getSettings().opacity).toBe(30)
        expect(siteBUi.getSettings().panelSize).toBe('mini')
        expect(siteBUi.getSpeedMode()).toBe('fast')

        // 模拟其他标签页修改统一设置，当前标签页应实时同步
        g.GM_setValue('led-torrent:settings:v1', {
          collapsed: false,
          opacity: 60,
          hoverRestoreOpacity: true,
          panelSize: 'normal',
          claimSpeedMode: 'safe',
          abandonSpeedMode: 'safe',
        })
        expect(siteBUi.isCollapsed()).toBe(false)
        expect(siteBUi.getSettings().opacity).toBe(60)
        expect(siteBUi.getSettings().panelSize).toBe('normal')
        expect(siteBUi.getSpeedMode()).toBe('safe')

        // 验证油猴菜单回调可打开统一设置
        if (menuHandler) {
          menuHandler()
          expect(siteBUi.getHost().shadowRoot!.querySelector<HTMLElement>('.lt-settings')!.hidden).toBe(false)
        }

        siteBUi.destroy()
      }
      finally {
        delete g.GM_getValue
        delete g.GM_setValue
        delete g.GM_addValueChangeListener
        delete g.GM_removeValueChangeListener
        delete g.GM_registerMenuCommand
      }
    })

    it('从旧版独立配置键平滑迁移到统一设置', () => {
      globalThis.localStorage.setItem('led-torrent:panel-collapsed', 'true')
      globalThis.localStorage.setItem('led-torrent:panel-opacity', 'low')
      globalThis.localStorage.setItem('led-torrent:speed-mode:claim', 'fast')
      globalThis.localStorage.setItem('led-torrent:speed-mode:abandon', 'balanced')

      const ui = initApp('https://example.pt/userdetails.php?id=300')!
      expect(ui.getSettings()).toEqual({
        collapsed: true,
        opacity: 35,
        hoverRestoreOpacity: true,
        panelSize: 'compact',
        claimSpeedMode: 'fast',
        abandonSpeedMode: 'balanced',
      })
      expect(ui.isCollapsed()).toBe(true)
      expect(ui.getSpeedMode()).toBe('fast')
      ui.destroy()
    })
  })
})
