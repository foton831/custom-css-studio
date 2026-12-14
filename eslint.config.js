import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default [
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ['scripts/*.mjs'], languageOptions: { globals: { console: 'readonly', clearTimeout: 'readonly', setTimeout: 'readonly' } } },
  { files: ['tests/e2e/**'], rules: { 'no-empty-pattern': ['error', { allowObjectPatternsAsParameters: true }] } },
  {
    rules: { 'no-eval': 'error', 'no-new-func': 'error', 'no-control-regex': 'off' },
  },
]
