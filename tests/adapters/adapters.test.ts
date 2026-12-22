/*
 * @Description: 站点适配器集成与防回归测试套件
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LoadOptions } from '@/adapters'
import type { IUIManager } from '@/ui'

import {
  BaseSiteAdapter,
  CommonSiteAdapter,
  DOMHelper,
  PterSiteAdapter,
  SpringSiteAdapter,
} from '@/adapters'
import { HttpError } from '@/core'
import { DEFAULT_USER_SETTINGS } from '@/ui'

function createMockUI() {
  const messages: Array<{ message: string, level: string }> = []
  const progressCalls: Array<[number, number]> = []
  let lastStats: Record<string, number> | null = null
  let flushCount = 0

  const ui: IUIManager = {
    setTitle: vi.fn(),
    setStatus: vi.fn(),
    updateButton: vi.fn(),
    updateProgress: vi.fn((current: number, total: number) => {
      progressCalls.push([current, total])
    }),
    addMessage: vi.fn((message: string, level = 'info') => {
      messages.push({ message, level })
    }),
    flush: vi.fn(() => {
      flushCount++
    }),
    clearMessages: vi.fn(),
    showStats: vi.fn((stats: Record<string, number>) => {
      lastStats = { ...stats }
    }),
    setDisabled: vi.fn(),
    setOnCancel: vi.fn(),
    getSpeedMode: vi.fn(() => 'balanced' as const),
    setSpeedMode: vi.fn(),
    onSpeedModeChange: vi.fn(),
    isCollapsed: vi.fn(() => false),
    setCollapsed: vi.fn(),
    onCollapsedChange: vi.fn(),
    getSettings: vi.fn(() => ({ ...DEFAULT_USER_SETTINGS })),
    applySettings: vi.fn(),
    onSettingsChange: vi.fn(),
    openSettings: vi.fn(),
    closeSettings: vi.fn(),
    onDestroy: vi.fn(),
    requestConfirm: vi.fn(async () => true),
    getButton: vi.fn(() => document.createElement('button')),
    getHost: vi.fn(() => document.createElement('div')),
    destroy: vi.fn(),
  }

  return {
    ui,
    messages,
    progressCalls,
    getLastStats: () => lastStats,
    getFlushCount: () => flushCount,
  }
}

function createJsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function createHtmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html' },
  })
}

class TestSiteAdapter extends BaseSiteAdapter {
  readonly siteName = '测试站点'
  readonly fetchPageSpy = vi.fn<(page: number, userid: string, signal?: AbortSignal) => Promise<string>>()
  readonly parsePageSpy = vi.fn<(doc: Document, claimableSet: Set<string>, claimedSet: Set<string>) => void>()
  readonly hasNextPageSpy = vi.fn<(doc: Document, nextPage: number, userid: string) => boolean>()
  readonly claimOneSpy = vi.fn<(id: string, signal?: AbortSignal) => Promise<string>>()

  protected fetchPageData(page: number, userid: string, signal?: AbortSignal): Promise<string> {
    return this.fetchPageSpy(page, userid, signal)
  }

  protected parsePageData(doc: Document, claimableSet: Set<string>, claimedSet: Set<string>): void {
    this.parsePageSpy(doc, claimableSet, claimedSet)
  }

  protected hasNextPage(doc: Document, nextPage: number, userid: string): boolean {
    return this.hasNextPageSpy(doc, nextPage, userid)
  }

  protected claimOneTorrent(id: string, signal?: AbortSignal): Promise<string> {
    return this.claimOneSpy(id, signal)
  }
}

describe('adapters - BaseSiteAdapter & DOMHelper', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('p0 双重执行防回归：5 个待认领种子仅各触发 1 次 claimOneTorrent（总计 5 次）', async () => {
    const adapter = new TestSiteAdapter()
    const { ui, getLastStats, getFlushCount, progressCalls } = createMockUI()
    const ids = ['101', '102', '103', '104', '105']

    adapter.claimOneSpy.mockResolvedValue('领取成功')

    const summary = await adapter.handleLedTorrent(ids, ui, {
      maxConcurrency: 3,
      requestsPerMinute: 60_000,
    })

    expect(adapter.claimOneSpy).toHaveBeenCalledTimes(5)
    for (const id of ids) {
      const matchingCalls = adapter.claimOneSpy.mock.calls.filter(([calledId]) => calledId === id)
      expect(matchingCalls).toHaveLength(1)
    }

    expect(summary).toEqual({
      stats: { 领取成功: 5 },
      total: 5,
      completed: 5,
      aborted: false,
    })
    expect(getLastStats()).toEqual({ 领取成功: 5 })
    expect(progressCalls).toHaveLength(5)
    expect(progressCalls[progressCalls.length - 1]).toEqual([5, 5])
    expect(getFlushCount()).toBeGreaterThanOrEqual(1)
  })

  it('部分失败时其余种子继续执行，正确统计 stats[操作失败] 与告警日志', async () => {
    const adapter = new TestSiteAdapter()
    const { ui, messages, getLastStats } = createMockUI()
    const ids = ['1', '2', '3', '4', '5']

    adapter.claimOneSpy.mockImplementation(async (id) => {
      if (id === '2') {
        throw new HttpError(500, 'Internal Server Error', '/ajax.php')
      }
      if (id === '4') {
        throw new Error('network boom')
      }
      return id === '3'
        ? '已认领'
        : '领取成功'
    })

    const summary = await adapter.handleLedTorrent(ids, ui, {
      maxConcurrency: 5,
      requestsPerMinute: 60_000,
    })

    expect(adapter.claimOneSpy).toHaveBeenCalledTimes(5)
    expect(summary.total).toBe(5)
    expect(summary.completed).toBe(5)
    expect(summary.aborted).toBe(false)
    expect(summary.stats).toEqual({
      领取成功: 2,
      已认领: 1,
      操作失败: 2,
    })
    expect(getLastStats()).toEqual(summary.stats)

    const warnings = messages.filter(m => m.level === 'warning')
    expect(warnings).toHaveLength(2)
    expect(warnings.some(w => w.message.includes('network boom'))).toBe(true)
    expect(warnings.some(w => w.message.includes('500'))).toBe(true)
  })

  it('abortSignal 中止后跳过未启动任务且 aborted === true', async () => {
    vi.useFakeTimers()
    const adapter = new TestSiteAdapter()
    const { ui, getLastStats } = createMockUI()
    const controller = new AbortController()
    const ids = ['10', '20', '30', '40', '50']

    adapter.claimOneSpy.mockImplementation(async (id) => {
      if (id === '10') {
        controller.abort(new DOMException('用户取消', 'AbortError'))
      }
      return '领取成功'
    })

    const promise = adapter.handleLedTorrent(ids, ui, {
      signal: controller.signal,
      maxConcurrency: 1,
      requestsPerMinute: 60,
    })

    await vi.runAllTimersAsync()
    const summary = await promise

    expect(adapter.claimOneSpy).toHaveBeenCalledTimes(1)
    expect(adapter.claimOneSpy).toHaveBeenCalledWith('10', controller.signal)
    expect(summary.aborted).toBe(true)
    expect(summary.total).toBe(5)
    expect(summary.stats).toEqual({ 领取成功: 1 })
    expect(getLastStats()).toEqual({ 领取成功: 1 })
  })

  it('空待操作列表直接提示信息并返回零统计，不触发任何请求', async () => {
    const adapter = new TestSiteAdapter()
    const { ui, messages } = createMockUI()

    const summary = await adapter.handleLedTorrent([], ui)

    expect(adapter.claimOneSpy).not.toHaveBeenCalled()
    expect(summary).toEqual({
      stats: {},
      total: 0,
      completed: 0,
      aborted: false,
    })
    expect(messages).toContainEqual({
      message: '没有需要操作的种子',
      level: 'info',
    })
  })

  it('maxPages 限制有效阻断死循环分页并回调页码进度', async () => {
    const adapter = new TestSiteAdapter()
    const progress: number[] = []
    const options: LoadOptions = {
      maxPages: 3,
      onPageProgress: page => progress.push(page),
    }

    adapter.fetchPageSpy.mockImplementation(async page => `<div data-page="${page}"></div>`)
    adapter.parsePageSpy.mockImplementation((doc, claimableSet, claimedSet) => {
      const page = doc.querySelector('div')?.getAttribute('data-page')
      if (page) {
        claimableSet.add(`c-${page}`)
        claimedSet.add(`d-${page}`)
      }
    })
    adapter.hasNextPageSpy.mockReturnValue(true)

    const result = await adapter.loadUserTorrents('42', options)

    expect(adapter.fetchPageSpy).toHaveBeenCalledTimes(3)
    expect(progress).toEqual([1, 2, 3])
    expect(result).toEqual({
      claimableIds: ['c-0', 'c-1', 'c-2'],
      claimedIds: ['d-0', 'd-1', 'd-2'],
      pagesLoaded: 3,
    })
  })

  it('loadUserTorrents 在 signal 已中止时立即抛出 AbortError 且不请求页面', async () => {
    const adapter = new TestSiteAdapter()
    const controller = new AbortController()
    controller.abort()

    await expect(
      adapter.loadUserTorrents('42', { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(adapter.fetchPageSpy).not.toHaveBeenCalled()
  })

  it('domHelper 正确读取属性、文本包含与多种隐藏态判断', () => {
    const doc = new DOMParser().parseFromString(`
      <div id="visible" data-x="1">hello world</div>
      <div id="display-none" style="display: none;"></div>
      <div id="hidden-attr" hidden></div>
      <div id="hidden-class" class="hidden"></div>
    `, 'text/html')

    const visible = doc.querySelector('#visible')!
    expect(DOMHelper.getAttr(visible, 'data-x')).toBe('1')
    expect(DOMHelper.getAttr(visible, 'data-missing', 'fallback')).toBe('fallback')
    expect(DOMHelper.textContains(visible, 'world')).toBe(true)
    expect(DOMHelper.textContains(visible, 'absent')).toBe(false)
    expect(DOMHelper.isVisible(visible)).toBe(true)
    expect(DOMHelper.isVisible(doc.querySelector('#display-none')!)).toBe(false)
    expect(DOMHelper.isVisible(doc.querySelector('#hidden-attr')!)).toBe(false)
    expect(DOMHelper.isVisible(doc.querySelector('#hidden-class')!)).toBe(false)
  })
})

describe('adapters - CommonSiteAdapter', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof globalThis.fetch>>

  beforeEach(() => {
    fetchMock = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('多页做种列表分页解析（简/繁/英按钮文案）与 Set 去重', async () => {
    const adapter = new CommonSiteAdapter()

    const page0 = `
      <table>
        <tr>
          <td>
            <button data-torrent_id="101">认领</button>
            <button data-torrent_id="101" style="display: none;">放弃</button>
          </td>
        </tr>
        <tr>
          <td>
            <button data-torrent_id="102">領取</button>
            <button data-torrent_id="102" class="hidden">放棄</button>
          </td>
        </tr>
        <tr>
          <td>
            <button data-torrent_id="201" hidden>Claim</button>
            <button data-torrent_id="201">Remove</button>
          </td>
        </tr>
        <tr>
          <td>
            <button data-torrent_id="101">Claim</button>
            <button data-torrent_id="101" style="display: none;">Remove</button>
          </td>
        </tr>
      </table>
      <a href="/getusertorrentlistajax.php?userid=88&type=seeding&page=1">下一页</a>
    `
    const page1 = `
      <table>
        <tr>
          <td>
            <button data-torrent_id="103">Claim</button>
            <button data-torrent_id="103" style="display: none;">Abandon</button>
          </td>
        </tr>
        <tr>
          <td>
            <button data-torrent_id="202" style="display: none;">领取</button>
            <button data-torrent_id="202">弃种</button>
          </td>
        </tr>
        <tr>
          <td>
            <button data-torrent_id="203" style="display: none;">領取</button>
            <button data-torrent_id="203">棄種</button>
          </td>
        </tr>
        <tr>
          <td>
            <button data-torrent_id="201" style="display: none;">Claim</button>
            <button data-torrent_id="201">Remove</button>
          </td>
        </tr>
      </table>
      <a href="/getusertorrentlistajax.php?userid=88&type=seeding&page=20">干扰链接 page=20</a>
    `

    fetchMock
      .mockResolvedValueOnce(createHtmlResponse(page0))
      .mockResolvedValueOnce(createHtmlResponse(page1))

    const result = await adapter.loadUserTorrents('88')

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/getusertorrentlistajax.php?page=0&userid=88&type=seeding')
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/getusertorrentlistajax.php?page=1&userid=88&type=seeding')
    expect(result).toEqual({
      claimableIds: ['101', '102', '103'],
      claimedIds: ['201', '202', '203'],
      pagesLoaded: 2,
    })
  })

  it('p0 buttons[1] 越界防回归：仅含 1 个 button 或缺 data-torrent_id 的 td 安全跳过不崩溃', async () => {
    const adapter = new CommonSiteAdapter()

    const html = `
      <table>
        <tr><td><button data-torrent_id="900">认领</button></td></tr>
        <tr><td><button>领</button><button style="display:none;">弃</button></td></tr>
        <tr><td><span>普通文本单元格</span></td></tr>
        <tr>
          <td>
            <button data-torrent_id="901">认领</button>
            <button data-torrent_id="901" style="display:none;">放弃</button>
          </td>
        </tr>
      </table>
    `
    fetchMock.mockResolvedValueOnce(createHtmlResponse(html))

    const result = await adapter.loadUserTorrents('88')

    expect(result).toEqual({
      claimableIds: ['901'],
      claimedIds: [],
      pagesLoaded: 1,
    })
  })

  it('p0 82283f4 防回归：loadAbandonCandidates 严格排除做种中 torrent_id 且只返回 data-claim_id', async () => {
    const adapter = new CommonSiteAdapter()

    const historyPage0 = `
      <table id="outside-table">
        <tr>
          <td>
            <button style="display:none;" data-torrent_id="5001">认领</button>
            <button data-torrent_id="5001" data-claim_id="99999">放弃</button>
          </td>
        </tr>
      </table>
      <table id="claim-table">
        <tr>
          <td>
            <button style="display:none;" data-torrent_id="1001">Claim</button>
            <button data-torrent_id="1001" data-claim_id="7001">放弃</button>
          </td>
        </tr>
        <tr>
          <td>
            <button style="display:none;" data-torrent_id="1002">Claim</button>
            <button data-torrent_id="1002" data-claim_id="7002">棄種</button>
          </td>
        </tr>
        <tr>
          <td>
            <button data-torrent_id="1003" data-claim_id="7003">放弃</button>
          </td>
        </tr>
        <tr>
          <td>
            <button style="display:none;" data-torrent_id="1004">Claim</button>
            <button data-torrent_id="1004">放弃</button>
          </td>
        </tr>
        <tr>
          <td>
            <button style="display:none;">Claim</button>
            <button data-claim_id="7005">放弃</button>
          </td>
        </tr>
      </table>
      <a href="/claim.php?uid=66&page=1">下一页</a>
    `
    const historyPage1 = `
      <table id="claim-table">
        <tr>
          <td>
            <button style="display:none;" data-torrent_id="1006">Claim</button>
            <button data-torrent_id="1006" data-claim_id="7006">Remove</button>
          </td>
        </tr>
        <tr>
          <td>
            <button style="display:none;" data-torrent_id="1007">Claim</button>
            <button data-torrent_id="1007" data-claim_id="7002">Remove</button>
          </td>
        </tr>
        <tr>
          <td>
            <button data-torrent_id="1008">Claim</button>
            <button data-torrent_id="1008" data-claim_id="7008">放弃</button>
          </td>
        </tr>
      </table>
      <a href="/claim.php?uid=66&page=20">干扰 page=20</a>
    `

    fetchMock
      .mockResolvedValueOnce(createHtmlResponse(historyPage0))
      .mockResolvedValueOnce(createHtmlResponse(historyPage1))

    const seedingClaimedIds = new Set(['1001'])
    const candidates = await adapter.loadAbandonCandidates('66', seedingClaimedIds)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/claim.php?page=0&uid=66')
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/claim.php?page=1&uid=66')
    expect(candidates).toEqual(['7002', '7006'])
    expect(candidates).not.toContain('7001')
    expect(candidates).not.toContain('1002')
    expect(candidates).not.toContain('1006')
    expect(candidates).not.toContain('99999')
  })

  it('abandonTorrents 向 /ajax.php 发送 action=removeClaim 与 params[id]=<claim_id>', async () => {
    const adapter = new CommonSiteAdapter()
    const { ui, getLastStats } = createMockUI()

    fetchMock
      .mockResolvedValueOnce(createJsonResponse({ ret: 0, msg: '放弃成功' }))
      .mockResolvedValueOnce(createJsonResponse({ ret: 0, msg: '' }))

    const summary = await adapter.abandonTorrents(['7002', '7006'], ui, {
      maxConcurrency: 1,
      requestsPerMinute: 60_000,
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [url0, init0] = fetchMock.mock.calls[0]!
    expect(url0).toBe('/ajax.php')
    expect(init0?.method).toBe('POST')
    expect(init0?.body).toBeInstanceOf(FormData)
    expect((init0?.body as FormData).get('action')).toBe('removeClaim')
    expect((init0?.body as FormData).get('params[id]')).toBe('7002')

    const [, init1] = fetchMock.mock.calls[1]!
    expect((init1?.body as FormData).get('action')).toBe('removeClaim')
    expect((init1?.body as FormData).get('params[id]')).toBe('7006')

    expect(summary.stats).toEqual({ 放弃成功: 2 })
    expect(getLastStats()).toEqual({ 放弃成功: 2 })
  })

  it('loadUserTorrents 在任一页 HTTP 500 或网络异常时直接 reject 抛错（绝不静默返回空结果）', async () => {
    vi.useFakeTimers()
    const adapter = new CommonSiteAdapter()

    const page0 = `
      <table><tr><td>
        <button data-torrent_id="1" style="display:none;">Claim</button>
        <button data-torrent_id="1">Remove</button>
      </td></tr></table>
      <a href="/getusertorrentlistajax.php?userid=88&type=seeding&page=1">下一页</a>
    `

    fetchMock.mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('page=0')) {
        return createHtmlResponse(page0)
      }
      return createHtmlResponse('server error', 500)
    })

    const loadPromise = adapter.loadUserTorrents('88')
    const expectation = expect(loadPromise).rejects.toThrow(HttpError)
    await vi.runAllTimersAsync()
    await expectation

    // 验证网络异常同样 reject
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    const networkPromise = adapter.loadUserTorrents('88')
    const networkExpectation = expect(networkPromise).rejects.toThrow('Failed to fetch')
    await vi.runAllTimersAsync()
    await networkExpectation
  })
})

describe('adapters - PterSiteAdapter (8e10736 防回归)', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof globalThis.fetch>>

  beforeEach(() => {
    fetchMock = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('fetchPageData 携带 do_ajax=1 与 X-Requested-With 头，解析并去重 .claim-confirm/.remove-confirm，精确分页', async () => {
    const adapter = new PterSiteAdapter()

    const page0 = `
      <a class="claim-confirm" data-url="/claim.php?action=add&id=11">认领11</a>
      <a class="claim-confirm" data-url="/claim.php?action=add&id=11">重复11</a>
      <a class="claim-confirm" data-url="   ">空URL</a>
      <a class="remove-confirm" data-url="/claim.php?action=remove&id=21">已认领21</a>
      <a href="/getusertorrentlist.php?userid=55&type=seeding&page=1">下一页</a>
    `
    const page1 = `
      <a class="claim-confirm" data-url="/claim.php?action=add&id=12">认领12</a>
      <a class="remove-confirm" data-url="/claim.php?action=remove&id=21">重复21</a>
      <a class="remove-confirm" data-url="/claim.php?action=remove&id=22">已认领22</a>
      <a href="/getusertorrentlist.php?userid=55&type=seeding&page=20">干扰 page=20</a>
      <a href="/getusertorrentlist.php?userid=55&type=seeding&page=10">干扰 page=10</a>
    `

    fetchMock
      .mockResolvedValueOnce(createHtmlResponse(page0))
      .mockResolvedValueOnce(createHtmlResponse(page1))

    const result = await adapter.loadUserTorrents('55')

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/getusertorrentlist.php?do_ajax=1&userid=55&type=seeding')
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({ 'X-Requested-With': 'XMLHttpRequest' })
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/getusertorrentlist.php?do_ajax=1&userid=55&type=seeding&page=1')
    expect(fetchMock.mock.calls[1]?.[1]?.headers).toEqual({ 'X-Requested-With': 'XMLHttpRequest' })

    expect(result).toEqual({
      claimableIds: [
        '/claim.php?action=add&id=11',
        '/claim.php?action=add&id=12',
      ],
      claimedIds: [
        '/claim.php?action=remove&id=21',
        '/claim.php?action=remove&id=22',
      ],
      pagesLoaded: 2,
    })
  })

  it('claimOneTorrent 遇 HTTP 403/500 抛错并被批量执行器统计为失败，绝不误报领取成功', async () => {
    const adapter = new PterSiteAdapter()
    const { ui, messages, getLastStats } = createMockUI()

    fetchMock
      .mockResolvedValueOnce(createHtmlResponse('Forbidden', 403))
      .mockResolvedValueOnce(createHtmlResponse('Server Error', 500))
      .mockResolvedValueOnce(createJsonResponse({ ret: 0, msg: '认领成功' }))

    const summary = await adapter.handleLedTorrent(
      [
        '/claim.php?action=add&id=1',
        '/claim.php?action=add&id=2',
        '/claim.php?action=add&id=3',
      ],
      ui,
      {
        maxConcurrency: 1,
        requestsPerMinute: 60_000,
      },
    )

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(summary.stats).toEqual({
      操作失败: 2,
      认领成功: 1,
    })
    expect(summary.stats['领取成功']).toBeUndefined()
    expect(getLastStats()).toEqual(summary.stats)

    const warningMessages = messages.filter(m => m.level === 'warning')
    expect(warningMessages).toHaveLength(2)
    expect(warningMessages[0]?.message).toContain('403')
    expect(warningMessages[1]?.message).toContain('500')
  })
})

describe('adapters - SpringSiteAdapter', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof globalThis.fetch>>

  beforeEach(() => {
    fetchMock = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('p0 选择器过宽防回归：忽略非数字/无关 .btn，精确提取 .btn[id^="btn"] 与带空白 .nowrap 已认领 ID', async () => {
    const adapter = new SpringSiteAdapter()

    const page0 = `
      <button class="btn" id="closebtn">关闭</button>
      <button class="btn">无ID按钮</button>
      <button class="btn" id="btnabc">非数字</button>
      <button class="btn" id="btn123extra">混合后缀</button>
      <button class="btn" id="btn123">认领123</button>
      <button class="btn" id="btn123">重复123</button>
      <table>
        <tr><td><span class="nowrap" id="btn456">  已认领  </span></td></tr>
        <tr><td><span class="nowrap" data-id="789">  已认领\n</span></td></tr>
        <tr>
          <td><a href="/details.php?id=999&hit=1">种子标题</a></td>
          <td><span class="nowrap">  已认领  </span></td>
        </tr>
        <tr>
          <td><a href="/details.php?id=888">未认领种子</a></td>
          <td><span class="nowrap">  未认领  </span></td>
        </tr>
        <tr>
          <td><a href="/details.php?id=notnum">非法详情链接</a></td>
          <td><span class="nowrap">已认领</span></td>
        </tr>
      </table>
      <a href="/getusertorrentlistajax.php?userid=77&type=seeding&page=1">下一页</a>
    `
    const page1 = `
      <button class="btn" id="btn124">认领124</button>
      <a href="/getusertorrentlistajax.php?userid=77&type=seeding&page=20">干扰 page=20</a>
    `

    fetchMock
      .mockResolvedValueOnce(createHtmlResponse(page0))
      .mockResolvedValueOnce(createHtmlResponse(page1))

    const result = await adapter.loadUserTorrents('77')

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result).toEqual({
      claimableIds: ['123', '124'],
      claimedIds: ['456', '789', '999'],
      pagesLoaded: 2,
    })
  })

  it('claimOneTorrent 保留服务端 data.msg（含失败原因），空 msg 时按 ret 回退', async () => {
    const adapter = new SpringSiteAdapter()
    const { ui } = createMockUI()

    fetchMock
      .mockResolvedValueOnce(createJsonResponse({ ret: 1, msg: '认领数量已达上限' }))
      .mockResolvedValueOnce(createJsonResponse({ ret: 0, msg: '  成功认领该种子  ' }))
      .mockResolvedValueOnce(createJsonResponse({ ret: 0, msg: '' }))
      .mockResolvedValueOnce(createJsonResponse({ ret: 1, msg: '   ' }))

    const summary = await adapter.handleLedTorrent(['1', '2', '3', '4'], ui, {
      maxConcurrency: 1,
      requestsPerMinute: 60_000,
    })

    expect(summary.stats).toEqual({
      认领数量已达上限: 1,
      成功认领该种子: 1,
      领取成功: 1,
      领取失败: 1,
    })
  })
})
