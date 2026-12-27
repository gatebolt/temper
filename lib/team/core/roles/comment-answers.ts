import { itemsOf } from '../handoff-lines.ts';
import { DASH } from '../line-format.ts';
import type { CommentAnswer, DoneHandoff, KeyRule, Note } from '../types.ts';

const KINDS: readonly CommentAnswer['kind'][] = ['change', 'no change', 'unclear'];
const EITHER_KIND = KINDS.join('|');
const ANSWER_ITEM = new RegExp(`^P([1-9]\\d*) ${DASH} (${EITHER_KIND}) ${DASH} (.+)$`);

export const COMMENTS: KeyRule = {
  key: 'comments',
  shape: 'list',
  required: true,
  itemFormat: { shape: `<id> — ${EITHER_KIND} — <one sentence>`, pattern: ANSWER_ITEM },
};

export function commentAnswerItem({ n, kind, words }: CommentAnswer): string {
  return `P${n} — ${kind} — ${words}`;
}

export function commentAnswersIn({ fields }: DoneHandoff): CommentAnswer[] {
  return itemsOf(fields[COMMENTS.key]).flatMap(readAnswer);
}

export function commentAnswersProblem(handoff: DoneHandoff, note: Note | null): string | null {
  if (note?.reason !== 'changes-requested') return null;
  const asked = note.comments.map(({ n }) => n);
  const answered = commentAnswersIn(handoff).map(({ n }) => n);
  const stranger = answered.find((n) => !asked.includes(n));
  if (stranger !== undefined) return `${COMMENTS.key}: P${stranger} is not in the note`;
  const repeated = answered.find((n, index) => answered.indexOf(n) !== index);
  if (repeated !== undefined) return `${COMMENTS.key}: P${repeated} is answered twice`;
  const unanswered = asked.find((n) => !answered.includes(n));
  return unanswered === undefined ? null : `${COMMENTS.key}: P${unanswered} has no answer`;
}

function readAnswer(item: string): CommentAnswer[] {
  const [, n, writtenKind, words] = ANSWER_ITEM.exec(item) ?? [];
  const kind = KINDS.find((known) => known === writtenKind);
  return kind === undefined ? [] : [{ n: Number(n), kind, words }];
}
