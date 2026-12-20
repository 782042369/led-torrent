[根目录](../../CLAUDE.md) > [src](../CLAUDE.md) > **core**

# core 模块

`src/core/` 提供项目全部底层基础设施：强类型站点 API、基于 `fetch` + `AbortController` 的请求封装、类型化错误、并发与速率限制、统一常量及核心类型。详细接口签名见 [API.md](../../API.md)。

## 目录结构

```text
src/core/
├── index.ts          # 统一导出入口
├── api.ts            # 各站点 API（addNPHPClaim、removeNPHPClaim、claimPterTorrent、claimSSDTorrent 等）
├── request.ts        # request、buildURL、assertSameOriginUrl
├── errors.ts         # HttpError、TimeoutError、ParseError、isAbortError、getErrorMessage
├── concurrent.ts     # ConcurrentPool、RateLimiter、BatchTaskExecutor
├── constants.ts      # API_PATHS、SITE_DOMAINS、DEFAULTS
└── types.ts          # LedTorrentDetails、PterClaimResult、RequestOptions、BatchTaskOptions/Result 等
```

## 关键设计与约束

### `api.ts`
- 通用站点：`addNPHPClaim(torrentId, signal?)`、`removeNPHPClaim(claimId, signal?)`、`getNPHPUsertorrentlistajax(params, signal?)`、`getNPHPUsertorrentHistory(params, signal?)`。
- 猫站：`getNPHPPterUsertorrentlistajax(params, signal?)` 默认填充 `do_ajax: 1`；`claimPterTorrent(claimUrl, signal?)` 先执行 `assertSameOriginUrl` 再发送 POST，并用 `parsePterClaimResponse` 兼容空 200 / boolean / `{ ret, msg }` / `{ success, message }` / string / number / 普通文本响应。
- 春天站：`claimSSDTorrent(torrentId, signal?)` 向 `/adopt.php` 发送 `action=add` 与 `id`。
- 除 `getNPHPUsertorrentHistory` 外均携带 `X-Requested-With: XMLHttpRequest`。

### `request.ts`
- 显式 `responseType: 'json' | 'text'`（默认 `'json'`）；`credentials` 默认 `'same-origin'`。
- 始终检查 `response.ok`，非 2xx 抛出 `HttpError`（含最多 200 字符 `bodyPreview`）；空 JSON 或非法 JSON 抛出 `ParseError`。
- 每次尝试使用独立 `AbortController` 与 `setTimeout`，在 `finally` 中清理定时器与外部 `abort` 监听，无泄漏。
- 默认仅幂等 `GET` 请求重试 `DEFAULTS.GET_RETRIES`（`2`）次，非 GET 为 `0`；仅重试 `TimeoutError`、`HttpError`（429 / 5xx）及网络异常，优先遵守 `Retry-After` 头，否则执行带抖动指数退避（上限 `10_000`ms）。

### `concurrent.ts`
- `ConcurrentPool`：头指针 O(1) 队列（`queueHead > 64` 且消费过半时自动压缩），支持按任务 `signal` 取消、`clear(reason?)` 与事件驱动 `waitAll()`。
- `RateLimiter`：基于 `performance.now()` 单调时钟，在 `await` 前同步预留时间槽消除并发竞态，支持三角分布抖动、周期性换气停顿、AIMD `penalize`/`reward` 与 `AbortSignal` 取消。
- `BatchTaskExecutor`：提供 `BatchTaskExecutor.fromProfile(SPEED_PROFILES[mode])` 创建拟人并发执行器（默认 `balanced`：3 并发 + 自动降速恢复），返回 `BatchTaskResult<T>`，单个任务失败或回调抛错不影响其余任务。

### `constants.ts`
- 集中维护 `API_PATHS`、`SITE_DOMAINS`、`SPEED_PROFILES`（`safe` 2 并发 / `balanced` 3 并发 / `fast` 5 并发）与 `DEFAULTS`（超时 `30_000`ms、并发 `3`、每分钟 `135`、AIMD 退避与恢复阈值、最大页数 `200`、GET 重试 `2`）。

## 测试覆盖

- `tests/core/api.test.ts`
- `tests/core/request.test.ts`
- `tests/core/concurrent.test.ts`
