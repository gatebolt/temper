import type { Refusal } from './types.ts';

const PROOF_ITEM = /^(.*?) [—–] (.*)$/;

export function readProofItem(item: string): { command: string; result: string } | Refusal {
  const match = PROOF_ITEM.exec(item.trim());
  if (!match) return { refused: `a proof item is <command> — <result>: ${item}` };
  const [command, result] = [match[1].trim(), match[2].trim()];
  if (command.includes('|')) return { refused: `a proof command may not use a pipe: ${command}` };
  return { command, result };
}

export function testFilesIn(command: string, changedFiles: readonly string[]): string[] {
  const named = new Set(command.split(/\s+/).map((token) => token.replace(/^\.\//, '')));
  return [...named].filter((token) => changedFiles.includes(token));
}
