# LED Torrent Core API 文档

本文档精确对应 `src/core/` 模块的当前实现，包含：

- `src/core/api.ts` — 各 PT 站点强类型 API 接口
- `src/core/request.ts` — HTTP 请求封装、URL 构建与同源校验
- `src/core/errors.ts` — 类型化错误与 AbortError 辅助函数
- `src/core/concurrent/` — 并发控制池、单调时钟速率限制器与批量任务执行器
- `src/core/constants.ts` — API 路径、站点域名、速度档位与默认运行参数
- `src/core/types.ts` — 核心类型定义

---

## 目录

- [PT 站点 API (`api.ts`)](#pt-站点-api-apits)
- [HTTP 请求与 URL 工具 (`request.ts`)](#http-请求与-url-工具-requestts)
- [错误类型与工具 (`errors.ts`)](#错误类型与工具-errorsts)
- [并发控制与限流 (`concurrent/`)](#并发控制与限流-concurrent)
- [核心常量 (`constants.ts`)](#核心常量-constantsts)
- [核心类型定义 (`types.ts`)](#核心类型定义-typests)

---

## PT 站点 API (`api.ts`)

所有接口均通过 `request` 发起，并默认附带 `X-Requested-With: XMLHttpRequest` 请求头（`getNPHPUsertorrentHistory` 为普通 GET 页面请求，不额外附带该头）。

### 通用站点（NexusPHP）

#### `addNPHPClaim(torrentId: string, signal?: AbortSignal): Promise<LedTorrentDetails>`

向 `/ajax.php` 发起认领种子请求（`POST` + `FormData`，`responseType: 'json'`）。

- `action`: `'addClaim'`
- `params[torrent_id]`: `torrentId`

#### `removeNPHPClaim(claimId: string, signal?: AbortSignal): Promise<LedTorrentDetails>`

向 `/ajax.php` 发起放弃认领请求（`POST` + `FormData`，`responseType: 'json'`）。

- `action`: `'removeClaim'`
- `params[id]`: `claimId`（必须为领取记录的 `claim_id`，而非 `torrent_id`）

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
  page?: number
  userid: string
  type: 'seeding'
  do_ajax?: 1
}
```

#### `claimPterTorrent(claimUrl: string, signal?: AbortSignal): Promise<PterClaimResult>`

猫站领种请求（`POST`，`responseType: 'text'`）。发送前调用 `assertSameOriginUrl(claimUrl)` 校验并规范化为站内同源相对路径，拒绝跨源、协议相对或非 `http/https` URL。响应解析器兼容空 200 响应、JSON `boolean` / 对象（`ret`/`success`/`msg`/`message`）/ 字符串 / 数字及纯文本。

### 春天站（`springsunday.net`）

#### `claimSSDTorrent(torrentId: string, signal?: AbortSignal): Promise<LedTorrentDetails>`

向 `/adopt.php` 发起认领种子请求（`POST` + `FormData`，`responseType: 'json'`）。

- `action`: `'add'`
- `id`: `torrentId`

---

## HTTP 请求与 URL 工具 (`request.ts`)

### `request<T>(url: string, options?: RequestOptions): Promise<T>`

基于原生 `fetch` 与 `AbortController` 的统一 HTTP 请求封装。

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

- 始终校验 `response.ok`；非 2xx 抛出 `HttpError`（含最多 200 字符的 `bodyPreview` 与解析后的 `retryAfterMs`）。
- 仅对幂等 `GET` 默认重试（`TimeoutError`、`HttpError` 429/5xx、网络异常）；`AbortError`、`ParseError` 与其他 4xx 不重试。
- 若响应包含有效 `Retry-After` 头，退避等待优先采用该值（限制在 `[0, DEFAULTS.MAX_RETRY_DELAY_MS]`）。

### `buildURL(url: string, params?: Record<string, QueryParamValue>): string`

保留原有查询串与 `#hash`，跳过 `undefined`/`null` 并正确编码参数键与值。

### `assertSameOriginUrl(url: string): string`

校验并规范化为站内同源相对路径，拒绝空字符串、协议相对 URL（`//...`）、非 `http:`/`https:` 协议、非法 URL 与跨源地址。

---

## 错误类型与工具 (`errors.ts`)

| 导出 | 类型 | 属性 / 签名 | 说明 |
| --- | --- | --- | --- |
| `HttpError` | `class extends Error` | `status`, `statusText`, `url`, `bodyPreview?`, `retryAfterMs?` | HTTP 非 2xx 状态错误 |
| `TimeoutError` | `class extends Error` | `url`, `timeoutMs` | 单次请求超时错误 |
| `ParseError` | `class extends Error` | `url`, `cause?` | 空响应体或非法 JSON 解析错误 |
| `isAbortError` | `function` | `(error: unknown) => boolean` | 安全判断 `Error` / `DOMException` 是否为 `AbortError` |
| `getErrorMessage` | `function` | `(error: unknown, fallback = '未知错误') => string` | 安全从未知异常提取非空可读消息 |
| `createAbortError` | `function` | `(reason?: unknown) => DOMException` | 构造标准 `AbortError` `DOMException`（复用已有 `AbortError`） |
| `throwIfAborted` | `function` | `(signal?: AbortSignal) => void` | 若 `signal.aborted` 为真则抛出标准 `AbortError` |

---

## 并发控制与限流 (`concurrent/`)

由 `src/core/concurrent/index.ts` 统一导出（`helpers.ts` 提供内部范围校验与三角/整数随机采样工具）：

### `ConcurrentPool` (`concurrent/pool.ts`)

- O(1) 头指针队列（超过阈值 `64` 且已消费过半时自动压缩）与事件驱动 `waitAll()`。
- `constructor(maxConcurrency: number)`、`add<T>(task, signal?)`、`clear(reason?)`、`waitAll()`。

### `RateLimiter` (`concurrent/rate-limiter.ts`)

- 基于 `performance.now()` 单调时钟同步预留槽位，支持三角分布抖动与周期性拟人停顿。
- `constructor(requestsPerMinute: number, options?: RateLimiterOptions)`、`wait(signal?)`、`penalize(cooldownMs?)`、`reward()`、`getDelayMultiplier()`、`reset()`。

### `BatchTaskExecutor` (`concurrent/executor.ts`)

- `constructor(maxConcurrency?, requestsPerMinute?, rateLimiterOptions?, defaultAdaptive = false)`
- `static fromProfile(profile: SpeedProfile, options?: { random?: () => number, adaptive?: boolean }): BatchTaskExecutor`
- `executeAll<T>(tasks, options?: BatchTaskOptions): Promise<BatchTaskResult<T>>`
  - 单任务失败不影响其他任务，统一以 `PromiseSettledResult<T>` 收集结果。
  - `adaptive: true` 时遇 HTTP `429`/`403`/`503`、超时或连续失败达阈值时触发冷却降速与 `onThrottle`（优先遵循 `HttpError.retryAfterMs`）；连续成功 `RECOVERY_SUCCESS_STREAK` 次后渐进恢复并触发 `onRecover`。
- `waitAll(): Promise<void>`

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

export const SPEED_PROFILES: Readonly<Record<SpeedMode, SpeedProfile>> = {
  safe: { id: 'safe', label: '稳健', maxConcurrency: 2, delayRangeMs: [650, 1350], pauseEveryRange: [15, 25], pauseDurationRangeMs: [2000, 3500] },
  balanced: { id: 'balanced', label: '均衡', maxConcurrency: 3, delayRangeMs: [260, 620], pauseEveryRange: [20, 30], pauseDurationRangeMs: [1200, 2200] },
  fast: { id: 'fast', label: '极速', maxConcurrency: 5, delayRangeMs: [120, 320], pauseEveryRange: [30, 45], pauseDurationRangeMs: [800, 1500] },
} as const

export const DEFAULTS = {
  REQUEST_TIMEOUT_MS: 30_000,
  MAX_CONCURRENCY: 3,
  REQUESTS_PER_MINUTE: 135,
  DEFAULT_SPEED_MODE: 'balanced' as SpeedMode,
  ABANDON_SPEED_MODE: 'safe' as SpeedMode,
  BACKOFF_MULTIPLIER: 1.8,
  MAX_DELAY_MULTIPLIER: 4,
  RECOVERY_STEP: 0.85,
  RECOVERY_SUCCESS_STREAK: 16,
  DEFAULT_COOLDOWN_RANGE_MS: [4000, 8000] as const,
  MAX_COOLDOWN_MS: 15_000,
  FAILURE_STREAK_THRESHOLD: 2,
  MAX_PAGES: 200,
  GET_RETRIES: 2,
  RETRY_BASE_DELAY_MS: 500,
  MAX_RETRY_DELAY_MS: 10_000,
} as const
```

---

## 核心类型定义 (`types.ts`)

核心导出类型包括：

- `TorrentDataIdsType`
- `LedTorrentDetails`
- `PterClaimResult`
- `QueryParamValue`
- `ResponseType`
- `RequestOptions`
- `SpeedMode` (`'safe' | 'balanced' | 'fast'`)
- `SpeedProfile`
- `RateLimiterOptions`
- `ThrottleEvent` (`{ reason: string, cooldownMs: number, multiplier: number }`)
- `RecoverEvent` (`{ multiplier: number }`)
- `BatchTaskOptions`（含 `signal`、`onProgress`、`adaptive`、`cooldownRangeMs`、`random`、`onThrottle`、`onRecover`）
- `BatchTaskResult<T>`
