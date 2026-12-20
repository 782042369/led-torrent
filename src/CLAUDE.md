[根目录](../CLAUDE.md) > **src**

# src 模块

`src/` 是 LED Torrent 源代码根目录，按职责分为入口、路由、适配器、核心、UI、工具与样式七个部分，零运行时依赖。

## 目录结构

```text
src/
├── main.ts               # 应用入口：readyState 安全启动与顶层 try/catch
├── vite-env.d.ts         # Vite 客户端与 ?inline 资源类型声明
├── router/               # 精确 URL 路由匹配、Shadow DOM 挂载与流程编排
│   ├── index.ts          # initApp、重入锁、AbortController、领种/弃种编排
│   └── routes.ts         # RouteConfig、ROUTES、matchRoute、extractUserId
├── adapters/             # 站点适配器层（模板方法模式）
│   ├── index.ts          # 显式具名导出
│   ├── base.ts           # ISiteAdapter、BaseSiteAdapter、DOMHelper、throwIfAborted
│   ├── common.ts         # 通用 NexusPHP 站点（含安全弃种）
│   ├── pter.ts           # 猫站（pterclub.net / pterclub.com）
│   └── springsunday.ts   # 春天站（springsunday.net）
├── core/                 # 核心基础设施层
│   ├── index.ts          # 统一导出入口
│   ├── api.ts            # 各站点强类型 API
│   ├── request.ts        # fetch 封装、buildURL、assertSameOriginUrl、重试与超时
│   ├── errors.ts         # HttpError、TimeoutError、ParseError、isAbortError、getErrorMessage
│   ├── concurrent.ts     # ConcurrentPool、RateLimiter、BatchTaskExecutor
│   ├── constants.ts      # API_PATHS、SITE_DOMAINS、DEFAULTS
│   └── types.ts          # 核心数据结构与选项类型
├── ui/                   # Shadow DOM 隔离 UI 组件层
│   ├── index.ts          # 统一导出入口
│   ├── components.ts     # UIManager、UICreator、ButtonAnimator
│   └── types.ts          # IUIManager、UIStatus、LogLevel、ConfirmOptions、UIPanelElements
├── utils/                # 纯工具函数（可单测）
│   ├── index.ts          # 统一导出入口
│   ├── url.ts            # getvl、isValidNumericId、hasNextPageLink
│   ├── dom.ts            # checkForNextPage 与 hasNextPageLink 转发导出
│   └── format.ts         # escapeHtml、formatStatsEntries、getLedMsg
└── styles/               # Dart Sass 模块化样式（?inline 注入 Shadow DOM）
    ├── led-torrent.scss  # 入口（@use 汇总 animations 与 components）
    ├── _variables.scss   # 主题色、背景、边框、阴影、z-index、字体栈变量
    ├── animations/       # lt- 前缀关键帧动画
    └── components/       # _container.scss、_button.scss、_message-list.scss
```

## 启动与主流程

1. **启动 (`src/main.ts`)**：不直接导入 SCSS（样式由 `src/ui/components.ts` 通过 `?inline` 注入 Shadow DOM）；当 `document.readyState === 'loading'` 时等待 `DOMContentLoaded` 后再调用 `initApp()`，顶层包裹 `try/catch`。
2. **匹配与挂载 (`src/router/index.ts`)**：调用 `matchRoute(href)`（精确比对 `URL.hostname` 与 `pathname`），未命中或页面已存在 `[data-led-torrent-root="true"]` 时直接返回 `null`。
3. **领种流程**：`runClaimFlow` 校验数字 `userId` → 绑定取消回调 → 调用适配器 `loadUserTorrents` → `handleLedTorrent`（单次并发限流执行）→ 更新进度与统计。
4. **弃种流程**：`runAbandonFlow` 经过首次面板内确认 → 完整拉取做种列表（失败即中止）→ 拉取认领历史筛选非做种 `claim_id` → 二次面板内确认 → 调用 `commonAdapter.abandonTorrents` 批量执行 `removeClaim`。

## 依赖约定

- 业务层统一从 `@/core`、`@/adapters`、`@/ui`、`@/utils` 入口导入，避免绕过公共契约。
- 所有 `NodeListOf` 遍历需使用 `Array.from()`（当前 `tsconfig.json` 未启用 `DOM.Iterable`）。
- 完整 API 文档见 [API.md](../API.md)，各层细节见对应子目录的 `CLAUDE.md`。
