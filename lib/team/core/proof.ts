import { DASH, repoPath } from './line-parts.ts';
import type { Refusal } from './types.ts';

const PROOF_ITEM = new RegExp(`^(.*?) ${DASH} (.*)$`);
const LOCATION_ITEM = new RegExp(`^[^\\s:]+:\\d+ ${DASH} .+$`);
const STARTS_WITH_LOCATION = /^[^\s:]+:\d+/;

export function readProofItem(item: string): { command: string; result: string } | Refusal {
  const match = PROOF_ITEM.exec(item.trim());
  if (!match) return { refused: `a proof item is <command> — <result>: ${item}` };
  const [command, result] = [match[1].trim(), match[2].trim()];
  if (command.includes('`')) return { refused: `a proof command is written bare, without backticks: ${command}` };
  if (command.includes('|')) return { refused: `a proof command may not use a pipe: ${command}` };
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
