# 参与贡献指南

感谢你关注并为 **LED Torrent** 贡献代码、文档或问题反馈！在提交 Issue 或 Pull Request 前，请先阅读本指南。

## 开发环境要求

- **Node.js**：推荐 Node.js `24` 最新版本（仓库根目录已提供 `.nvmrc`），最低支持 `>=24.0.0`
- **包管理器**：`pnpm@10.33.4`（仓库使用 `packageManager` 声明，推荐通过 Corepack 启用）
- **浏览器测试环境**：Chrome / Edge / Firefox + Tampermonkey 或 Violentmonkey

## 快速开始

```bash
# 1. Fork 并克隆仓库
git clone https://github.com/<your-username>/led-torrent.git
cd led-torrent

# 2. 安装依赖
pnpm install

# 3. 启动开发模式（Vite 监听并热构建用户脚本）
pnpm dev
```

## 常用命令与质量门禁

在提交 PR 前，请务必确保完整质量门禁通过：

```bash
pnpm typecheck      # TypeScript 严格类型检查（应用 + 构建配置）
pnpm lint           # ESLint 与 Prettier 格式检查（目标 0 errors / 0 warnings）
pnpm lint:fix       # 自动修复可修复的 Lint 与格式问题
pnpm test           # 运行全部 Vitest 单元与集成测试
pnpm test:coverage  # 生成 V8 代码覆盖率报告
pnpm build          # 构建 dist/led-torrent.user.js
pnpm check          # 依次执行 typecheck + lint + test + build
```

## 提交信息规范（Conventional Commits）

仓库使用 `semantic-release` 自动发布版本与生成 `CHANGELOG.md`，提交信息请遵循以下格式：

```text
<type>(<scope>): <subject>
```

| `type` | 说明 | 是否触发自动发版 |
| --- | --- | --- |
| `feat` | 新功能（如新增站点适配器、新交互） | 是（minor） |
| `fix` | Bug 修复 | 是（patch） |
| `perf` | 性能优化 | 是（patch） |
| `refactor` | 代码重构（不改变外部行为） | 是（patch） |
| `docs` | 仅文档变更 | 否 |
| `test` | 新增或修改测试 | 否 |
| `style` | 仅代码风格/格式调整 | 否 |
| `chore` | 构建、依赖、工具链或仓库配置变更 | 否 |

示例：

- `feat(adapters): add support for example pt site`
- `fix(ui): restore focus after closing confirm dialog`
- `docs: clarify site adapter testing instructions`

## 新增 PT 站点适配器

如果你希望为新的 PT 站点添加一键领种/弃种支持，请参考现有实现与可执行约束：

- 继承 `src/adapters/base.ts` 的 `BaseSiteAdapter` 并在 `src/adapters/index.ts` 具名导出
- 在 `src/router/routes.ts` 将专站路由放在通配路由之前，并在 `src/router/flows.ts` 的 `CLAIM_ADAPTERS` 中注册（TypeScript 编译期检查穷尽性）
- 参考 [src/adapters/springsunday.ts](src/adapters/springsunday.ts) 与 [src/adapters/pter.ts](src/adapters/pter.ts)，并确保 [tests/invariants/architecture.test.ts](tests/invariants/architecture.test.ts) 通过

## Pull Request 流程

1. 基于最新 `main` 分支创建功能分支（如 `feat/add-example-site` 或 `fix/claim-parse`）。
2. 保持 PR 范围聚焦，避免无关改动；若涉及用户脚本元信息，**请勿更改 `vite.config.ts` 中的 `name` 与 `namespace`**，以免老用户更新时产生重复安装。
3. 为新增或修复的逻辑补充对应的 Vitest 测试（位于 `tests/`）。
4. 运行 `pnpm check` 并确认全部通过；不要手动修改版本号或 `CHANGELOG.md`（由 CI 自动发布维护）。
5. 填写 PR 模板中的变更说明与检查清单，等待 CI 与审查通过。

## 行为准则

所有参与者请遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。如发现安全漏洞，请勿公开提交 Issue，请参考 [SECURITY.md](SECURITY.md)。
