/// <reference types="node" />
/**
 * 架构、脚本身份与安全不变量测试（将原本靠文档约束的规则转为可执行门禁）
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { BaseSiteAdapter } from '@/adapters'
import { ROUTES } from '@/router'

const ROOT_DIR = resolve(import.meta.dirname, '../..')

const REQUIRED_GRANTS = [
  'GM_getValue',
  'GM_setValue',
  'GM_addValueChangeListener',
  'GM_removeValueChangeListener',
  'GM_registerMenuCommand',
] as const

const EXPECTED_STYLE_USE_ORDER = [
  'animations',
  'components/panel',
  'components/settings',
  'components/feedback',
  'components/message-list',
  'components/button',
] as const

function readProjectFile(relativePath: string): string {
  return readFileSync(resolve(ROOT_DIR, relativePath), 'utf8')
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
}

function listTypeScriptFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of readdirSync(dir)) {
    const fullPath = resolve(dir, entry)
    const stat = statSync(fullPath)
    if (stat.isDirectory()) {
      results.push(...listTypeScriptFiles(fullPath))
    }
    else if (entry.endsWith('.ts')) {
      results.push(fullPath)
    }
  }
  return results
}

describe('architecture & security invariants', () => {
  it('preserves userscript identity, license, and minimal GM_* grants', () => {
    const viteConfig = readProjectFile('vite.config.ts')

    expect(viteConfig).toMatch(/name:\s*'一键领种、弃种'/)
    expect(viteConfig).toMatch(/namespace:\s*'方便用户一键领种、弃种'/)
    expect(viteConfig).toMatch(/license:\s*'MIT'/)

    for (const grant of REQUIRED_GRANTS) {
      expect(viteConfig, `missing grant: ${grant}`).toContain(`'${grant}'`)
    }
  })

  it('keeps zero runtime dependencies in package.json', () => {
    const pkg = JSON.parse(readProjectFile('package.json')) as {
      dependencies?: Record<string, string>
    }
    expect(Object.keys(pkg.dependencies ?? {})).toEqual([])
  })

  it('orders domain-specific routes before wildcard routes for each pathname', () => {
    const wildcardFirstSeen = new Map<string, string>()

    for (const route of ROUTES) {
      const isSpecific = Array.isArray(route.hostnames) && route.hostnames.length > 0
      for (const pathname of route.pathnames) {
        if (!isSpecific) {
          if (!wildcardFirstSeen.has(pathname)) {
            wildcardFirstSeen.set(pathname, route.name)
          }
        }
        else {
          const wildcardName = wildcardFirstSeen.get(pathname)
          expect(
            wildcardName,
            `specific route "${route.name}" for ${pathname} must appear before wildcard route "${wildcardName}"`,
          ).toBeUndefined()
        }
      }
    }
  })

  it('preserves Shadow DOM style isolation and @use cascade order', () => {
    const styleEntry = readProjectFile('src/styles/led-torrent.scss')
    const uses = Array.from(styleEntry.matchAll(/@use\s+['"]([^'"]+)['"]/g)).map(m => m[1])
    expect(uses).toEqual([...EXPECTED_STYLE_USE_ORDER])

    const panelStyle = readProjectFile('src/styles/components/_panel.scss')
    expect(panelStyle).toMatch(/:host\s*\{[\s\S]*?all:\s*initial;/)
  })

  it('probes all five GM_* APIs lexically in storage.ts', () => {
    const storageSrc = readProjectFile('src/utils/storage.ts')
    for (const api of REQUIRED_GRANTS) {
      const lexicalCheck = new RegExp(`typeof\\s+${api}\\s*===\\s*['"]function['"]`)
      expect(storageSrc, `missing lexical check for ${api}`).toMatch(lexicalCheck)
    }
  })

  it('validates dynamic PTer claimUrl with assertSameOriginUrl', () => {
    const apiSrc = readProjectFile('src/core/api.ts')
    const match = apiSrc.match(/export async function claimPterTorrent\b[\s\S]*?\n\}/)
    expect(match, 'claimPterTorrent definition not found').not.toBeNull()
    expect(match![0]).toContain('assertSameOriginUrl(')
  })

  it('forbids unsafe HTML injection, native dialogs, and substring route checks in src/', () => {
    const srcFiles = listTypeScriptFiles(resolve(ROOT_DIR, 'src'))
    expect(srcFiles.length).toBeGreaterThan(0)

    const forbiddenPatterns: ReadonlyArray<{ name: string, pattern: RegExp }> = [
      { name: 'innerHTML assignment', pattern: /\.innerHTML\s*=/ },
      { name: 'outerHTML assignment', pattern: /\.outerHTML\s*=/ },
      { name: 'insertAdjacentHTML call', pattern: /\.insertAdjacentHTML\s*\(/ },
      { name: 'document.write call', pattern: /\bdocument\.write\s*\(/ },
      { name: 'window.confirm/alert/prompt call', pattern: /\b(?:window\.)?(?:confirm|alert|prompt)\s*\(/ },
      { name: 'location.href.includes check', pattern: /location\.href\.includes\s*\(/ },
    ]

    for (const file of srcFiles) {
      const content = stripComments(readFileSync(file, 'utf8'))
      for (const { name, pattern } of forbiddenPatterns) {
        expect(content, `${file} violated rule: ${name}`).not.toMatch(pattern)
      }
    }
  })

  it('guarantees claimableIds and claimedIds are mutually exclusive in BaseSiteAdapter', async () => {
    class OverlapAdapter extends BaseSiteAdapter {
      readonly siteName = 'OverlapTest'
      protected async fetchPageData(): Promise<string> {
        return '<html></html>'
      }

      protected parsePageData(_doc: Document, claimableSet: Set<string>, claimedSet: Set<string>): void {
        claimableSet.add('101')
        claimableSet.add('102')
        claimedSet.add('102')
        claimedSet.add('103')
      }

      protected hasNextPage(): boolean {
        return false
      }

      protected async claimOneTorrent(): Promise<string> {
        return 'ok'
      }
    }

    const result = await new OverlapAdapter().loadUserTorrents('1')
    expect(result.claimableIds).toEqual(['101'])
    expect(result.claimedIds).toEqual(['102', '103'])
  })

  it('has no broken local markdown links in active root docs', () => {
    const docs = [
      'README.md',
      'CONTRIBUTING.md',
      'SECURITY.md',
      'CLAUDE.md',
    ]
    const linkPattern = /\[[^\]]+\]\(([^)#]+)(?:#[^)]*)?\)/g

    for (const relDoc of docs) {
      const fullDoc = resolve(ROOT_DIR, relDoc)
      const content = readFileSync(fullDoc, 'utf8')
      for (const match of content.matchAll(linkPattern)) {
        const target = match[1].trim()
        if (target.startsWith('http://') || target.startsWith('https://') || target.startsWith('mailto:')) {
          continue
        }
        const resolvedTarget = resolve(dirname(fullDoc), target)
        expect(existsSync(resolvedTarget), `${relDoc} has broken link: ${target}`).toBe(true)
      }
    }
  })
})
