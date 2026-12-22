# 安全策略

## 支持的版本

| 版本 | 是否接收安全修复 |
| --- | --- |
| `1.x`（最新 Release） | 是 |
| `< 1.0` | 否 |

建议始终通过 [GitHub Releases](https://github.com/782042369/led-torrent/releases) 或 `dist/led-torrent.user.js` Raw 直链保持脚本为最新版本。

## 报告安全漏洞

如果你发现了潜在的安全问题（例如跨站请求风险、XSS、权限滥用或误弃正在做种的种子），**请勿在公开 Issue 中披露漏洞细节**。

请通过以下方式私下联系维护者：

- 优先使用 GitHub 仓库的 **Security Advisories**：https://github.com/782042369/led-torrent/security/advisories/new

报告时请尽量提供：

- 受影响的脚本版本与浏览器/油猴管理器版本
- 复现步骤或最小复现 HTML/响应片段（请务必脱敏 cookie、passkey、用户 ID 等敏感信息）
- 潜在影响评估及修复建议（如有）

我们会在收到报告后尽快确认，并在验证与修复后通过新版本 Release 与更新日志说明。

## 内置安全设计

1. **最小化 `GM_*` 权限声明**：仅申请以下 5 个跨站设置所需的油猴 API，不申请 `GM_xmlhttpRequest`、`GM_cookie` 等高权限接口：
   - `GM_getValue` / `GM_setValue`
   - `GM_addValueChangeListener` / `GM_removeValueChangeListener`
   - `GM_registerMenuCommand`
2. **同源校验与安全请求**：动态提取的领种 URL（如猫站 `data-url`）在发起请求前均经过 `assertSameOriginUrl` 校验，拒绝跨源、协议相对及非 `http/https` 地址；请求使用 `credentials: 'same-origin'` 且统一校验 `response.ok`。
3. **Shadow DOM 与防 XSS**：操作面板挂载于独立 Shadow DOM 中，所有文本均通过 `textContent` 与纯 DOM API 渲染，禁止使用 `innerHTML` 拼接外部内容。
4. **高危弃种多重防护**：`claim.php` 一键弃种必须先完整拉取当前用户的做种列表；任意分页异常立即抛错中止，严格隔离 `data-claim_id` 与 `data-torrent_id`，并强制通过面板内双重确认卡片（默认聚焦「取消」）。
