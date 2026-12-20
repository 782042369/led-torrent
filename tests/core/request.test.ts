/*
 * @Description: HTTP 请求层单元测试（buildURL / assertSameOriginUrl / request）
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpError, isAbortError, ParseError, TimeoutError } from '@/core/errors'
import request, { assertSameOriginUrl, buildURL } from '@/core/request'

function createJsonResponse(data: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
}

describe('buildURL', () => {
  it('拼接普通查询参数并正确编码', () => {
    const result = buildURL('/ajax.php', { action: 'addClaim', note: 'a b&c' })
    expect(result).toBe('/ajax.php?action=addClaim&note=a+b%26c')
  })

  it('保留已有查询串与 #hash 片段', () => {
    const result = buildURL('/list.php?type=seeding#top', { page: 2, uid: '42' })
    expect(result).toBe('/list.php?type=seeding&page=2&uid=42#top')
  })

  it('忽略 null 与 undefined 参数，并将布尔/数字转为字符串', () => {
    const result = buildURL('/search.php', {
      a: null,
      b: undefined,
      enabled: true,
      disabled: false,
      page: 0,
    })
    expect(result).toBe('/search.php?enabled=true&disabled=false&page=0')
  })

  it('保持相对路径与绝对 URL 返回格式一致', () => {
    const relative = buildURL('/claim.php?page=1#row', { uid: '9' })
    expect(relative).toBe('/claim.php?page=1&uid=9#row')

    const absolute = buildURL('https://example.com/claim.php?page=1#row', { uid: '9' })
    expect(absolute).toBe('https://example.com/claim.php?page=1&uid=9#row')
  })

  it('无参数时保留原相对路径与绝对 URL 结构', () => {
    expect(buildURL('/getusertorrentlist.php')).toBe('/getusertorrentlist.php')
    expect(buildURL('https://example.com/path?a=1#h')).toBe('https://example.com/path?a=1#h')
  })
})

describe('assertSameOriginUrl', () => {
  it('允许相对路径与同源绝对 URL 并规范化为相对路径', () => {
    const currentOrigin = globalThis.location.origin
    expect(assertSameOriginUrl('/claim.php?action=add&id=1#ok')).toBe('/claim.php?action=add&id=1#ok')
    expect(assertSameOriginUrl('claim.php?id=2')).toBe('/claim.php?id=2')
    expect(assertSameOriginUrl(`${currentOrigin}/ajax.php?page=3`)).toBe('/ajax.php?page=3')
  })

  it.each([
    ['空字符串', ''],
    ['纯空白字符串', '   '],
    ['javascript 伪协议', 'javascript:alert(1)'],
    ['JAVASCRIPT 大写伪协议', 'JAVASCRIPT:void(0)'],
    ['data 协议', 'data:text/html,<script>alert(1)</script>'],
    ['协议相对 URL', '//evil.com/path'],
    ['跨源 HTTPS URL', 'https://evil.com/x'],
    ['跨源 HTTP URL', 'http://evil.com/x'],
  ])('拒绝 %s (%s)', (_label, invalidUrl) => {
    expect(() => assertSameOriginUrl(invalidUrl)).toThrow()
  })
})

describe('request', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof globalThis.fetch>>

  beforeEach(() => {
    fetchMock = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('默认解析 JSON 并附带 credentials: same-origin', async () => {
    fetchMock.mockResolvedValueOnce(createJsonResponse({ ret: 0, msg: 'ok' }))

    const result = await request<{ ret: number, msg: string }>('/ajax.php')
    expect(result).toEqual({ ret: 0, msg: 'ok' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/ajax.php')
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: 'GET',
      credentials: 'same-origin',
    })
  })

  it('显式 responseType: text 时返回原始文本', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>ok</html>', { status: 200 }))

    const html = await request<string>('/list.php', { responseType: 'text' })
    expect(html).toBe('<html>ok</html>')
  })

  it('非 GET 方法也正确拼接 params 查询参数', async () => {
    fetchMock.mockResolvedValueOnce(createJsonResponse({ ok: true }))

    await request('/adopt.php', {
      method: 'POST',
      params: { action: 'add', id: 123 },
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/adopt.php?action=add&id=123')
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('POST')
  })

  it('非 2xx 响应抛出 HttpError（含 status/url/bodyPreview），绝不返回 Error 对象', async () => {
    fetchMock.mockResolvedValueOnce(new Response('forbidden detail', {
      status: 403,
      statusText: 'Forbidden',
    }))

    await expect(request('/secret.php')).rejects.toSatisfy((error: unknown) => {
      return (
        error instanceof HttpError
        && error.status === 403
        && error.statusText === 'Forbidden'
        && error.url === '/secret.php'
        && error.bodyPreview === 'forbidden detail'
      )
    })
  })

  it('空响应体与非法 JSON 抛出 ParseError', async () => {
    fetchMock.mockResolvedValueOnce(new Response('   ', { status: 200 }))
    await expect(request('/empty.php')).rejects.toBeInstanceOf(ParseError)

    fetchMock.mockResolvedValueOnce(new Response('{invalid json', { status: 200 }))
    await expect(request('/bad-json.php')).rejects.toBeInstanceOf(ParseError)
  })

  it('请求超时时触发 AbortController.abort()、抛出 TimeoutError 并清理 timer', async () => {
    vi.useFakeTimers()
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
    let aborted = false

    fetchMock.mockImplementationOnce((_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true
          reject(new DOMException('aborted', 'AbortError'))
        })
      })
    })

    const promise = request('/slow.php', { timeout: 1000, retries: 0 })
    const assertion = expect(promise).rejects.toSatisfy((error: unknown) => {
      return error instanceof TimeoutError && error.url === '/slow.php' && error.timeoutMs === 1000
    })

    await vi.advanceTimersByTimeAsync(1000)
    await assertion

    expect(aborted).toBe(true)
    expect(clearTimeoutSpy).toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('外部 AbortSignal 预取消时立即抛 AbortError 且不发起 fetch', async () => {
    const controller = new AbortController()
    controller.abort('user cancelled')

    await expect(request('/item.php', { signal: controller.signal })).rejects.toSatisfy(isAbortError)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('外部 AbortSignal 中途取消时立即抛 AbortError 且不重试', async () => {
    const controller = new AbortController()

    fetchMock.mockImplementationOnce((_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'))
        })
      })
    })

    const promise = request('/item.php', {
      signal: controller.signal,
      retries: 3,
      retryDelayMs: 10,
    })

    controller.abort()
    await expect(promise).rejects.toSatisfy(isAbortError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('请求 GET 遇 500 与网络异常时按 retries 自动重试并最终成功', async () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0)

    fetchMock
      .mockResolvedValueOnce(new Response('server error', { status: 500 }))
      .mockRejectedValueOnce(new TypeError('network down'))
      .mockResolvedValueOnce(createJsonResponse({ ok: true }))

    const promise = request<{ ok: boolean }>('/retry.php', {
      method: 'GET',
      retries: 2,
      retryDelayMs: 100,
    })

    await vi.advanceTimersByTimeAsync(100)
    await vi.advanceTimersByTimeAsync(200)

    await expect(promise).resolves.toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('请求 GET 遇 429 时遵循 Retry-After 响应头延迟重试并成功', async () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0)

    fetchMock
      .mockResolvedValueOnce(new Response('too many requests', {
        status: 429,
        headers: { 'Retry-After': '2' },
      }))
      .mockResolvedValueOnce(createJsonResponse({ done: true }))

    const promise = request<{ done: boolean }>('/rate-limited.php', {
      method: 'GET',
      retries: 1,
      retryDelayMs: 50,
    })

    // 1999ms 时尚未发起重试
    await vi.advanceTimersByTimeAsync(1999)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // 满 2000ms 后发起第二次请求并成功
    await vi.advanceTimersByTimeAsync(1)
    await expect(promise).resolves.toEqual({ done: true })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('请求 POST 遇 500 或网络异常默认不重试', async () => {
    fetchMock.mockResolvedValueOnce(new Response('boom', { status: 500 }))
    await expect(request('/ajax.php', { method: 'POST' })).rejects.toBeInstanceOf(HttpError)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    fetchMock.mockClear()
    fetchMock.mockRejectedValueOnce(new TypeError('network failed'))
    await expect(request('/ajax.php', { method: 'POST' })).rejects.toBeInstanceOf(TypeError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('403/404 即使 GET 也不重试', async () => {
    fetchMock.mockResolvedValueOnce(new Response('forbidden', { status: 403 }))
    await expect(request('/forbidden.php', { method: 'GET', retries: 3 })).rejects.toBeInstanceOf(HttpError)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    fetchMock.mockClear()
    fetchMock.mockResolvedValueOnce(new Response('not found', { status: 404 }))
    await expect(request('/missing.php', { method: 'GET', retries: 3 })).rejects.toBeInstanceOf(HttpError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
