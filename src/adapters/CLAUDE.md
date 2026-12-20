[根目录](../../CLAUDE.md) > [src](../CLAUDE.md) > **adapters**

# adapters 模块

`src/adapters/` 采用**模板方法模式**统一管理各 PT 站点的分页扫描、DOM 解析与并发限流批量执行，并对外提供显式具名导出。

## 目录结构

```text
src/adapters/
├── index.ts          # 显式具名导出（避免 export * 符号泄漏）
├── base.ts           # ISiteAdapter、BaseSiteAdapter、DOMHelper、throwIfAborted
├── common.ts         # CommonSiteAdapter / commonAdapter（通用 NexusPHP + 安全弃种）
├── pter.ts           # PterSiteAdapter / pterAdapter（猫站）
└── springsunday.ts   # SpringSiteAdapter / springAdapter（春天站）
```

## 核心契约 (`base.ts`)

- `ISiteAdapter`：`readonly siteName`、`loadUserTorrents(userid, options?)`、`handleLedTorrent(ids, ui, options?)`（`ui` 类型为 `@/ui` 的 `IUIManager`）。
- `BaseSiteAdapter` 要求子类实现 4 个抽象方法：
  - `fetchPageData(page, userid, signal?) => Promise<string>`
  - `parsePageData(doc, claimableSet, claimedSet) => void`
  - `hasNextPage(doc, nextPage, userid) => boolean`
  - `claimOneTorrent(id, signal?) => Promise<string>`
- `loadUserTorrents`：使用 `Set<string>` O(1) 去重，每页仅调用一次 `DOMParser`，受 `maxPages`（默认 `DEFAULTS.MAX_PAGES = 200`）与 `AbortSignal` 保护；**任何页面请求失败均直接抛错，严禁吞错返回空结果**。
- `executeBatch`：仅调用一次 `BatchTaskExecutor.executeAll`（严防双重请求 Bug），按 `PromiseSettledResult` 统计结果，忽略 `AbortError`，非中止失败统一计入 `stats['操作失败']` 并写入 warning 日志，随后调用 `ui.showStats` 与 `ui.flush`。
- `DOMHelper`：提供 `getAttr`、`textContains`、`isVisible`（同时检查 `hidden` 属性、`.hidden` 类与 `style.display === 'none'`）。分页检查统一使用 `@/utils` 的 `hasNextPageLink`。

## 各站点适配器要点

- **`common.ts` (`CommonSiteAdapter`)**：
  - `parsePageData` 校验 `buttons.length >= 2` 防止越界崩溃，兼容简/繁/英按钮文案（领/領/Claim、弃/棄/Remove/Abandon）与 `DOMHelper.isVisible`。
  - 独立提供 `loadAbandonCandidates(uid, seedingClaimedIds, options?)`：解析 `#claim-table td`，仅纳入不在 `seedingClaimedIds` 中的记录，且**严格只返回 `data-claim_id`**（严守 `82283f4` 防回归约束，绝不混入 `data-torrent_id`）。
  - `abandonTorrents(claimIds, ui, options?)` 复用基类 `executeBatch` 调用 `removeNPHPClaim`。
- **`pter.ts` (`PterSiteAdapter`)**：
  - 调用 `getNPHPPterUsertorrentlistajax` 时显式携带 `do_ajax: 1`（补回 `8e10736` 修复）。
  - 提取 `.claim-confirm` 与 `.remove-confirm` 的 `data-url`；`claimOneTorrent` 调用 `claimPterTorrent` 并返回 `result.message`，异常直接上抛由基类统计失败。
- **`springsunday.ts` (`SpringSiteAdapter`)**：
  - 领种选择器收窄为 `.btn[id^="btn"]` 并通过 `/^btn(\d+)$/` 严格提取纯数字 ID。
  - 已认领 `.nowrap` 使用 `textContent?.trim() === '已认领'` 判断，并依次尝试从自身 `id` → `data-id` → 同行 `a[href*="details.php"]` 的 `id` 参数提取数字 ID。
  - `claimOneTorrent` 优先返回服务端 `data.msg`。

## 新增站点步骤

1. 在 `src/adapters/` 新建适配器文件继承 `BaseSiteAdapter`。
2. 在 `src/adapters/index.ts` 添加显式具名导出。
3. 在 `src/router/routes.ts` 添加路由规则，在 `src/router/index.ts` 的 `getClaimAdapter` 中注册分发。
