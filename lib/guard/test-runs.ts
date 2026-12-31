import { hidesItsResult, joinsCommands, NO_HIDING_SIGN } from '../team/core/own-result.ts';
import { deny } from './deny.ts';

const REASON =
  `a test command runs by itself, so that its result is recorded: run it in a call of its own. Only \`cd <folder> &&\` before it and \`2>&1\` after it may go with it, and \`<folder>\` is a plain path with no variable or ~. The command itself has ${NO_HIDING_SIGN}. To run it in the background, use run_in_background`;

export function refuseJoinedTest(call: string): void {
  if (hidesItsResult(call) || joinsCommands(call)) deny(REASON);
}
