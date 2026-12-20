# LED Torrent（一键领种/弃种脚本）

> 为 PT 站点提供一键领种与安全弃种功能的 TypeScript 用户脚本，零运行时依赖，基于 Shadow DOM 样式隔离与模块化分层架构。

## 技术栈

- **语言**：TypeScript 5.9+（严格模式，`tsconfig.json` + `tsconfig.node.json`）
- **构建**：Vite 7 + `vite-plugin-monkey`（输出 `dist/led-torrent.user.js`，内置 SVG Data URI 图标）
- **样式**：Dart Sass 1.97+（`@use` 模块语法，`?inline` 注入 Shadow DOM）
- **规范**：`@antfu/eslint-config`（2 空格、单引号、无分号、`perfectionist/sort-imports`）+ `eslint-plugin-format`（Prettier 校验 SCSS/JSON 等）
- **测试**：Vitest 5 + `happy-dom` + `@vitest/coverage-v8`（`globals: false`）
- **包管理与 CI**：`pnpm@10.33.4` + Node.js 24；GitHub Actions（`ci.yml` + `release.yml` via `semantic-release`）

## 分层架构

```mermaid
graph TD
    Main["src/main.ts"] --> Router["src/router/"]
    Router --> UI["src/ui/"]
    Router --> Adapters["src/adapters/"]
    Router --> Core["src/core/"]
    Router --> Utils["src/utils/"]
    UI --> Styles["src/styles/ (?inline)"]
    Adapters --> Core
    Adapters --> Utils
    Adapters -. "type IUIManager" .-> UI
```

## 模块索引

| 路径 | 职责 | 文档 |
| --- | --- | --- |
| `src/main.ts` | 应用入口：`document.readyState` 安全启动与顶层 `try/catch` | [src/CLAUDE.md](src/CLAUDE.md) |
| `src/router/` | 基于 `URL.hostname` + `pathname` 的精确路由匹配、Shadow DOM 挂载、重入锁与领种/弃种流程编排 | [src/router/CLAUDE.md](src/router/CLAUDE.md) |
| `src/adapters/` | `BaseSiteAdapter` 抽象基类（统一分页、`maxPages`、`AbortSignal`、`executeBatch`）与各站点适配器（通用 / 猫站 / 春天站） | [src/adapters/CLAUDE.md](src/adapters/CLAUDE.md) |
| `src/core/` | `api.ts`、`request.ts`、`errors.ts`、`concurrent.ts`、`constants.ts`、`types.ts`、`index.ts` | [src/core/CLAUDE.md](src/core/CLAUDE.md) |
| `src/ui/` | Shadow DOM 面板、`UIManager`、`UICreator`、`ButtonAnimator` 与 `IUIManager` 接口 | [src/ui/CLAUDE.md](src/ui/CLAUDE.md) |
| `src/utils/` | 纯工具函数：`url.ts`（`getvl` / `isValidNumericId` / `hasNextPageLink`）、`dom.ts`、`format.ts` | [src/CLAUDE.md](src/CLAUDE.md) |
| `src/styles/` | 模块化 SCSS（`_variables.scss`、`animations/`、`components/`），由 `led-torrent.scss?inline` 注入 Shadow DOM | [src/styles/CLAUDE.md](src/styles/CLAUDE.md) |
| `tests/` | Vitest + `happy-dom` 单元与集成测试（`core/`、`ui/`、`utils/`，可扩展 `adapters/`、`router/`） | — |

## 支持站点

| 站点 | 域名 | 页面 | 动作 | 适配器 |
| --- | --- | --- | --- | --- |
| 猫站 | `pterclub.net` / `pterclub.com` | `/getusertorrentlist.php`、`/userdetails.php` | `claimPter` | `src/adapters/pter.ts` |
| 春天站 | `springsunday.net` | `/userdetails.php` | `claimSpring` | `src/adapters/springsunday.ts` |
| 通用 NexusPHP | 任意域名 | `/userdetails.php` | `claim` | `src/adapters/common.ts` |
| 通用 NexusPHP | 任意域名 | `/claim.php` | `abandon`（高危） | `src/adapters/common.ts` |

## 关键安全与防回归约束

1. **弃种安全（`82283f4`）**：`claim.php` 必须先完整拉取做种列表并建立 `seedingClaimedSet`；任意分页异常立即抛错中止，严禁吞错返回空结果；`loadAbandonCandidates` 严格只收集非做种记录的 `data-claim_id`（绝不混入 `data-torrent_id`），且经过面板内双重确认。
2. **猫站请求（`8e10736`）**：`getNPHPPterUsertorrentlistajax` 必须携带 `do_ajax: 1` 与 `X-Requested-With: XMLHttpRequest`；`claimPterTorrent` 必须经过 `assertSameOriginUrl` 校验。
3. **单次执行**：`BaseSiteAdapter.executeBatch` 仅调用一次 `executor.executeAll`，按 `PromiseSettledResult` 统计，禁止重复发起请求。
4. **Shadow DOM 与 XSS 防护**：面板内禁止使用 `innerHTML` 拼接不可信文本；样式统一使用 `lt-` 前缀并通过 `?inline` 注入 Shadow DOM，避免污染宿主站点。
5. **路由匹配边界**：使用 `URL` 对象精确匹配 `hostname` 与 `pathname`，不得回退为 `location.href.includes(...)`。

## 常用命令

```bash
pnpm install           # 安装依赖
pnpm dev               # Vite 开发监听
pnpm build             # 构建 dist/led-torrent.user.js
pnpm typecheck         # tsc --noEmit && tsc -p tsconfig.node.json --noEmit
pnpm lint              # ESLint + 格式检查（目标 0 errors / 0 warnings）
pnpm lint:fix          # 自动修复 ESLint 与格式问题
pnpm test              # 运行 Vitest 单次测试
pnpm test:coverage     # 生成 V8 覆盖率报告
pnpm check             # 串行执行 typecheck + lint + test + build
```

## CI 与发布工作流

- **`.github/workflows/ci.yml`**：在 `pull_request` 和推送到 `main` 时运行 `typecheck` → `lint` → `test` → `build`（Node.js 24 + `pnpm/action-setup@v4` + `--frozen-lockfile`）。
- **`.github/workflows/release.yml`**：推送到 `main` 时先执行依赖安装与 `typecheck` / `lint` / `test`，随后运行 `pnpm exec semantic-release` 发布版本。

## 新增站点适配器流程

1. 在 `src/core/constants.ts`（如需）补充 `API_PATHS` / `SITE_DOMAINS`，在 `src/core/api.ts` 新增带 `signal?: AbortSignal` 与显式 `responseType` 的 API 函数。
2. 在 `src/adapters/` 新建适配器并继承 `BaseSiteAdapter`，实现 `fetchPageData`、`parsePageData`、`hasNextPage`、`claimOneTorrent` 四个抽象方法；在 `src/adapters/index.ts` 使用显式具名导出。
3. 在 `src/router/routes.ts` 添加结构化 `RouteConfig`（必要时同步 `vite.config.ts` 的 `match` 规则），并在 `src/router/index.ts` 的 `getClaimAdapter` 中挂载。
4. 在 `tests/` 下补充对应解析与流程测试，执行 `pnpm check` 确认全绿。

## 编码规范

- 2 空格缩进、单引号、无分号，`import` 按注释块分组自然升序排列。
- `vitest` 测试文件显式导入 `describe` / `it` / `expect` / `vi`（`globals: false`）。
- 严格遵循 `tsconfig.json`（注意无 `DOM.Iterable`，遍历 `NodeListOf` 时使用 `Array.from()`）。
- 未知异常统一按 `catch (error: unknown)` 处理，配合 `isAbortError` 与 `getErrorMessage`。

## 许可证

MIT License（见 `package.json`）。
