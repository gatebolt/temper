import type { LoggedCommand } from './logged-commands.ts';
import type { CardType } from './types.ts';

export type Changes = {
  changedBeforeRun: readonly string[];
  differsInCommit: readonly string[];
  leftUncommitted: readonly string[];
};
export type ChangesDuringRun = { changed: readonly string[] } | 'unknown';
// folder is where the command started: the log often says where it ended.
// duringRun is set only for a run the proof lists that ran in the background to a recorded end.
export type Run = Pick<LoggedCommand, 'command' | 'exit'> & { duringRun: ChangesDuringRun | null } & (
    { folder: string; changes: Changes } | { folder: string; problem: string } | { folder: null; problem: string }
  );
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
