import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

// ESLint v9 flat config. Formatting is left to Prettier;
// eslint-config-prettier disables any rules that would fight it.
export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      // Generated outputs anywhere in the workspace: wrapper library
      // and example builds, the WordPress plugin's bundled assets.
      'packages/*/dist/**',
      'packages/*/example/dist/**',
      'wordpress/page-pet/assets/**',
      'wordpress/dist/**',
      'dist-packs/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  prettier,
);
