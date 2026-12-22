# 架构设计说明

LED Torrent 是一个零运行时依赖的 TypeScript 用户脚本，采用单向分层架构、Shadow DOM 样式隔离以及可取消的并发限流执行引擎。

## 分层依赖图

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

## 目录与职责

```text
src/
├── main.ts                  # 应用入口：readyState 安全启动与顶层异常捕获
├── vite-env.d.ts            # Vite 环境与 ?inline 模块类型声明
├── router/                  # 路由匹配、跨站设置持久化、流程编排
│   ├── index.ts             # initApp() 初始化、菜单注册、防重入锁与重导出
│   ├── routes.ts            # 基于 URL hostname/pathname 的精确路由配置与提取
│   ├── flows.ts             # 一键领种 / 一键弃种安全编排流程
│   └── settings-store.ts    # GM_* 统一设置读写、跨标签页同步与旧键迁移
├── adapters/                # 站点适配器层
│   ├── index.ts             # 显式具名导出
│   ├── base.ts              # ISiteAdapter、BaseSiteAdapter、DOMHelper、throwIfAborted
│   ├── common.ts            # 通用 NexusPHP 站点（领种 + 弃种）
│   ├── pter.ts              # 猫站（pterclub.net / pterclub.com）
│   └── springsunday.ts      # 春天站（springsunday.net）
├── core/                    # 基础设施层
│   ├── index.ts             # 统一导出入口
│   ├── api.ts               # 各 PT 站点强类型 API 接口
│   ├── request.ts           # fetch 封装、超时、同源校验、GET 指数退避重试
│   ├── errors.ts            # HttpError / TimeoutError / ParseError / createAbortError / throwIfAborted
│   ├── constants.ts         # API_PATHS / SITE_DOMAINS / SPEED_PROFILES / DEFAULTS
│   ├── types.ts             # 核心数据结构与选项类型
│   └── concurrent/          # 拟人并发与 AIMD 自适应限流引擎
│       ├── index.ts         # 统一导出 BatchTaskExecutor / ConcurrentPool / RateLimiter
│       ├── helpers.ts       # assertValidRange / sampleTriangular / sampleInt
│       ├── pool.ts          # O(1) 头指针并发池
│       ├── rate-limiter.ts  # performance.now() 单调时钟限流器
│       └── executor.ts      # 批量任务执行器与 AIMD 自适应降速/恢复
├── ui/                      # Shadow DOM 面板组件层
│   ├── index.ts             # 统一公共导出契约
│   ├── types.ts             # IUIManager / UIPanelElements / UserSettings 等类型
│   ├── settings.ts          # 设置常量、normalizeUserSettings / clampOpacity / formatEta
│   ├── animator.ts          # ButtonAnimator（WeakMap 定时器管理）
│   ├── panel-builder.ts     # UICreator（纯 DOM API 分区构建 Shadow DOM 面板）
│   └── manager.ts           # UIManager（状态机、进度、确认框、设置视图与合批日志）
├── utils/                   # 纯工具函数层
│   ├── index.ts             # 统一导出
│   ├── url.ts               # getvl / isValidNumericId / hasNextPageLink
│   ├── dom.ts               # checkForNextPage 与 DOM 辅助
│   ├── format.ts            # escapeHtml / formatStatsEntries / getLedMsg
│   └── storage.ts           # 词法作用域 GM_* 跨站存储封装与 localStorage 回退
└── styles/                  # Dart Sass 模块化样式（?inline 注入 Shadow DOM）
    ├── led-torrent.scss     # 主入口（严格按层叠顺序 @use）
    ├── _variables.scss      # 色彩、字号、圆角、阴影与动效令牌
    ├── animations/_index.scss
    └── components/
        ├── _panel.scss      # :host 隔离、容器尺寸/折叠态、标题栏、响应式
        ├── _settings.scss   # 节奏档位选择器与统一设置抽屉
        ├── _feedback.scss   # 进度条与确认卡片
        ├── _message-list.scss
        └── _button.scss
```

## Shadow DOM 样式隔离

- 面板宿主元素挂载 `data-led-torrent-root="true"`，使用 `attachShadow({ mode: 'open' })`。
- `src/styles/led-torrent.scss?inline` 由 Vite 编译为 CSS 字符串，直接写入 Shadow Root 内的 `<style>` 标签。
- 通过 `:host { all: initial }` 与统一 `lt-` 类名/动画前缀，彻底隔离宿主 PT 站点样式与脚本面板样式。
- `@use` 引入顺序固定为：`animations` → `components/panel` → `components/settings` → `components/feedback` → `components/message-list` → `components/button`，保证层叠优先级稳定。

## 关键安全与防回归约束

1. **弃种安全（`82283f4`）**：`claim.php` 必须先完整拉取做种列表建立 `seedingClaimedSet`；任意分页异常立即抛错中止，严禁吞错返回空结果；`loadAbandonCandidates` 严格只收集非做种记录的 `data-claim_id`（绝不混入 `data-torrent_id`），且必须经过面板内双重确认卡片。
2. **猫站请求（`8e10736`）**：`getNPHPPterUsertorrentlistajax` 必须携带 `do_ajax: 1` 与 `X-Requested-With: XMLHttpRequest`；`claimPterTorrent` 必须经过 `assertSameOriginUrl` 校验。
3. **单次执行**：`BaseSiteAdapter.executeBatch` 仅调用一次 `executor.executeAll`，按 `PromiseSettledResult` 统计，禁止重复发起请求。
4. **XSS 防护**：面板内禁止使用 `innerHTML` 拼接不可信文本，所有内容均使用 `textContent` 与纯 DOM API 创建。
5. **精确路由边界**：使用 `URL` 对象精确匹配 `hostname` 与 `pathname`，不得回退为 `location.href.includes(...)`。
6. **油猴存储沙盒兼容**：`src/utils/storage.ts` 优先检测词法作用域 `typeof GM_* === 'function'`，兼容 Tampermonkey/Violentmonkey 沙盒与测试环境 mock，最后回退 `localStorage`。
7. **油猴脚本身份不变**：`vite.config.ts` 中 `name` 与 `namespace` 不得随意改动，避免老用户自动更新时出现重复安装。
