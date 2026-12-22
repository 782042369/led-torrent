/**
 * Vite 与 vite-plugin-monkey 构建配置
 */
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import monkey from 'vite-plugin-monkey'

import pkg from './package.json' with { type: 'json' }

const INLINE_ICON = 'data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 64 64%27%3E%3Crect width=%2764%27 height=%2764%27 rx=%2714%27 fill=%27%23ff0081%27/%3E%3Cpath d=%27M32 14v24m0 0-10-10m10 10 10-10M18 48h28%27 stroke=%27%23fff%27 stroke-width=%275%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27 fill=%27none%27/%3E%3C/svg%3E'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    monkey({
      entry: 'src/main.ts',
      userscript: {
        icon: INLINE_ICON,
        namespace: '方便用户一键领种、弃种',
        match: [
          '*://*/userdetails.php*',
          '*://*/claim.php*',
          '*://pterclub.net/getusertorrentlist.php*',
          '*://pterclub.com/getusertorrentlist.php*',
        ],
        version: pkg.version,
        name: '一键领种、弃种',
        author: 'waibuzheng',
        license: 'MIT',
        homepageURL: 'https://github.com/782042369/led-torrent',
        supportURL: 'https://github.com/782042369/led-torrent/issues',
        downloadURL: 'https://github.com/782042369/led-torrent/raw/main/dist/led-torrent.user.js',
        updateURL: 'https://github.com/782042369/led-torrent/raw/main/dist/led-torrent.user.js',
        grant: [
          'GM_getValue',
          'GM_setValue',
          'GM_addValueChangeListener',
          'GM_removeValueChangeListener',
          'GM_registerMenuCommand',
        ],
        description:
          '努力支持多个站点一键领种、一键放弃本人没在做种的种子（慎用、测试可用）',
      },
      build: {
        externalGlobals: {},
      },
    }),
  ],
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, 'src'),
    },
  },
})
