/**
 * 核心错误类型与错误处理工具
 */

/**
 * HTTP 非 2xx 状态错误
 */
export class HttpError extends Error {
  readonly status: number
  readonly statusText: string
  readonly url: string
  readonly bodyPreview?: string
  readonly retryAfterMs?: number

  constructor(
    status: number,
    statusText: string,
    url: string,
    bodyPreview?: string,
    retryAfterMs?: number,
  ) {
    const statusLabel = statusText
      ? `${status} ${statusText}`
      : `${status}`
    super(`HTTP ${statusLabel} (${url})`)
    this.name = 'HttpError'
    this.status = status
    this.statusText = statusText
    this.url = url
    this.bodyPreview = bodyPreview
    this.retryAfterMs = retryAfterMs
  }
}

/**
 * 请求超时错误
 */
export class TimeoutError extends Error {
  readonly url: string
  readonly timeoutMs: number

  constructor(url: string, timeoutMs: number) {
    super(`Request timeout after ${timeoutMs}ms (${url})`)
    this.name = 'TimeoutError'
    this.url = url
    this.timeoutMs = timeoutMs
  }
}

/**
 * 响应体解析错误（如空响应体或非法 JSON）
 */
export class ParseError extends Error {
  readonly url: string
  override readonly cause?: unknown

  constructor(url: string, cause?: unknown, message?: string) {
    super(message ?? `Failed to parse response (${url})`)
    this.name = 'ParseError'
    this.url = url
    this.cause = cause
  }
}

/**
 * 判断错误是否为中止错误（AbortError）
 */
export function isAbortError(error: unknown): boolean {
  if (error instanceof Error) {
    return error.name === 'AbortError'
  }
  if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
    return error.name === 'AbortError'
  }
  return false
}

/**
 * 安全地从未知异常中提取可读消息
 */
export function getErrorMessage(error: unknown, fallback = '未知错误'): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message
  }
  if (typeof error === 'string' && error.trim().length > 0) {
    return error
  }
  return fallback
}

/**
 * 构造标准 AbortError DOMException（若传入 reason 已是 AbortError 则原样返回）
 */
export function createAbortError(reason?: unknown): DOMException {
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
 * 若 signal 已中止则抛出标准 AbortError
 */
export function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) {
    return
  }
  throw createAbortError(signal.reason)
}
