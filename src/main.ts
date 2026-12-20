/*
 * @Author: yanghongxuan
 * @Date: 2023-11-01 14:46:20
 * @LastEditors: yanghongxuan
 * @LastEditTime: 2026-12-20 00:00:00
 * @Description: LED Torrent 主入口文件 - 安全启动应用（样式由 Shadow DOM 注入）
 */

import { initApp } from '@/router'

function bootstrap(): void {
  try {
    initApp()
  }
  catch (error: unknown) {
    console.error('[LED Torrent] Failed to initialize:', error)
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true })
}
else {
  bootstrap()
}
