import { DASH, LOCATION, repoPath } from './line-format.ts';
import { hidesItsResult } from './own-result.ts';
import type { Refusal } from './types.ts';

export const PROOF_ITEM_SHAPE = '<command> — <result>';
export const LOCATION_ITEM_SHAPE = '<file>:<line> — <what>';

const PROOF_ITEM = new RegExp(`^(.*?) ${DASH} (.*)$`);
const LOCATION_ITEM = new RegExp(`^${LOCATION} ${DASH} .+$`);
const STARTS_WITH_LOCATION = new RegExp(`^${LOCATION}`);

export function readProofItem(item: string): { command: string; result: string } | Refusal {
  const match = PROOF_ITEM.exec(item.trim());
  if (!match) return { refused: `a proof item is ${PROOF_ITEM_SHAPE}: ${item}` };
  const [command, result] = [match[1].trim(), match[2].trim()];
  if (hidesItsResult(command)) {
    return {
      refused: `a proof command must show its own result, so it is written with no backtick, pipe, ;, ||, &, ! or line break: ${command}`,
    };
  }
  return { command, result };
}

export function isLocationItem(item: string): boolean {
  return LOCATION_ITEM.test(item.trim());
}

export function startsLikeLocation(item: string): boolean {
  return STARTS_WITH_LOCATION.test(item.trim());
}

export function testFilesIn(command: string, changedFiles: readonly string[]): string[] {
  const named = new Set(command.split(/\s+/).map(repoPath));
  return [...named].filter((token) => changedFiles.includes(token));
}
