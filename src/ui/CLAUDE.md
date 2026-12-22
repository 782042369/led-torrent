[根目录](../../CLAUDE.md) > [src](../CLAUDE.md) > **ui**

# ui 模块

`src/ui/` 提供基于开放模式 Shadow DOM 隔离的操作面板组件，彻底避免与宿主 PT 站点样式冲突，所有文本渲染均使用 `textContent` / 纯 DOM API，杜绝 `innerHTML` XSS 风险。

## 目录结构

```text
src/ui/
├── index.ts          # 导出 ButtonAnimator、DEFAULT_MAX_LOG_ITEMS、UICreator、UIManager 及类型
├── components.ts     # UIManager、UICreator、ButtonAnimator 实现
└── types.ts          # UIStatus、LogLevel、ConfirmOptions、IUIManager、UIPanelElements
```

## 导出组件

### `UIManager`（实现 `IUIManager`）
- **构造**：`new UIManager(elements: UIPanelElements, maxLogItems = DEFAULT_MAX_LOG_ITEMS)`（默认上限 `200` 条日志）。
- **统一设置与外观偏好 (`getSettings`/`applySettings`/`onSettingsChange`、`openSettings`/`closeSettings`、`getSpeedMode`/`setSpeedMode`、`isCollapsed`/`setCollapsed`)**：支持透明度滑块（20%~100%）与快捷预设（30%/60%/100%）、悬停恢复清晰开关、跨站默认折叠开关、三档面板尺寸（`mini`/`compact`/`normal`）以及领种/弃种默认节奏；通过路由层接入词法作用域 `GM_*` 存储与多标签页监听实现跨站点实时同步，并支持从油猴扩展菜单直达。
- **状态机 (`setStatus`)**：支持 `'idle' | 'loading' | 'running' | 'cancelling' | 'success' | 'error' | 'cancelled'`，同步更新 `panel.dataset.status`、`aria-busy`、禁用态及按钮修饰类（`lt-btn--success` / `lt-btn--error`）。
- **可视化进度 (`updateProgress`)**：安全归一化分子/分母与百分比，更新进度条宽度与 `role="progressbar"` 的 ARIA 属性，支持可选 `etaSeconds` 格式化。
- **节流合批日志 (`addMessage` / `flush` / `clearMessages`)**：
  - 达到批量阈值（`30` 条）立即刷新，否则以 `50ms` 节流定时合批刷新（避免 trailing debounce 饥饿）；
  - 单批超过 `10` 条时关闭逐条入场动画提升性能；
  - 超出 `maxLogItems` 时裁剪最早日志并在 `lt-log-notice` 显示省略计数；
  - 仅在用户原本靠近底部（`<= 24px`）时自动滚动。
- **统计摘要 (`showStats`)**：单次 `DocumentFragment` 渲染 `.lt-stat-badge` 徽章列表（`role="status"`、`aria-live="polite"`）。
- **取消与面板内确认 (`setOnCancel` / `requestConfirm`)**：
  - `setOnCancel(null)` 自动隐藏「停止」按钮；
  - `requestConfirm` 替代原生 `window.confirm()`，若面板处于折叠状态则自动展开，危险操作默认聚焦「取消」，支持 `Escape` 关闭。
- **生命周期 (`destroy`)**：幂等清理定时器、挂起的确认 Promise、动画定时器与全部事件监听，并移除宿主元素。

### `UICreator`
- `createPanel()`：创建挂载 `data-led-torrent-root="true"` 的宿主 `div` 与 `open` 模式 `shadowRoot`，通过 `import panelStyles from '@/styles/led-torrent.scss?inline'` 将编译后的 CSS 写入 `<style>` 节点，并构建包含标题栏（设/清/折叠按钮）、主/停止按钮、节奏切换器、统一设置视图、进度区、确认卡片、统计摘要与日志区的完整紧凑无障碍面板。
- `createMessageItem(text, level, animated)`：构建带语义级别样式（`info` / `success` / `warning` / `error`）的日志项。

### `ButtonAnimator`
- 使用 `WeakMap<HTMLElement, number>` 追踪每个按钮的气泡动画定时器（`750ms`），连点时先取消旧定时器再强制重绘触发 keyframes；提供 `cancel(element)` 供 `destroy()` 清理。

## 测试覆盖

- `tests/ui/components.test.ts`
