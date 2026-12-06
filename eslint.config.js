import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

// Core ESLint does not see JSX tags (<Icon />) as variable references. Without these rules a
// component used only as a tag looks unused, and a tag whose variable is missing is not reported.
const findVariable = (scope, name) => {
  for (let s = scope; s; s = s.upper) {
    if (s.set.has(name)) return s.set.get(name)
  }
  return null
}
const jsxRootName = (nameNode) => {
  let n = nameNode
  while (n.type === 'JSXMemberExpression') n = n.object
  return n.type === 'JSXIdentifier' ? n.name : null
}
const isComponentName = (name) => /^[A-Z]/.test(name) || name.includes('.')
const localJsx = {
  rules: {
    'jsx-uses-vars': {
      meta: { type: 'problem' },
      create(context) {
        return {
          JSXOpeningElement(node) {
            const name = jsxRootName(node.name)
            if (name && (node.name.type === 'JSXMemberExpression' || isComponentName(name))) {
              context.sourceCode.markVariableAsUsed(name, node)
            }
          },
        }
      },
    },
    'jsx-no-undef': {
      meta: { type: 'problem', messages: { undef: "'{{name}}' is not defined (used as a JSX tag)." } },
      create(context) {
        return {
          JSXOpeningElement(node) {
            const name = jsxRootName(node.name)
            if (!name || !(node.name.type === 'JSXMemberExpression' || isComponentName(name))) return
            if (!findVariable(context.sourceCode.getScope(node), name)) {
              context.report({ node: node.name, messageId: 'undef', data: { name } })
            }
          },
        }
      },
    },
  },
}

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{js,jsx}'],
    plugins: { 'local-jsx': localJsx },
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    rules: {
      'local-jsx/jsx-uses-vars': 'error',
      'local-jsx/jsx-no-undef': 'error',
      'no-unused-vars': ['warn', {
        varsIgnorePattern: '^[A-Z_]',
        argsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_',
      }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-constant-binary-expression': 'warn',
      'no-useless-escape': 'warn',
      'react-hooks/immutability': 'off',
      'react-hooks/preserve-manual-memoization': 'off',
      'react-hooks/refs': 'off',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/use-memo': 'off',
      'react-refresh/only-export-components': 'off',
    },
  },
  {
    files: ['**/*.{test,spec}.{js,jsx}', 'src/test/**/*.{js,jsx}'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.vitest,
      },
    },
  },
  {
    files: ['vite.config.js', 'eslint.config.js'],
    languageOptions: {
      globals: globals.node,
    },
  },
])
