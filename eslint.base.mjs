// Shared ESLint flat config for the Node packages (api, shared).
// apps/web extends Next.js's own config instead.
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

/** @param {string} tsconfigRootDir */
export function nodeConfig(tsconfigRootDir) {
  return defineConfig(
    { ignores: ['dist/**', 'coverage/**', 'src/generated/**', '**/*.config.*'] },
    js.configs.recommended,
    tseslint.configs.recommendedTypeChecked,
    {
      languageOptions: {
        globals: globals.node,
        parserOptions: { projectService: true, tsconfigRootDir },
      },
      rules: {
        '@typescript-eslint/no-floating-promises': 'error',
        '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      },
    },
    {
      // Jest/supertest assertions are loosely typed; relax the "unsafe" family in tests.
      files: ['**/*.spec.ts', 'test/**/*.ts'],
      rules: {
        '@typescript-eslint/no-unsafe-assignment': 'off',
        '@typescript-eslint/no-unsafe-member-access': 'off',
        '@typescript-eslint/no-unsafe-argument': 'off',
        // expect(mock.method).toHaveBeenCalled() is a false positive for this rule.
        '@typescript-eslint/unbound-method': 'off',
      },
    },
    prettier,
  );
}
