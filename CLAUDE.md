# LED Torrent

> 为 PT 站点提供一键领种与安全弃种功能的 TypeScript 用户脚本，零运行时依赖，基于 Shadow DOM 样式隔离与模块化分层架构。

## 文档导航

- [项目架构与防回归约束](docs/architecture.md)
- [核心层 API 文档](docs/api.md)
- [新增站点适配器指南](docs/site-adapter-guide.md)
- [参与贡献指南](CONTRIBUTING.md)
- [安全策略](SECURITY.md)

## 技术栈

- **语言**：TypeScript 6+（严格模式，`tsconfig.json` + `tsconfig.node.json`）
- **构建**：Vite 8 + `vite-plugin-monkey`（输出 `dist/led-torrent.user.js`）
- **样式**：Dart Sass 2+（`@use` 模块语法，`?inline` 注入 Shadow DOM）
- **规范**：ESLint 10 + `@antfu/eslint-config` 10（2 空格、单引号、无分号、`perfectionist/sort-imports`）+ `eslint-plugin-format`
- **测试**：Vitest 5 + `happy-dom` + `@vitest/coverage-v8`（`globals: false`）
- **包管理与 CI**：`pnpm@10.33.4` + Node.js 24；GitHub Actions（`ci.yml` + `release.yml` via `semantic-release`）

## 目录速览

```text
src/
├── main.ts                  # 启动入口
├── router/                  # routes.ts / settings-store.ts / flows.ts / index.ts
├── adapters/                # base.ts / common.ts / pter.ts / springsunday.ts
├── core/                    # api / request / errors / constants / types / concurrent/
├── ui/                      # types / settings / animator / panel-builder / manager
├── utils/                   # url / dom / format / storage
└── styles/                  # led-torrent.scss / _variables / animations / components/
```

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

## 编码与安全底线

- 2 空格缩进、单引号、无分号，`import` 按注释块分组自然升序排列；`vitest` 显式导入（`globals: false`）；无 `DOM.Iterable`（遍历 `NodeListOf` 使用 `Array.from()`）。
- 未知异常统一按 `catch (error: unknown)` 处理，配合 `isAbortError` 与 `getErrorMessage`。
- 禁止修改 `vite.config.ts` 中的用户脚本 `name` 与 `namespace`。
- 严守 `claim.php` 弃种三重保护（完整做种列表校验、ID 隔离、双重确认）与猫站同源校验；详见 [docs/architecture.md](docs/architecture.md)。
