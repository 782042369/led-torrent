# LED Torrent（一键领种、弃种）

[![CI](https://github.com/782042369/led-torrent/actions/workflows/ci.yml/badge.svg)](https://github.com/782042369/led-torrent/actions/workflows/ci.yml)
[![Latest Release](https://img.shields.io/github/v/release/782042369/led-torrent)](https://github.com/782042369/led-torrent/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vitest](https://img.shields.io/badge/Tested%20with-Vitest-6E9F18?logo=vitest&logoColor=white)](https://vitest.dev/)

为多个 PT（Private Tracker）站点提供**一键领种**与**安全弃种**功能的浏览器用户脚本（TypeScript + Vite + vite-plugin-monkey，零运行时依赖）。

## 核心特性

- **一键领种 / 安全弃种**：自动分页扫描做种列表与认领记录，使用 `Set` 去重并批量执行领种或弃种操作。
- **Shadow DOM 样式隔离与统一设置中心**：面板挂载于开放模式 Shadow DOM（`data-led-torrent-root="true"`），配合 `:host { all: initial }`、三档尺寸（迷你 / 紧凑 / 标准，迷你折叠态仅留状态点与 `+` 按钮）与统一设置面板（标题栏「设」或油猴扩展菜单直达），可一站式配置闲置透明度（20%~100% 滑块与快捷预设）、悬停自动恢复清晰、默认折叠、领种/弃种默认节奏；经油猴词法作用域 `GM_getValue` / `GM_setValue` / `GM_addValueChangeListener` 实现跨站点持久化与多标签页实时同步（兼容旧版 `localStorage`）。
- **拟人并发与自适应防风控**：内置 `ConcurrentPool`（O(1) 头指针队列）、`RateLimiter`（`performance.now()` 单调时钟 + 三角分布随机抖动 + 周期性自然停顿）与 `BatchTaskExecutor`（AIMD 遇 429/403/503/超时或连续失败自动冷却降速、连续成功后渐进恢复）。面板提供**稳健（2 并发）/ 均衡（3 并发，默认）/ 极速（5 并发）**三档节奏一键切换并自动记住（弃种默认「稳健」），进度条同步显示预计剩余时间（ETA）。
- **可取消任务（AbortController）**：扫描分页、限流等待与 HTTP 请求全链路透传 `AbortSignal`，运行中可随时点击「停止」中止任务并清理定时器。
- **面板内二次确认与失败中止保护**：弃种流程采用面板内确认卡片（`role="alertdialog"`，危险操作默认聚焦「取消」，支持 `Esc` 关闭）进行**双重确认**；若扫描做种列表时任意一页请求异常，立即中止弃种，严防误弃正在做种的种子。
- **安全与可靠请求**：统一校验 `response.ok`、同源 URL 校验（`assertSameOriginUrl`）、显式 `responseType` 解析、类型化错误（`HttpError` / `TimeoutError` / `ParseError`）以及仅针对幂等 GET 的有限次指数退避重试。
- **自动化测试**：基于 Vitest + happy-dom 建立单元与集成测试体系，覆盖核心层、适配器层、路由层、工具层与 Shadow DOM UI 组件，并通过 GitHub Actions 执行 CI 校验。

## 支持站点

| 站点类型 | 匹配域名 | 匹配页面 | 支持功能 | 用户 ID 参数优先级 | 适配器 |
| --- | --- | --- | --- | --- | --- |
| 猫站（PTerClub） | `pterclub.net` / `pterclub.com` | `/getusertorrentlist.php`、`/userdetails.php` | 一键领种 | `userid` → `id` | `src/adapters/pter.ts` |
| 春天站（SpringSunday） | `springsunday.net` | `/userdetails.php` | 一键领种 | `id` | `src/adapters/springsunday.ts` |
| 通用 NexusPHP 站点 | 任意域名 | `/userdetails.php` | 一键领种 | `id` | `src/adapters/common.ts` |
| 通用 NexusPHP 站点 | 任意域名 | `/claim.php` | 一键弃种（危险操作） | `uid` → `id` | `src/adapters/common.ts` |

> **路由匹配说明**：基于精确的 `URL.hostname`（支持子域名）与 `URL.pathname` 匹配，避免参数污染或仿冒域名误命中。

## 安装方式

1. 安装浏览器用户脚本管理器：
   - [Tampermonkey](https://www.tampermonkey.net/)（推荐）
   - [Violentmonkey](https://violentmonkey.github.io/)
2. 通过以下任一方式安装脚本：
   - **GitHub Raw 直链**：[`dist/led-torrent.user.js`](https://github.com/782042369/led-torrent/raw/main/dist/led-torrent.user.js)
   - **GitHub Releases**：前往 [Releases 页面](https://github.com/782042369/led-torrent/releases) 获取历史版本与更新日志
3. 安装后打开支持站点的对应页面，页面左上角将出现「LED Torrent」操作面板。

## 弃种安全说明

一键弃种（`claim.php`）属于**不可撤销的高危操作**，脚本内置以下多层防护机制：

1. **首次确认**：点击「一键弃种」后，面板内弹出确认卡片，确认后仅开始扫描，不会立即发起弃种请求。
2. **做种列表完整校验**：先分页拉取当前用户的做种列表，收集正在做种且已认领的 `torrent_id` 集合；**任一分页请求失败或异常会直接抛出错误并强制中止流程**，绝不会在数据不完整时继续弃种。
3. **严格隔离 ID**：解析 `#claim-table` 认领历史记录时，仅收集不在做种集合内的记录对应的 `data-claim_id`，绝不将 `data-torrent_id` 混入弃种队列（对应 `removeClaim` 接口的 `params[id]` 参数）。
4. **二次确认**：展示检测到的待弃记录数量，用户再次点击「确认放弃 (N)」后才会真正批量执行 `removeClaim` 请求，且默认焦点停留在「取消」按钮上。
5. **随时停止**：执行过程中可随时点击「停止」中止后续未开始的弃种任务。

> 建议首次在某站点使用时，先核对面板提示的待弃数量是否符合预期，再执行确认。

## 开发与质量检查

本项目使用 `pnpm`（`packageManager: pnpm@10.33.4`）管理依赖，推荐 Node.js `24`（见 `.nvmrc`）。

```bash
# 安装依赖
pnpm install

# 启动开发模式（Vite 监听并热构建用户脚本）
pnpm dev

# 构建生产产物（输出到 dist/led-torrent.user.js）
pnpm build

# TypeScript 类型检查（同时检查 tsconfig.json 与 tsconfig.node.json）
pnpm typecheck

# ESLint 与格式检查（含 Prettier SCSS/JSON/YAML 等格式校验）
pnpm lint

# 自动修复 Lint 与格式问题
pnpm lint:fix

# 运行全部 Vitest 测试
pnpm test

# 运行测试并生成 V8 覆盖率报告
pnpm test:coverage

# 完整质量门禁（typecheck + lint + test + build）
pnpm check
```

## 目录结构

```text
led-torrent/
├── .github/
│   ├── ISSUE_TEMPLATE/         # Bug / 功能建议 / 新增站点适配 Issue 表单
│   ├── PULL_REQUEST_TEMPLATE.md
│   ├── dependabot.yml          # 每周依赖与 Actions 更新配置
│   └── workflows/              # CI（类型/Lint/测试/构建）与 semantic-release 发布
├── docs/
│   ├── architecture.md         # 分层架构、Shadow DOM 隔离与防回归约束
│   ├── api.md                  # 核心层 API、请求封装与并发控制文档
│   └── site-adapter-guide.md   # 新增 PT 站点适配器实战教程
├── dist/                       # 构建输出（led-torrent.user.js）
├── src/
│   ├── main.ts                 # 应用入口（readyState 安全启动与顶层异常捕获）
│   ├── vite-env.d.ts           # Vite 环境与 ?inline 模块类型声明
│   ├── router/                 # 精确路由（routes）、设置存储（settings-store）、流程编排（flows）
│   ├── adapters/               # 站点适配器基类与实现（common / pter / springsunday）
│   ├── core/                   # 基础设施（api / request / errors / constants / types / concurrent/）
│   ├── ui/                     # Shadow DOM 面板（types / settings / animator / panel-builder / manager）
│   ├── utils/                  # 纯工具函数与跨站存储（url / dom / format / storage）
│   └── styles/                 # Dart Sass 模块化样式（_variables / animations / components/）
├── tests/                      # Vitest + happy-dom 单元与集成测试
├── .editorconfig               # 统一编辑器编码与缩进规范
├── .nvmrc                      # 推荐 Node.js 版本
├── CHANGELOG.md                # 自动生成的版本更新日志
├── CODE_OF_CONDUCT.md          # 社区行为准则
├── CONTRIBUTING.md             # 参与贡献与提交规范
├── LICENSE                     # MIT 开源协议
├── SECURITY.md                 # 安全策略与漏洞披露指引
├── vite.config.ts              # Vite 与 vite-plugin-monkey 配置
├── vitest.config.ts            # Vitest 测试与覆盖率配置
├── tsconfig.json               # 应用与测试 TypeScript 严格配置
└── tsconfig.node.json          # Node/配置文件 TypeScript 配置
```

## 文档导航

- [架构设计说明](docs/architecture.md)
- [核心层 API 文档](docs/api.md)
- [新增 PT 站点适配器指南](docs/site-adapter-guide.md)
- [版本更新日志](CHANGELOG.md)

## 参与贡献

欢迎提交 Issue 与 Pull Request！请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 了解开发环境、提交规范（Conventional Commits）与 PR 检查清单，并遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。

## 安全策略

若发现潜在安全问题或高危漏洞，请勿在公开 Issue 中披露细节，请参考 [SECURITY.md](SECURITY.md) 通过私密通道报告。

## 开源协议

本项目基于 [MIT License](LICENSE) 协议开源。
