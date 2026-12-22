/**
 * 站点适配器统一具名导出
 */

export type {
  BatchExecutionOptions,
  BatchExecutionSummary,
  ISiteAdapter,
  LoadOptions,
  LoadTorrentsResult,
} from './base'
export { BaseSiteAdapter, DOMHelper } from './base'
export { commonAdapter, CommonSiteAdapter } from './common'
export { pterAdapter, PterSiteAdapter } from './pter'
export { springAdapter, SpringSiteAdapter } from './springsunday'
