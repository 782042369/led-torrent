[根目录](../../CLAUDE.md) > [src](../CLAUDE.md) > **styles**

# styles 模块

`src/styles/` 采用 Dart Sass 模块语法（`@use`）组织，构建时通过 `import panelStyles from '@/styles/led-torrent.scss?inline'` 内联注入 Shadow DOM，配合 `:host { all: initial }` 与全量 `lt-` 类名/动画前缀，实现与宿主 PT 站点的双向样式隔离。

## 目录结构

```text
src/styles/
├── led-torrent.scss              # 主入口（@use 汇总以下模块，单次输出去重）
├── _variables.scss               # 设计令牌（高对比度深色磨砂主题、圆角、阴影、时长、字体栈）
├── animations/
│   └── _index.scss               # lt-slide-in、lt-pulse、lt-top-bubbles、lt-bottom-bubbles
└── components/
    ├── _container.scss           # :host 隔离、面板布局、折叠态、状态点、进度条、确认卡片、响应式与减弱动效
    ├── _button.scss              # .lt-btn（主/危险/成功/错误/取消/小尺寸）、气泡伪元素、.lt-icon-btn
    └── _message-list.scss        # .lt-stats 徽章、.lt-log-section、.lt-log-notice、.lt-log-list 与语义日志项
```

## 设计规范与隔离策略

- **Shadow DOM 宿主隔离**：`:host` 设置 `all: initial`、`position: fixed`、`top: 80px; left: 20px`、`z-index: 2147483000`、`color-scheme: dark`；小屏（`<= 480px`）自适应留边距。
- **高对比度与无障碍**：深色磨砂背景配合高对比度主色/危险色/成功色按钮（满足 WCAG AA）；所有交互元素提供清晰 `:focus-visible` 轮廓；支持 `@media (prefers-reduced-motion: reduce)` 关闭/极速化动画。
- **层叠与气泡动画**：`.lt-btn` 设置 `isolation: isolate`，气泡伪元素使用 `z-index: -1` 与 `pointer-events: none` 安全绘制在按钮背景之上且不拦截点击；`lt-top-bubbles`（9 层）与 `lt-bottom-bubbles`（7 层）的 `radial-gradient` 数量与 `background-size` 严格对齐。
- **Sass 语法与格式**：统一使用 `@use` 替代已废弃的 `@import`，遵循仓库 `eslint-plugin-format`（Prettier）格式规则（执行 `pnpm run lint` 校验）。
