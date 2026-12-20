# LED Torrent Core API 文档

本文档精确对应 `src/core/` 模块的当前实现，包含：

- `src/core/api.ts` — 各 PT 站点强类型 API 接口
- `src/core/request.ts` — HTTP 请求封装、URL 构建与同源校验
- `src/core/errors.ts` — 类型化错误与异常辅助函数
- `src/core/concurrent.ts` — 并发控制池、单调时钟速率限制器与批量任务执行器
- `src/core/constants.ts` — API 路径、站点域名与默认运行参数
- `src/core/types.ts` — 核心类型定义

---

## 目录

- [PT 站点 API (`api.ts`)](#pt-站点-api-apits)
- [HTTP 请求与 URL 工具 (`request.ts`)](#http-请求与-url-工具-requestts)
- [错误类型与工具 (`errors.ts`)](#错误类型与工具-errorsts)
- [并发控制与限流 (`concurrent.ts`)](#并发控制与限流-concurrentts)
- [核心常量 (`constants.ts`)](#核心常量-constantsts)
- [核心类型定义 (`types.ts`)](#核心类型定义-typests)

---

## PT 站点 API (`api.ts`)

所有接口均通过 `request` 发起，并默认附带 `X-Requested-With: XMLHttpRequest` 请求头（`getNPHPUsertorrentHistory` 为普通 GET 页面请求，不额外附带该头）。

### 通用站点（NexusPHP）

#### `addNPHPClaim(torrentId: string, signal?: AbortSignal): Promise<LedTorrentDetails>`

向 `/ajax.php` 发起认领种子请求（`POST` + `FormData`，`responseType: 'json'`）。

- 请求体字段：
  - `action`: `'addClaim'`
  - `params[torrent_id]`: `torrentId`
- 返回：`Promise<LedTorrentDetails>`

#### `removeNPHPClaim(claimId: string, signal?: AbortSignal): Promise<LedTorrentDetails>`

向 `/ajax.php` 发起放弃认领请求（`POST` + `FormData`，`responseType: 'json'`）。

- 请求体字段：
  - `action`: `'removeClaim'`
  - `params[id]`: `claimId`（必须为领取记录的 `claim_id`，而非 `torrent_id`）
- 返回：`Promise<LedTorrentDetails>`

#### `getNPHPUsertorrentlistajax(params, signal?: AbortSignal): Promise<string>`

获取通用站点（及春天站）用户做种列表 HTML（`GET /getusertorrentlistajax.php`，`responseType: 'text'`）。

```typescript
params: {
  page: number
  userid: string
  type: 'seeding'
}
```

#### `getNPHPUsertorrentHistory(params, signal?: AbortSignal): Promise<string>`

获取通用站点用户领取历史 HTML（`GET /claim.php`，`responseType: 'text'`）。

```typescript
params: {
  page: number
  uid: string
}
```

### 猫站（`pterclub.net` / `pterclub.com`）

#### `getNPHPPterUsertorrentlistajax(params, signal?: AbortSignal): Promise<string>`

获取猫站用户做种列表 HTML（`GET /getusertorrentlist.php`，`responseType: 'text'`）。默认自动补充 `do_ajax: 1` 并置于首位；首屏（未传 `page` 或 `page <= 0`）省略 `page` 参数，翻页（`page >= 1`）时附带 `page`。

```typescript
params: {
  page?: number // 缺省或 <= 0 时省略；>= 1 时附带
  userid: string
  type: 'seeding'
  do_ajax?: 1 // 缺省时自动填充为 1
}
```

#### `claimPterTorrent(claimUrl: string, signal?: AbortSignal): Promise<PterClaimResult>`

猫站领种请求（`POST`，`responseType: 'text'`）。

- 发送前调用 `assertSameOriginUrl(claimUrl)` 校验并规范化为站内同源相对路径，拒绝跨源、协议相对或非 `http/https` URL。
- 响应解析器 `parsePterClaimResponse` 兼容多种返回格式：
  - 空 200 响应：`{ ok: true, message: '领取成功' }`
  - JSON `boolean`：按布尔值判定成功与否
  - JSON 对象：优先识别 `ret`（`Number(ret) === 0` 为成功）或 `success`（boolean），并提取 `msg` / `message`
  - JSON `string` / `number`：非空字符串 / 非零数字视为成功
  - 普通文本：`'false'` / `'0'`（忽略大小写）视为失败，其余截取前 120 字符作为提示消息

### 春天站（`springsunday.net`）

#### `claimSSDTorrent(torrentId: string, signal?: AbortSignal): Promise<LedTorrentDetails>`

向 `/adopt.php` 发起认领种子请求（`POST` + `FormData`，`responseType: 'json'`）。

- 请求体字段：
  - `action`: `'add'`
  - `id`: `torrentId`
- 返回：`Promise<LedTorrentDetails>`

---

## HTTP 请求与 URL 工具 (`request.ts`)

### `request<T>(url: string, options?: RequestOptions): Promise<T>`

统一的 HTTP 请求封装（基于原生 `fetch` 与 `AbortController`）。

#### 默认行为

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `method` | `'GET'` | 支持 `'GET' \| 'POST' \| 'PUT' \| 'DELETE'` |
| `headers` | `{}` | 自定义请求头 |
| `body` | `undefined` | `BodyInit \| null` |
| `params` | `undefined` | 通过 `buildURL` 追加并正确编码 |
| `timeout` | `DEFAULTS.REQUEST_TIMEOUT_MS` (`30_000`) | 单次尝试超时时间（毫秒） |
| `responseType` | `'json'` | 显式解析模式：`'json'` 或 `'text'` |
| `signal` | `undefined` | 外部 `AbortSignal`，中止时立即取消请求与重试等待 |
| `credentials` | `'same-origin'` | 凭据策略 |
| `retries` | `GET` 为 `2`，其他方法为 `0` | 最大重试次数 |
| `retryDelayMs` | `DEFAULTS.RETRY_BASE_DELAY_MS` (`500`) | 指数退避基础延迟（毫秒） |

#### 响应校验与错误处理

- 始终校验 `response.ok`；非 2xx 状态抛出 `HttpError`（读取最多 200 字符响应预览 `bodyPreview`）。
- 当 `responseType === 'text'` 时，直接返回 `await response.text()`。
- 当 `responseType === 'json'` 时，空响应体或非法 JSON 均抛出 `ParseError`（保留原始 `cause`）。
- 绝不吞掉错误，所有失败均抛出类型化异常。
- 每次尝试结束后在 `finally` 中执行 `clearTimeout(timer)` 与 `removeEventListener('abort', ...)`，避免定时器与监听泄漏。

#### GET 重试策略

- 默认**仅对幂等 `GET` 请求**重试最多 `DEFAULTS.GET_RETRIES`（`2`）次，非 GET 请求默认不重试（`0`）。
- 可重试错误判定（`isRetryableError`）：
  - **不重试**：`AbortError`、`ParseError`、4xx（`429` 除外）
  - **重试**：`TimeoutError`、`HttpError`（`status === 429` 或 `status >= 500`）及其他网络异常
- 退避延迟计算（`computeRetryDelayMs`）：
  - 若响应包含有效 `Retry-After` 头（秒数或 HTTP 日期），优先使用该值并限制在 `[0, DEFAULTS.MAX_RETRY_DELAY_MS]`（`10_000`ms）内；
  - 否则使用指数退避 `min(baseDelayMs * 2^attempt, 10_000)` 并叠加不超过 `min(exponential * 0.25, 500)` 的随机抖动。
- 重试等待通过 `abortableDelay` 实现，可被外部 `signal` 立即打断并清理定时器。

### `buildURL(url: string, params?: Record<string, QueryParamValue>): string`

基于 `URL` 与 `searchParams` 构建带查询参数的 URL：

- 保留原有查询串与 `#hash`；
- 自动跳过 `undefined` 与 `null` 值，正确编码参数键与值；
- 输入为相对路径时返回 `${pathname}${search}${hash}`，绝对 URL 或协议相对 URL 返回完整 `parsed.toString()`。

### `assertSameOriginUrl(url: string): string`

校验并规范化为站内同源相对路径，拒绝：

- 空字符串
- 协议相对 URL（如 `//example.com/...`）
- 非 `http:` / `https:` 协议（如 `javascript:`、`data:`）
- 非法 URL
- 与当前 `globalThis.location.origin` 不同的跨源 URL

---

## 错误类型与工具 (`errors.ts`)

| 导出 | 类型 | 属性 / 签名 | 说明 |
| --- | --- | --- | --- |
| `HttpError` | `class extends Error` | `status: number`, `statusText: string`, `url: string`, `bodyPreview?: string` | HTTP 非 2xx 状态错误 |
| `TimeoutError` | `class extends Error` | `url: string`, `timeoutMs: number` | 单次请求超时错误 |
| `ParseError` | `class extends Error` | `url: string`, `cause?: unknown` | 空响应体或非法 JSON 解析错误 |
| `isAbortError` | `function` | `(error: unknown) => boolean` | 安全判断 `Error` / `DOMException` 是否为 `AbortError` |
| `getErrorMessage` | `function` | `(error: unknown, fallback = '未知错误') => string` | 安全从未知异常中提取非空可读消息 |

---

## 并发控制与限流 (`concurrent.ts`)

### `ConcurrentPool`

并发控制池，限制同时执行的任务上限。内部使用头指针 O(1) 队列（超过阈值 `64` 且已消费过半时自动压缩）与事件驱动 idle 通知。

- `constructor(maxConcurrency: number)` — 校验为 `>= 1` 的有限整数，否则抛出 `RangeError`。
- `add<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T>` — 提交任务，排队中若 `signal` 中止立即拒绝并清理监听。
- `clear(reason?: unknown): void` — 取消所有尚未开始执行的排队任务。
- `waitAll(): Promise<void>` — 事件驱动等待当前运行中与排队中任务全部结束。

### `RateLimiter`

基于 `performance.now()` 单调时钟的速率限制器，在 `await` 前同步预留时间槽以消除并发竞态，可选启用三角分布随机抖动与周期性拟人停顿。

- `constructor(requestsPerMinute: number, options?: RateLimiterOptions)` — 校验为 `> 0` 的有限数值，否则抛出 `RangeError`；可选 `delayRangeMs`、`pauseEveryRange`、`pauseDurationRangeMs`、`random`。
- `wait(signal?: AbortSignal): Promise<void>` — 等待直到获得发送槽位，支持 `AbortSignal` 立即中断并清理定时器。
- `penalize(cooldownMs?: number): { multiplier: number, cooldownMs: number }` — AIMD 降速惩罚并插入冷却窗口。
- `reward(): boolean` — AIMD 渐进恢复间隔倍率。
- `getDelayMultiplier(): number` — 获取当前间隔倍率。
- `reset(): void` — 重置时间槽、冷却窗口、倍率与周期计数。

### `BatchTaskExecutor`

组合 `ConcurrentPool` 与 `RateLimiter` 的批量任务执行器，以 `PromiseSettledResult<T>` 完整收集结果，并支持 AIMD 自适应防风控。

- `constructor(maxConcurrency = DEFAULTS.MAX_CONCURRENCY, requestsPerMinute = DEFAULTS.REQUESTS_PER_MINUTE, rateLimiterOptions?: RateLimiterOptions, defaultAdaptive = false)`
- `static fromProfile(profile: SpeedProfile, options?: { random?: () => number, adaptive?: boolean }): BatchTaskExecutor` — 按 `SPEED_PROFILES`（`safe` / `balanced` / `fast`）构建拟人并发执行器，默认开启 `adaptive: true`。
- `executeAll<T>(tasks: Array<() => Promise<T>>, options?: BatchTaskOptions): Promise<BatchTaskResult<T>>`
  - 单任务失败不会中断其他任务；
  - 成功与失败均递增 `completed` 并安全触发 `onProgress(completed, total)`（捕获回调异常）；
  - `signal` 中止时跳过未启动任务并返回 `aborted: true`；
  - `adaptive: true` 时在 HTTP `429`/`403`/`503`、超时或连续失败达阈值时冷却降速（优先遵循 `HttpError.retryAfterMs`）并触发 `onThrottle`，连续成功 `RECOVERY_SUCCESS_STREAK` 次后渐进恢复并触发 `onRecover`。
- `waitAll(): Promise<void>` — 等待内部池中所有任务完成。

---

## 核心常量 (`constants.ts`)

```typescript
export const API_PATHS = {
  AJAX: '/ajax.php',
  USER_TORRENT_LIST_AJAX: '/getusertorrentlistajax.php',
  CLAIM_HISTORY: '/claim.php',
  PTER_USER_TORRENT_LIST: '/getusertorrentlist.php',
  SSD_ADOPT: '/adopt.php',
} as const

export const SITE_DOMAINS = {
  PTER: ['pterclub.net', 'pterclub.com'] as const,
  SPRING_SUNDAY: 'springsunday.net' as const,
} as const

export const DEFAULTS = {
  REQUEST_TIMEOUT_MS: 30_000,
  MAX_CONCURRENCY: 5,
  REQUESTS_PER_MINUTE: 35,
  MAX_PAGES: 200,
  GET_RETRIES: 2,
  RETRY_BASE_DELAY_MS: 500,
  MAX_RETRY_DELAY_MS: 10_000,
} as const
```

---

## 核心类型定义 (`types.ts`)

```typescript
export type TorrentDataIdsType = string[]

export interface LedTorrentDetails {
  msg: string
  ret: number
  [key: string]: unknown
}

export interface PterClaimResult {
  ok: boolean
  message: string
}

export type QueryParamValue = string | number | boolean | null | undefined

export type ResponseType = 'json' | 'text'

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  headers?: Record<string, string>
  body?: BodyInit | null
  params?: Record<string, QueryParamValue>
  timeout?: number
  responseType?: ResponseType
  signal?: AbortSignal
  credentials?: RequestCredentials
  retries?: number
  retryDelayMs?: number
}

export interface BatchTaskOptions {
  signal?: AbortSignal
  onProgress?: (completed: number, total: number) => void
}

export interface BatchTaskResult<T> {
  results: PromiseSettledResult<T>[]
  completed: number
  total: number
  aborted: boolean
}
```
