/**
 * ESLint 与 Prettier 格式化配置
 */
import antfu from '@antfu/eslint-config'

export default antfu(
  {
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
  },
  // 分层架构单向依赖约束
  {
    files: ['src/utils/**/*.ts'],
    rules: {
      'ts/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '@/core',
                '@/core/*',
                '@/adapters',
                '@/adapters/*',
                '@/ui',
                '@/ui/*',
                '@/router',
                '@/router/*',
              ],
              message: 'src/utils 只能包含纯工具函数，禁止反向依赖上层模块。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/core/**/*.ts'],
    rules: {
      'ts/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '@/adapters',
                '@/adapters/*',
                '@/ui',
                '@/ui/*',
                '@/router',
                '@/router/*',
              ],
              message: 'src/core 属于基础设施层，禁止反向依赖 adapters / ui / router。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/ui/**/*.ts'],
    rules: {
      'ts/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '@/core',
                '@/core/*',
                '@/adapters',
                '@/adapters/*',
                '@/router',
                '@/router/*',
              ],
              message: 'src/ui 禁止反向依赖 core / adapters / router。',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/adapters/**/*.ts'],
    rules: {
      'ts/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/router', '@/router/*'],
              message: 'src/adapters 禁止反向依赖 router。',
            },
            {
              group: ['@/ui', '@/ui/*'],
              allowTypeImports: true,
              message: 'src/adapters 仅允许以 import type 方式引用 @/ui 契约。',
            },
          ],
        },
      ],
    },
  },
  // 运行时安全约束：禁止 HTML 字符串注入与子串路由判断
  {
    files: ['src/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'AssignmentExpression[left.property.name="innerHTML"]',
          message: '禁止赋值 innerHTML，请使用 textContent 或纯 DOM API。',
        },
        {
          selector: 'AssignmentExpression[left.property.name="outerHTML"]',
          message: '禁止赋值 outerHTML，请使用纯 DOM API。',
        },
        {
          selector: 'CallExpression[callee.property.name="insertAdjacentHTML"]',
          message: '禁止调用 insertAdjacentHTML，请使用纯 DOM API。',
        },
        {
          selector: 'CallExpression[callee.object.name="document"][callee.property.name="write"]',
          message: '禁止调用 document.write。',
        },
        {
          selector: 'CallExpression[callee.property.name="includes"][callee.object.type="MemberExpression"][callee.object.object.name="location"][callee.object.property.name="href"]',
          message: '禁止使用 location.href.includes(...) 匹配路由，请使用 URL 精确匹配。',
        },
      ],
    },
  },
)
