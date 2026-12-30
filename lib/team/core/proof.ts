import { DASH, LOCATION, repoPath } from './line-format.ts';
import { commandInFolder, hidesItsResult, OWN_RESULT_WORDING } from './own-result.ts';
import { pathFrom } from './paths.ts';
import type { CommandProof, Refusal } from './types.ts';

export type BadProofItem = Refusal & { item: string };

export const PROOF_ITEM_SHAPE = '<command> — <result>';
export const LOCATION_ITEM_SHAPE = '<file>:<line> — <what>';

const PROOF_ITEM = new RegExp(`^(.*?) ${DASH} (.*)$`);
const LOCATION_ITEM = new RegExp(`^${LOCATION} ${DASH} .+$`);
const STARTS_WITH_LOCATION = new RegExp(`^${LOCATION}`);

export function readProofItem(item: string): { command: string; result: string } | BadProofItem {
  const match = PROOF_ITEM.exec(item.trim());
  if (!match) return { refused: `a proof item is ${PROOF_ITEM_SHAPE}`, item };
  const [command, result] = [match[1].trim(), match[2].trim()];
  if (hidesItsResult(command)) {
    return { refused: `a proof command must show its own result, so it is ${OWN_RESULT_WORDING}`, item: command };
  }
  return { command, result };
}

export function isLocationItem(item: string): boolean {
  return LOCATION_ITEM.test(item.trim());
}

export function startsLikeLocation(item: string): boolean {
  return STARTS_WITH_LOCATION.test(item.trim());
}

export function proofUnder(key: string, proof: readonly CommandProof[]): CommandProof[] {
  return proof.filter((item) => item.key === key);
}

export function testFilesIn(command: string, testFiles: readonly string[], worktree: string): string[] {
  const { folder, text } = commandInFolder(command, worktree);
  const paths = text.split(/\s+/).map(pathInWord);
  return testFiles.filter((file) =>
    paths.some((path) => pathFrom(folder, path) === pathFrom(worktree, file) || `/${file}`.endsWith(`/${path}`)),
  );
}

// Test runners take one test of a file as `<file>:<line>` or `<file>::<name>`.
function pathInWord(word: string): string {
  return repoPath(word.replace(/^(["'])(.*)\1$/, '$2').replace(/:.*/, ''));
}
