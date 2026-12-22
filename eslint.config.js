import { builtinModules } from 'node:module';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'node_modules',
      'dist',
      'dist.build-*',
      'console/.sdk',
      'console/dist',
      '.claude/worktrees',
      '.scratch',
      '.superpowers',
      '**/*.mjs',
      '**/*.cjs',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    // lib/team and lib/watchdog are capped before their first file lands.
    files: ['lib/watch.ts', 'lib/watch/**/*.ts', 'lib/team/**/*.ts', 'lib/watchdog/**/*.ts'],
    rules: {
      'max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': ['error', { max: 60, skipBlankLines: true, skipComments: true }],
      complexity: ['error', 12],
    },
  },
  {
    // The team's decisions are pure: state in, decision out, so they are tested without processes.
    files: ['lib/team/core/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: `^(node:|(${builtinModules.join('|')})(/|$))`,
              message: 'the pure core does no I/O: Node built-ins belong in lib/team.',
            },
            {
              regex: '^\\.\\./.*/(board|kaneo|kaneo-auth|session|safe-git)\\.ts$|^\\.\\./.*githost/',
              message: 'the pure core does no I/O: Kaneo, sessions and git belong in lib/team.',
              allowTypeImports: true,
            },
          ],
        },
      ],
    },
  },
);
