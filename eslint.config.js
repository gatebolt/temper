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
    files: ['lib/team/**/*.ts', 'lib/watch/**/*.ts', 'lib/watchdog/**/*.ts', 'lib/watch.ts'],
    rules: {
      'max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': ['error', { max: 60, skipBlankLines: true, skipComments: true }],
      complexity: ['error', 12],
    },
  },
  // Temporary exemptions: these moved files were only moved (TEMPER-98), not reshaped.
  {
    // removed in Task 12 (deleted): 6 violations
    files: ['lib/watch/card-run.ts'],
    rules: {
      'max-lines': 'off',
      'max-lines-per-function': 'off',
      complexity: 'off',
    },
  },
  {
    // removed in Task 17 (reshape): 3 violations
    files: ['lib/watch.ts'],
    rules: { 'max-lines-per-function': 'off', complexity: 'off' },
  },
  {
    // removed in Task 17 (reshape): 2 violations
    files: ['lib/watch/landing.ts'],
    rules: { complexity: 'off' },
  },
  {
    // removed in Task 17 (reshape): 1 violation
    files: ['lib/watch/boards.ts', 'lib/watch/follow-ups.ts', 'lib/watch/keys.ts', 'lib/watch/settings.ts'],
    rules: { complexity: 'off' },
  },
  {
    files: [
      'lib/team/{types,handoff,plan,models,pipeline,escalate,user-moves,qa-levels,display,decide,decide-steps,decide-session,decide-qa}.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['node:*'], message: 'The decision core is pure: no node: imports.' },
            { group: ['**/board.ts'], message: 'The decision core does not touch the board.' },
            { group: ['**/kaneo.ts'], message: 'The decision core does not touch Kaneo.' },
            { group: ['**/session.ts'], message: 'The decision core does not touch sessions.' },
            { group: ['**/safe-git.ts'], message: 'The decision core does not touch git.' },
            { group: ['**/land.ts'], message: 'The decision core does not land changes.' },
          ],
        },
      ],
    },
  },
);
