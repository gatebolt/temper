import { builderIn, routeStartedAt } from '../decisions/built-as.ts';
import { droppedTasks, type Progress } from '../decisions/history.ts';
import { pieceName } from '../decisions/piece-steps.ts';
import { piecesOf } from '../decisions/pieces.ts';
import { findingLine } from '../findings.ts';
import { roleAtWork } from '../parties.ts';
import { lastOfEachPage, PAGES_REWRITTEN, rewrittenInWords, rewrittenPagesIn } from '../roles/rewritten-pages.ts';
import type { DoneHandoff, Finding } from '../types.ts';

// GitHub notifies whoever is named, and closes or links the issue that is named by number or by address.
const NOTIFIES_OR_LINKS = /@(?=\w)|#(?=\d)|\bGH-(?=\d)|\/(?:issues|pull)\/(?=\d)/gi;
const LEFT_OUT = 'Taken out before it was finished, so its criteria were not checked:';
const TASKS_DONE = 'What each task did:';
const MINOR_FINDINGS = 'Minor findings:';
const LIST_ITEM = '- ';
const INVISIBLE_SPACE = '\u200B';

export function reviewRecord(progress: Progress): string {
  const { events } = progress;
  const builder = builderIn(events);
  const dropped = droppedTasks(events);
  const isBuilt = ({ task }: DoneHandoff) => task === 'card' || !dropped.has(task);
  const handoffs = events
    .slice(routeStartedAt(events) + 1)
    .flatMap((event) => (event.kind === 'round' && isBuilt(event.handoff) ? [event.handoff] : []));
  const tasksDone = handoffs
    .filter(({ role }) => role === builder)
    .map((handoff) => `- ${roleAtWork(handoff)}: ${handoff.summary}`);
  const pages = lastOfEachPage(handoffs.flatMap(rewrittenPagesIn));
  const rewritten = pages.map((page) => `- ${rewrittenInWords(page)}`);
  const minorFindings = handoffs.flatMap((handoff, at) =>
    handoff.findings
      .filter((finding) => finding.severity === 'minor' && !isSettledLater(finding, handoff, handoffs.slice(at + 1)))
      .map((finding) => `- ${roleAtWork(handoff)}: ${findingLine(finding)}`),
  );
  const leftOut = (piecesOf(progress) ?? [])
    .filter(({ state }) => state === 'left-out')
    .map((piece) => `- ${pieceName(piece)}: ${piece.criteria.join(', ')}`);
  return [
    ...(leftOut.length === 0 ? [] : [LEFT_OUT, ...leftOut, '']),
    TASKS_DONE,
    ...tasksDone,
    '',
    ...(rewritten.length === 0 ? [] : [PAGES_REWRITTEN, ...rewritten, '']),
    ...(minorFindings.length === 0 ? ['No minor findings.'] : [MINOR_FINDINGS, ...minorFindings]),
  ].join('\n');
}

// An empty section, as a card can have from the start, is none.
export function isTeamsRecord(record: string): boolean {
  return record.split('\n').includes(TASKS_DONE);
}

export function leftOpenIn(record: string): string[] {
  const lines = record.split('\n');
  return [LEFT_OUT, MINOR_FINDINGS].flatMap((heading) => listUnder(heading, lines));
}

function listUnder(heading: string, lines: readonly string[]): string[] {
  const start = lines.indexOf(heading);
  if (start === -1) return [];
  const below = lines.slice(start + 1);
  const end = below.findIndex((line) => !line.startsWith(LIST_ITEM));
  return below.slice(0, end === -1 ? below.length : end).map((line) => line.slice(LIST_ITEM.length));
}

// Settled when the role's next report says it is fixed, or lists it again itself. An id alone does not tell, as a
// role may use it again for something else.
function isSettledLater({ id }: Finding, { role, task }: DoneHandoff, later: readonly DoneHandoff[]): boolean {
  const next = later.find((handoff) => handoff.role === role && handoff.task === task);
  const answer = next?.previous.find((previous) => previous.id === id);
  if (next === undefined || answer === undefined) return false;
  return answer.status === 'fixed' || next.findings.some((finding) => finding.id === id);
}

// Takes text with its secrets out already: one with a character put into it would not be recognised.
export function inertOnGithub(text: string): string {
  return text.replace(NOTIFIES_OR_LINKS, `$&${INVISIBLE_SPACE}`);
}
