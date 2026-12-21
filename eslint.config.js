import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'node_modules',
      'dist',
      'dist.build-*',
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
    // The watcher's code stays readable in small pieces.
    files: ['lib/watch.ts', 'lib/watch/**/*.ts', 'lib/team/**/*.ts', 'lib/watchdog/**/*.ts'],
    rules: {
      'max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': ['error', { max: 60, skipBlankLines: true, skipComments: true }],
      complexity: ['error', 12],
    },
  },
);
