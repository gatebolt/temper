import type { LoggedCommand } from './logged-commands.ts';
import type { CardType } from './types.ts';

export type Changes = {
  changedBeforeRun: readonly string[];
  differsInCommit: readonly string[];
  leftUncommitted: readonly string[];
};
// folder is where the command started: the log often says where it ended.
export type Run = Pick<LoggedCommand, 'command' | 'exit'> &
  ({ folder: string; changes: Changes } | { folder: string; problem: string } | { folder: null; problem: string });
export type Evidence = {
  runs: readonly Run[];
  skills: readonly string[];
  screenshotsNotThere: readonly string[]; // of those a QA report names
  screenshotsFromBefore: readonly string[]; // of those too, written before the round started
  testFiles: readonly string[];
  testFilesAtStart: readonly string[];
  cardType: CardType;
  mayHaveOldTests: boolean;
  worktree: string;
  whyRunsWereLost: string | null;
  whySkillsWereLost: string | null;
  withoutSecrets: (text: string) => string;
};
