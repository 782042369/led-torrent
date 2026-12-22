# 新增 PT 站点适配器开发指南

LED Torrent 通过 `BaseSiteAdapter` 抽象基类屏蔽了分页循环、`maxPages` 上限保护、`AbortSignal` 取消透传、拟人并发与 AIMD 自适应降速逻辑。新增一个站点适配只需 5 个步骤。

## 1. 补充站点常量与 API

1. 在 `src/core/constants.ts` 中（如需）添加 `API_PATHS` 或 `SITE_DOMAINS` 常量。
2. 在 `src/core/api.ts` 中新增带 `signal?: AbortSignal` 与显式 `responseType` 的强类型请求函数。
   - 若请求目标 URL 来自页面属性（例如 `data-url`），**必须**先通过 `assertSameOriginUrl(url)` 校验。
   - 保持 `credentials: 'same-origin'`，不要吞掉错误。

## 2. 创建适配器实现

在 `src/adapters/` 下新建文件（例如 `src/adapters/example.ts`），继承 `BaseSiteAdapter` 并实现 4 个抽象方法：

```typescript
/**
 * ExamplePT 站点适配器
 */

import { claimExampleTorrent, getExampleSeedingList } from '@/core'
import { hasNextPageLink, isValidNumericId } from '@/utils'

import { BaseSiteAdapter, DOMHelper } from './base'

export class ExampleSiteAdapter extends BaseSiteAdapter {
  readonly siteName = 'ExamplePT'

  protected async fetchPageData(
    page: number,
    userid: string,
    signal?: AbortSignal,
  ): Promise<string> {
    return getExampleSeedingList({ page, userid }, signal)
  }

  protected parsePageData(
    doc: Document,
    claimableSet: Set<string>,
    claimedSet: Set<string>,
  ): void {
    const buttons = Array.from(doc.querySelectorAll('button.claim-btn'))
    for (const button of buttons) {
      const torrentId = DOMHelper.getAttr(button, 'data-id').trim()
      if (!isValidNumericId(torrentId)) {
        continue
      }
      if (button.hasAttribute('data-claimed')) {
        claimedSet.add(torrentId)
      }
      else {
        claimableSet.add(torrentId)
      }
    }
  }

  protected hasNextPage(doc: Document, nextPage: number, userid: string): boolean {
    return hasNextPageLink(doc, nextPage, userid)
  }

  protected async claimOneTorrent(id: string, signal?: AbortSignal): Promise<string> {
    const result = await claimExampleTorrent(id, signal)
    return result.msg || '操作完成'
  }
}

export const exampleAdapter = new ExampleSiteAdapter()
```

然后打开 `src/adapters/index.ts`，使用显式具名导出：

```typescript
export { exampleAdapter, ExampleSiteAdapter } from './example'
```

## 3. 注册路由与 `@match`

1. 在 `src/router/routes.ts`：
   - 在 `RouteAction` 联合类型中新增动作（如 `'claimExample'`）。
   - 在 `ROUTES` 数组中新增对应 `RouteConfig`（放在通用 `userdetails.php` 路由**之前**，避免被通用规则提前命中）。
2. 在 `src/router/flows.ts` 的 `getClaimAdapter()` 中补充 `case 'claimExample': return exampleAdapter`。
3. 若站点页面路径不在现有通配规则（`userdetails.php` / `claim.php`）内，同步更新 `vite.config.ts` 的 `userscript.match` 数组。

## 4. 编写单元测试

在 `tests/adapters/adapters.test.ts` 或新建 `tests/adapters/example.test.ts` 中覆盖：

- 分页 HTML 解析（可认领 / 已认领去重、非法 ID 过滤、异常 DOM 容错）
- `hasNextPage` 边界判定
- `claimOneTorrent` 成功与失败返回处理
- 在 `tests/router/router.test.ts` 补充对应 URL 的 `matchRoute` 精确匹配与防仿冒域名用例

## 5. 执行完整校验

```bash
pnpm check
```

确保 `typecheck`、`lint`、`test` 与 `build` 全部通过后再提交 Pull Request。
