/*
 * @Description: 核心站点 API 封装单元测试
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  addNPHPClaim,
  claimPterTorrent,
  claimSSDTorrent,
  getNPHPPterUsertorrentlistajax,
  getNPHPUsertorrentHistory,
  getNPHPUsertorrentlistajax,
  removeNPHPClaim,
} from '@/core/api'

function expectFormDataFields(
  body: BodyInit | null | undefined,
  expected: Record<string, string>,
): void {
  expect(body).toBeInstanceOf(FormData)
  const formData = body as FormData
  for (const [key, value] of Object.entries(expected)) {
    expect(formData.get(key)).toBe(value)
  }
}

describe('core api', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof globalThis.fetch>>

  beforeEach(() => {
    fetchMock = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('addNPHPClaim 发送 POST /ajax.php，包含 action=addClaim 与 params[torrent_id]', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ret: 0, msg: 'ok' }), { status: 200 }))

    const res = await addNPHPClaim('12345')
    expect(res).toEqual({ ret: 0, msg: 'ok' })

    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('/ajax.php')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toEqual({ 'X-Requested-With': 'XMLHttpRequest' })
    expectFormDataFields(init?.body, {
      'action': 'addClaim',
      'params[torrent_id]': '12345',
    })
  })

  it('removeNPHPClaim 发送 POST /ajax.php，包含 action=removeClaim 与 params[id]', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ret: 0, msg: 'removed' }), { status: 200 }))

    const res = await removeNPHPClaim('9876')
    expect(res).toEqual({ ret: 0, msg: 'removed' })

    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('/ajax.php')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toEqual({ 'X-Requested-With': 'XMLHttpRequest' })
    expectFormDataFields(init?.body, {
      'action': 'removeClaim',
      'params[id]': '9876',
    })
  })

  it('getNPHPUsertorrentlistajax 使用 GET + text 解析并附带查询参数与 AJAX 头', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<table><tr><td>1</td></tr></table>', { status: 200 }))

    const html = await getNPHPUsertorrentlistajax({ page: 2, userid: '100', type: 'seeding' })
    expect(html).toBe('<table><tr><td>1</td></tr></table>')

    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('/getusertorrentlistajax.php?page=2&userid=100&type=seeding')
    expect(init?.method).toBe('GET')
    expect(init?.headers).toEqual({ 'X-Requested-With': 'XMLHttpRequest' })
  })

  it('getNPHPUsertorrentHistory 使用 GET /claim.php + text 解析', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<div>history</div>', { status: 200 }))

    const html = await getNPHPUsertorrentHistory({ page: 1, uid: '55' })
    expect(html).toBe('<div>history</div>')

    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('/claim.php?page=1&uid=55')
    expect(init?.method).toBe('GET')
  })

  it('getNPHPPterUsertorrentlistajax 首屏省略 page=0 且 do_ajax=1 置前，翻页保留 page', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('<div>pter list p0</div>', { status: 200 }))
      .mockResolvedValueOnce(new Response('<div>pter list default</div>', { status: 200 }))
      .mockResolvedValueOnce(new Response('<div>pter list p1</div>', { status: 200 }))

    const html0 = await getNPHPPterUsertorrentlistajax({ page: 0, userid: '88', type: 'seeding' })
    expect(html0).toBe('<div>pter list p0</div>')
    const [url0, init0] = fetchMock.mock.calls[0]!
    expect(url0).toBe('/getusertorrentlist.php?do_ajax=1&userid=88&type=seeding')
    expect(init0?.method).toBe('GET')
    expect(init0?.headers).toEqual({ 'X-Requested-With': 'XMLHttpRequest' })

    const htmlDefault = await getNPHPPterUsertorrentlistajax({ userid: '88', type: 'seeding' })
    expect(htmlDefault).toBe('<div>pter list default</div>')
    const [urlDefault] = fetchMock.mock.calls[1]!
    expect(urlDefault).toBe('/getusertorrentlist.php?do_ajax=1&userid=88&type=seeding')

    const html1 = await getNPHPPterUsertorrentlistajax({ page: 1, userid: '88', type: 'seeding' })
    expect(html1).toBe('<div>pter list p1</div>')
    const [url1] = fetchMock.mock.calls[2]!
    expect(url1).toBe('/getusertorrentlist.php?do_ajax=1&userid=88&type=seeding&page=1')
  })

  describe('claimPterTorrent', () => {
    it('拒绝跨源与危险协议 URL 且不发起 fetch', async () => {
      await expect(claimPterTorrent('https://evil.com/claim.php?id=1')).rejects.toThrow()
      await expect(claimPterTorrent('//evil.com/claim.php?id=1')).rejects.toThrow()
      await expect(claimPterTorrent('javascript:alert(1)')).rejects.toThrow()
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it.each([
      [
        'JSON true',
        'true',
        { ok: true, message: '领取成功' },
      ],
      [
        'JSON false',
        'false',
        { ok: false, message: '领取失败' },
      ],
      [
        'JSON {ret:0,msg}',
        JSON.stringify({ ret: 0, msg: '已成功认领' }),
        { ok: true, message: '已成功认领' },
      ],
      [
        'JSON {ret:1,msg}',
        JSON.stringify({ ret: 1, msg: '超过上限' }),
        { ok: false, message: '超过上限' },
      ],
      [
        '纯文本成功',
        '领取成功！',
        { ok: true, message: '领取成功！' },
      ],
      [
        '纯文本 0 失败',
        '0',
        { ok: false, message: '领取失败' },
      ],
      [
        '空 200 响应',
        '',
        { ok: true, message: '领取成功' },
      ],
      [
        '空白 200 响应',
        '   ',
        { ok: true, message: '领取成功' },
      ],
    ])('正确解析 %s', async (_label, responseBody, expected) => {
      fetchMock.mockResolvedValueOnce(new Response(responseBody, { status: 200 }))

      const result = await claimPterTorrent('/claim.php?action=add&torrent_id=42')
      expect(result).toEqual(expected)

      const [url, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1]!
      expect(url).toBe('/claim.php?action=add&torrent_id=42')
      expect(init?.method).toBe('POST')
      expect(init?.headers).toEqual({ 'X-Requested-With': 'XMLHttpRequest' })
    })
  })

  it('claimSSDTorrent 发送 POST /adopt.php，包含 action=add 与 id', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ret: 0, msg: 'ok' }), { status: 200 }))

    const res = await claimSSDTorrent('7788')
    expect(res).toEqual({ ret: 0, msg: 'ok' })

    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('/adopt.php')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toEqual({ 'X-Requested-With': 'XMLHttpRequest' })
    expectFormDataFields(init?.body, {
      action: 'add',
      id: '7788',
    })
  })
})
