/*
 * @Author: yanghongxuan
 * @Date: 2023-11-01 16:11:59
 * @LastEditors: yanghongxuan
 * @LastEditTime: 2026-12-20 00:00:00
 * @Description: HTTP 请求封装 - 支持超时中止、状态校验、显式响应解析、同源校验与安全重试
 */

import type { QueryParamValue, RequestOptions } from './types'

import { DEFAULTS } from './constants'
import { HttpError, isAbortError, ParseError, TimeoutError } from './errors'

const BODY_PREVIEW_MAX_LENGTH = 200
const ABSOLUTE_SCHEME_RE = /^[a-z][a-z\d+\-.]*:/i
const RETRY_AFTER_SECONDS_RE = /^\d+(?:\.\d+)?$/

function getBaseOrigin(): string {
  const origin = globalThis.location?.origin
  if (origin && origin !== 'null') {
    return origin
  }
  return 'http://localhost'
}

function createAbortError(reason?: unknown): DOMException {
  if (typeof DOMException !== 'undefined' && reason instanceof DOMException && reason.name === 'AbortError') {
    return reason
  }
  const message = reason instanceof Error && reason.message
    ? reason.message
    : typeof reason === 'string' && reason
      ? reason
      : 'The operation was aborted.'
  return new DOMException(message, 'AbortError')
}

/**
 * 构建带查询参数的 URL，保留已有查询串与 #hash，并正确处理参数编码
 */
export function buildURL(
  url: string,
  params?: Record<string, QueryParamValue>,
): string {
  const baseOrigin = getBaseOrigin()
  const isAbsolute = ABSOLUTE_SCHEME_RE.test(url) || url.startsWith('//')
  const parsed = new URL(url, baseOrigin)

  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) {
        parsed.searchParams.append(key, String(value))
      }
    }
  }

  return isAbsolute
    ? parsed.toString()
    : `${parsed.pathname}${parsed.search}${parsed.hash}`
}

/**
 * 校验并规范化为站内同源相对路径，拒绝空串、危险协议、协议相对与跨源 URL
 */
export function assertSameOriginUrl(url: string): string {
  const trimmed = url.trim()
  if (!trimmed) {
    throw new Error('Invalid URL: URL must not be empty')
  }

  if (trimmed.startsWith('//')) {
    throw new Error(`Protocol-relative URL is not allowed: ${trimmed}`)
  }

  if (ABSOLUTE_SCHEME_RE.test(trimmed)) {
    const scheme = trimmed.slice(0, trimmed.indexOf(':') + 1).toLowerCase()
    if (scheme !== 'http:' && scheme !== 'https:') {
      throw new Error(`Disallowed URL protocol: ${trimmed}`)
    }
  }

  const baseOrigin = getBaseOrigin()
  let parsed: URL
  try {
    parsed = new URL(trimmed, baseOrigin)
  }
  catch {
    throw new Error(`Invalid URL: ${trimmed}`)
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Disallowed URL protocol: ${trimmed}`)
  }

  if (parsed.origin !== baseOrigin) {
    throw new Error(`Cross-origin URL is not allowed: ${trimmed}`)
  }

  return `${parsed.pathname}${parsed.search}${parsed.hash}`
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) {
    return null
  }
  const trimmed = headerValue.trim()
  if (!trimmed) {
    return null
  }
  if (RETRY_AFTER_SECONDS_RE.test(trimmed)) {
    const seconds = Number(trimmed)
    return Number.isFinite(seconds)
      ? Math.min(Math.max(0, seconds * 1000), DEFAULTS.MAX_RETRY_DELAY_MS)
      : null
  }
  const timestamp = Date.parse(trimmed)
  if (!Number.isNaN(timestamp)) {
    return Math.min(Math.max(0, timestamp - Date.now()), DEFAULTS.MAX_RETRY_DELAY_MS)
  }
  return null
}

function computeRetryDelayMs(
  attempt: number,
  baseDelayMs: number,
  retryAfterHeader: string | null,
): number {
  const retryAfterMs = parseRetryAfterMs(retryAfterHeader)
  if (retryAfterMs !== null) {
    return retryAfterMs
  }
  const exponential = Math.min(baseDelayMs * (2 ** attempt), DEFAULTS.MAX_RETRY_DELAY_MS)
  const jitter = Math.random() * Math.min(exponential * 0.25, 500)
  return Math.min(exponential + jitter, DEFAULTS.MAX_RETRY_DELAY_MS)
}

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal.reason))
  }
  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const onAbort = () => {
      if (timer !== undefined) {
        clearTimeout(timer)
      }
      reject(createAbortError(signal?.reason))
    }
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function isRetryableError(error: unknown): boolean {
  if (isAbortError(error) || error instanceof ParseError) {
    return false
  }
  if (error instanceof TimeoutError) {
    return true
  }
  if (error instanceof HttpError) {
    return error.status === 429 || error.status >= 500
  }
  return true
}

interface AttemptResult<T> {
  data: T
}

async function executeRequestAttempt<T>(
  requestUrl: string,
  init: RequestInit,
  timeoutMs: number,
  responseType: 'json' | 'text',
  externalSignal: AbortSignal | undefined,
  onRetryAfter: (value: string | null) => void,
): Promise<AttemptResult<T>> {
  if (externalSignal?.aborted) {
    throw createAbortError(externalSignal.reason)
  }

  const controller = new AbortController()
  let timedOut = false

  const onExternalAbort = () => {
    controller.abort(createAbortError(externalSignal?.reason))
  }
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true })

  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(new TimeoutError(requestUrl, timeoutMs))
  }, timeoutMs)

  try {
    const response = await fetch(requestUrl, {
      ...init,
      signal: controller.signal,
    })

    if (!response.ok) {
      const retryAfterHeader = response.headers.get('retry-after')
      onRetryAfter(retryAfterHeader)
      const retryAfterMs = parseRetryAfterMs(retryAfterHeader) ?? undefined
      let bodyPreview: string | undefined
      try {
        const raw = await response.text()
        if (raw) {
          bodyPreview = raw.slice(0, BODY_PREVIEW_MAX_LENGTH)
        }
      }
      catch {
        bodyPreview = undefined
      }
      throw new HttpError(response.status, response.statusText, requestUrl, bodyPreview, retryAfterMs)
    }

    if (responseType === 'text') {
      return { data: await response.text() as T }
    }

    const rawText = await response.text()
    if (!rawText.trim()) {
      throw new ParseError(requestUrl, undefined, `Empty JSON response (${requestUrl})`)
    }

    try {
      return { data: JSON.parse(rawText) as T }
    }
    catch (cause) {
      throw new ParseError(requestUrl, cause, `Invalid JSON response (${requestUrl})`)
    }
  }
  catch (error: unknown) {
    if (timedOut) {
      throw new TimeoutError(requestUrl, timeoutMs)
    }
    if (externalSignal?.aborted || isAbortError(error)) {
      throw createAbortError(externalSignal?.reason ?? error)
    }
    throw error
  }
  finally {
    clearTimeout(timer)
    externalSignal?.removeEventListener('abort', onExternalAbort)
  }
}

/**
 * 发起 HTTP 请求
 * - 始终校验 response.ok，非 2xx 抛出 HttpError
 * - 绝不吞掉错误，始终抛出类型化异常
 * - 使用 AbortController 管理超时与外部中止，无 timer 泄漏
 * - 默认仅对幂等 GET 进行有限次指数退避重试
 */
async function request<T>(
  url: string,
  options: RequestOptions = {},
): Promise<T> {
  const {
    method = 'GET',
    headers = {},
    body,
    params,
    timeout = DEFAULTS.REQUEST_TIMEOUT_MS,
    responseType = 'json',
    signal,
    credentials = 'same-origin',
    retryDelayMs = DEFAULTS.RETRY_BASE_DELAY_MS,
  } = options

  const maxRetries = Math.max(
    0,
    options.retries ?? (method === 'GET' ? DEFAULTS.GET_RETRIES : 0),
  )

  const requestUrl = params ? buildURL(url, params) : url
  const init: RequestInit = {
    method,
    headers,
    body,
    credentials,
  }

  let attempt = 0
  while (true) {
    let retryAfterHeader: string | null = null
    try {
      const result = await executeRequestAttempt<T>(
        requestUrl,
        init,
        timeout,
        responseType,
        signal,
        (headerValue) => {
          retryAfterHeader = headerValue
        },
      )
      return result.data
    }
    catch (error: unknown) {
      if (attempt >= maxRetries || !isRetryableError(error) || signal?.aborted) {
        throw error
      }
      const delay = computeRetryDelayMs(attempt, retryDelayMs, retryAfterHeader)
      attempt++
      await abortableDelay(delay, signal)
    }
  }
}

export default request
