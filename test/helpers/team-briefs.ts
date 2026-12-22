import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Session } from '../../lib/team/core/decisions/types.ts';
import { noteText } from '../../lib/team/core/note.ts';
import { ROLE_SPECS } from '../../lib/team/core/role-table.ts';
import { startMessage } from '../../lib/team/core/start-message.ts';
import type { CardType, Invocation, NoteFile, RoleSpec } from '../../lib/team/core/types.ts';

export const BRIEFS = new URL('../../lib/team/briefs/', import.meta.url);
export const SHARED = 'shared';

type Example = RoleSpec['examples'][number];

const texts = new Map<string, string>();

export function brief(name: string): string {
  const text = texts.get(name) ?? readFileSync(new URL(`${name}.md`, BRIEFS), 'utf8');
  texts.set(name, text);
  return text;
}

export function messageOf(session: Session, cardType: CardType): string {
  return startMessage({ shared: brief(SHARED), role: brief(session.role) }, invocationOf(session, cardType));
}

export function shownExample(session: Session, cardType: CardType): Example {
  const message = messageOf(session, cardType);
  const shown = ROLE_SPECS[session.role].examples.find(({ text }) => message.includes(text.trimEnd()));
  assert.ok(shown !== undefined, `the ${session.role} is shown no example`);
  return shown;
}

function invocationOf(session: Session, cardType: CardType): Invocation {
  const { task, round, sessionId } = session;
  return {
    ...roleAndRange(session),
    ...noteFileOf(session),
    ticket: 'KAN-12',
    slug: 'export-csv',
    task,
    round,
    sessionId,
    base: 'main',
    cardType,
    gates: ['pnpm typecheck', 'pnpm lint', 'pnpm test'],
  };
}

function roleAndRange({ role, reviewRange }: Session) {
  if (role !== 'reviewer') {
    assert.equal(reviewRange, null, `the ${role} is given a range to review`);
    return { role, reviewRange };
  }
  assert.ok(reviewRange !== null, 'the Reviewer is given no range');
  return { role, reviewRange };
}

function noteFileOf({ note, restarts }: Session): NoteFile {
  if (note === null && restarts.length === 0) return { note, restarts: [], notePath: null };
  assert.notEqual(noteText(note, restarts).trim(), '', 'the note file is empty');
  return { note, restarts, notePath: '.scratch/export-csv/notes/1.md' };
}
