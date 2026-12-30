import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { noteFileText } from '../lib/team/core/note.ts';
import type { Invocation } from '../lib/team/core/types.ts';

export const SCAFFOLD_BASE = 'shared/scaffold-base.sh';
export const CASE_PART = 'scaffold-case.sh';
const NOTE_END = 'NOTE';
const SHELL_WORD = /^[\w./-]+$/;
const NOTE_NO_BOARD = 'temper-board is not reachable in this eval: the card is card.md in the working directory.';

export function scaffoldScript(evalsDir: string, caseDir: string, invocation: Invocation): string {
  return [
    '#!/usr/bin/env bash',
    `# Generated from evals/${SCAFFOLD_BASE} and ${CASE_PART}: edit those instead.`,
    'set -e',
    `ticket=${shellWord(invocation.ticket)}`,
    `slug=${shellWord(invocation.slug)}`,
    '',
    readFileSync(join(evalsDir, SCAFFOLD_BASE), 'utf8').trimEnd(),
    '',
    readFileSync(join(caseDir, CASE_PART), 'utf8').trimEnd(),
    ...noteLines(invocation),
    'git tag eval-start',
    '',
  ].join('\n');
}

function noteLines({ note, retryNotes, notePath }: Invocation): string[] {
  const noteFile = noteFileText(note, retryNotes);
  if (noteFile === null || notePath === null) return [];
  const text = `${noteFile}\n\n${NOTE_NO_BOARD}`;
  if (text.split('\n').includes(NOTE_END)) throw new Error(`the note for ${notePath} has a line ${NOTE_END}`);
  const path = shellWord(notePath);
  return [`mkdir -p ${dirname(path)}`, `cat > ${path} <<'${NOTE_END}'`, text, NOTE_END];
}

function shellWord(value: string): string {
  if (!SHELL_WORD.test(value)) throw new Error(`${value} is not a plain word the scaffold can use unquoted`);
  return value;
}
