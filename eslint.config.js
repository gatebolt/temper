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
  {
    files: [
      'lib/team/{types,handoff,plan,models,pipeline,escalate,user-moves,qa-levels,display,decide,decide-steps,decide-session,decide-qa,pr-feedback,pause-time}.ts',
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
