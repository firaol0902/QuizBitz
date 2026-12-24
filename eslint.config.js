import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/', '**/coverage/'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: { globals: globals.node },
    rules: {
      // Express error handlers must declare all four parameters.
      'no-unused-vars': ['error', { args: 'none' }],
    },
  },
  {
    files: ['frontend/**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommended, reactHooks.configs.flat.recommended],
    languageOptions: { globals: globals.browser },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      // Project security rules, enforced rather than left to review.
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'Render user content as React text.',
        },
        {
          selector: 'MemberExpression[property.name=/^(innerHTML|outerHTML|insertAdjacentHTML)$/]',
          message: 'Render user content as React text.',
        },
        {
          selector: 'Identifier[name=/^(localStorage|sessionStorage)$/]',
          message: 'Web storage is banned; auth tokens live in HttpOnly cookies.',
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'Use apiRequest from src/lib/apiClient.' },
      ],
      'no-eval': 'error',
      'no-implied-eval': 'error',
    },
  },
  {
    files: ['frontend/src/lib/apiClient.ts'],
    rules: { 'no-restricted-globals': 'off' },
  },
);
