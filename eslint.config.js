/**
 * ESLint 与 Prettier 格式化配置
 */
import antfu from '@antfu/eslint-config'

export default antfu({
  typescript: true,
  stylistic: {
    indent: 2, // 缩进
    semi: false, // 语句分号
    quotes: 'single', // 单引号
  },
  rules: {
    // 代码风格 相关规则
    'perfectionist/sort-imports': [
      'error',
      {
        partitionByComment: true,
        type: 'natural',
        order: 'asc',
      },
    ],
    'node/prefer-global/process': 'off',
    'no-alert': 'off',
  },
  ignores: [
    '**/node_modules/**',
    'pnpm-lock.yaml',
    'dist',
    '**/*.md',
    '.claude/**',
    '.omc/**',
  ],
  formatters: true,
})
