[根目录](../../CLAUDE.md) > [src](../CLAUDE.md) > **router**

# router 模块

`src/router/` 负责精确 URL 路由匹配、Shadow DOM 面板挂载、防重复注入与重入锁，以及领种/弃种完整流程编排。

## 目录结构

```text
src/router/
├── index.ts          # initApp、runClaimFlow、runAbandonFlow、getClaimAdapter
└── routes.ts         # RouteAction、UserIdParam、RouteConfig、ROUTES、matchRoute、extractUserId
```

## 路由匹配 (`routes.ts`)

`RouteConfig` 结构化字段：

- `name`: 面板标题
- `hostnames?`: 允许的域名列表（精确匹配或匹配子域名；省略表示任意站点）
- `pathnames`: 精确匹配的路径列表（大小写不敏感并标准化尾部 `/`）
- `buttonText`: 主按钮文案
- `initMessage?`: 初始提示文案（纯文本，严禁 HTML）
- `action`: `'claim' | 'abandon' | 'claimPter' | 'claimSpring'`
- `userIdParams`: 按优先级提取的查询参数名列表（`'id' | 'uid' | 'userid'`）
- `danger?`: 高危操作标记（弃种设为 `true`，为按钮附加 `.lt-btn--danger`）

**当前优先级顺序（`ROUTES`）**：
1. 猫站领种：`pterclub.net` / `pterclub.com` + `/getusertorrentlist.php` or `/userdetails.php`（`userid` → `id`）
2. 春天站领种：`springsunday.net` + `/userdetails.php`（`id`）
3. 通用站点领种：任意域名 + `/userdetails.php`（`id`）
4. 通用站点弃种：任意域名 + `/claim.php`（`uid` → `id`，`danger: true`）

- `matchRoute(href)` 仅接受合法 `http:` / `https:` URL，按顺序精确匹配 `hostname` 与 `pathname`。
- `extractUserId(href, route)` 使用 `@/utils` 的 `getvl` 按 `userIdParams` 顺序提取。

## 应用编排 (`index.ts`)

- **防重复挂载**：未匹配路由、缺少 `document.body` 或已存在 `[data-led-torrent-root="true"]` 时直接返回 `null`。
- **重入锁与取消**：实例级 `running` 布尔锁防止并发连点；每次执行创建独立 `AbortController`，通过 `ui.setOnCancel` 绑定「停止」按钮。
- **参数校验**：调用适配器前校验 `isValidNumericId(userId)`，无效时直接展示错误状态并中止。
- **弃种双重确认与失败中止 (`runAbandonFlow`)**：
  1. 首次 `ui.requestConfirm` 确认开始扫描（取消即退出，发 0 次请求）。
  2. 调用 `commonAdapter.loadUserTorrents` 扫描当前做种列表，**异常直接抛错并强制中止**。
  3. 调用 `commonAdapter.loadAbandonCandidates(userId, seedingClaimedSet)` 筛选非做种 `claim_id`。
  4. 若存在待弃记录，再次 `ui.requestConfirm` 二次确认数量（默认聚焦「取消」）。
  5. 确认后调用 `commonAdapter.abandonTorrents` 批量执行，完成后按 `summary.aborted` 切换 `'cancelled'` 或 `'success'` 状态。
- **异常处理**：`catch (error: unknown)` 中区分 `isAbortError(error)` 与普通错误，并在 `finally` 中释放 `running` 锁及清空取消回调。
