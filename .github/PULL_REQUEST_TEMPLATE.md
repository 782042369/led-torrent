## 变更说明

<!-- 请简述本次 PR 解决的问题或新增的功能，如有对应 Issue 请使用 Closes #xxx 关联。 -->

## 变更类型

- [ ] `feat` 新功能
- [ ] `fix` Bug 修复
- [ ] `perf` 性能优化
- [ ] `refactor` 代码重构（不改变外部行为）
- [ ] `docs` 文档更新
- [ ] `test` 测试补充
- [ ] `chore` 构建/依赖/工具链调整

## 测试与验证

<!-- 说明你执行的测试命令与验证场景。 -->

- [ ] `pnpm run typecheck` 通过
- [ ] `pnpm run lint` 通过（0 errors / 0 warnings）
- [ ] `pnpm run test` 通过
- [ ] `pnpm run build` 成功构建 `dist/led-torrent.user.js`

## 安全与兼容性检查

- [ ] 未改动 `vite.config.ts` 中的用户脚本 `name` 与 `namespace`
- [ ] 若涉及 `claim.php` 弃种逻辑，保留完整做种列表校验、ID 隔离与二次确认
- [ ] 若涉及外部请求或 DOM 渲染，保持同源校验与纯文本渲染（无 `innerHTML` 拼接）
- [ ] 已同步更新相关文档（如需要）
