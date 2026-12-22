/*
 * @Description: URL / 格式化 / DOM 纯工具函数单元测试
 */

import { describe, expect, it } from 'vitest'

import { checkForNextPage } from '@/utils/dom'
import { escapeHtml, formatStatsEntries, getLedMsg } from '@/utils/format'
import { getvl, hasNextPageLink, isValidNumericId } from '@/utils/url'

function createDoc(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html')
}

describe('getvl', () => {
  it('解析标准参数、缺失参数与 URL 编码参数', () => {
    const search = '?id=42&name=%E4%B8%AD%E6%96%87+test&empty='
    expect(getvl('id', search)).toBe('42')
    expect(getvl('name', search)).toBe('中文 test')
    expect(getvl('empty', search)).toBe('')
    expect(getvl('missing', search)).toBe('')
  })

  it.each([
    'toString',
    'constructor',
    '__proto__',
    'hasOwnProperty',
  ])(
    '对原型链属性名 %s 安全返回空串',
    (key) => {
      expect(getvl(key, '?id=1')).toBe('')
    },
  )
})

describe('isValidNumericId', () => {
  it('接受纯正整数字符串', () => {
    expect(isValidNumericId('0')).toBe(true)
    expect(isValidNumericId('123456')).toBe(true)
  })

  it.each([
    '',
    '-1',
    '12a',
    'abc',
    ' 12',
    '12 ',
    '1.5',
    '1 2',
  ])(
    '拒绝非法 ID (%s)',
    (value) => {
      expect(isValidNumericId(value)).toBe(false)
    },
  )
})

describe('hasNextPageLink', () => {
  it('精确命中下一页，且不受参数顺序影响', () => {
    const doc = createDoc(`
      <a href="/claim.php?uid=10&amp;page=2">下一页</a>
    `)
    expect(hasNextPageLink(doc, { page: 2, uid: '10' })).toBe(true)
  })

  it('回归测试：寻找 page=1 时绝不误匹配 ?page=10', () => {
    const doc = createDoc(`
      <a href="/claim.php?page=10&amp;uid=10">第11页</a>
      <a href="/claim.php?page=11&amp;uid=10">第12页</a>
    `)
    expect(hasNextPageLink(doc, { page: 1, uid: '10' })).toBe(false)
  })

  it('支持 pathnameIncludes 过滤路径', () => {
    const doc = createDoc(`
      <a href="/other.php?page=2&amp;uid=10">无关链接</a>
    `)
    expect(hasNextPageLink(doc, { page: 2, uid: '10' }, 'claim.php')).toBe(false)
    expect(hasNextPageLink(doc, { page: 2, uid: '10' }, 'other.php')).toBe(true)
  })

  it('忽略空 href、危险协议与非法 URL', () => {
    const doc = createDoc(`
      <a href="">empty</a>
      <a href="javascript:void(0)">js</a>
      <a href="http://[invalid">bad</a>
      <a href="/claim.php?page=2">valid</a>
    `)
    expect(hasNextPageLink(doc, { page: 2 })).toBe(true)
    expect(hasNextPageLink(doc, { page: 3 })).toBe(false)
  })

  it('expectedParams 为空对象时返回 false', () => {
    const doc = createDoc('<a href="/claim.php?page=1">1</a>')
    expect(hasNextPageLink(doc, {})).toBe(false)
  })
})

describe('format utils', () => {
  it('escapeHtml 转义全部 HTML 特殊字符', () => {
    expect(escapeHtml(`<script>alert("x" & 'y')</script>`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;',
    )
  })

  it('formatStatsEntries 输出纯文本行数组', () => {
    expect(formatStatsEntries({ 成功: 3, 失败: 1 })).toEqual(['成功: 3', '失败: 1'])
  })

  it('getLedMsg 安全转义 <script> 与 <img onerror=...>', () => {
    const html = getLedMsg({
      '<script>alert(1)</script>': 2,
      '<img src=x onerror=alert(1)>': 5,
    })

    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;: 2')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;: 5')
  })
})

describe('checkForNextPage', () => {
  it('正常命中选择器返回 true，未命中返回 false', () => {
    const doc = createDoc('<a class="next-page" href="?page=2">Next</a>')
    expect(checkForNextPage(doc, 'a.next-page')).toBe(true)
    expect(checkForNextPage(doc, 'a.missing')).toBe(false)
  })

  it('非法 CSS 选择器不抛异常并返回 false', () => {
    const doc = createDoc('<div></div>')
    expect(() => checkForNextPage(doc, 'a[href=')).not.toThrow()
    expect(checkForNextPage(doc, 'a[href=')).toBe(false)
  })
})
