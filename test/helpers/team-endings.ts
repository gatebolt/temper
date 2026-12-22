import type { EventOf, Session } from '../../lib/team/core/decisions/types.ts';
import { findingLine, FINDINGS_KEY, NO_FINDINGS, PREVIOUS_KEY } from '../../lib/team/core/findings.ts';
import { MAY_ASK } from '../../lib/team/core/may-ask.ts';
import type { CardType, Handoff } from '../../lib/team/core/types.ts';
import { shownExample } from './team-briefs.ts';
import { C1, DOCS_FAILED, W1 } from './team-cards.ts';
import { asks, getsStuck } from './team-scene.ts';
import { endOf, handoffOf } from './team-walk.ts';

type SessionEnded = EventOf<'session-ended'>;
export type EndingKind = 'works' | 'sends back' | 'reports' | 'asks' | 'gets stuck' | 'fails' | 'is cut off';
export type SessionEnding = { name: string; kind: EndingKind; event: SessionEnded };
type Written = { name: string; kind: EndingKind; text: string };

export const TWO_PIECES = ['3 points — Export to CSV — C1', '5 points — Quote the fields — C2'];

const WITHOUT_HANDOFF: readonly { name: string; kind: EndingKind; change: Partial<SessionEnded> }[] = [
  { name: 'crashes', kind: 'fails', change: { end: { kind: 'died', error: 'killed' }, savedCommit: 'saved1' } },
  { name: 'writes a refused handoff', kind: 'fails', change: { result: { refused: 'commit is missing' } } },
  { name: 'writes nothing', kind: 'fails', change: {} },
  { name: 'is stopped', kind: 'is cut off', change: { end: { kind: 'stopped' } } },
  { name: 'hits the usage limit', kind: 'is cut off', change: { end: { kind: 'usage-limit', resetsAt: 1 } } },
  { name: 'meets an outage', kind: 'is cut off', change: { end: { kind: 'outage' } } },
  { name: 'loses access', kind: 'is cut off', change: { end: { kind: 'no-access', error: 'logged out' } } },
];

// The first is the one that takes the card forward.
export function endingsOf(session: Session, cardType: CardType): [SessionEnding, ...SessionEnding[]] {
  const { text: example, facts } = shownExample(session, cardType);
  const ending = (name: string, kind: EndingKind, result: Handoff | null, change: Partial<SessionEnded> = {}) => {
    return { name, kind, event: { ...endOf(session, result), ...change } };
  };
  const works = handoffOf(session, cleaned(example), cardType, facts);
  return [
    ending('works', 'works', works),
    ending('works and then crashes', 'works', works, { end: { kind: 'died', error: 'killed' } }),
    ending('works and then hits the usage limit', 'works', works, { end: { kind: 'usage-limit', resetsAt: 1 } }),
    ...[...judgements(session, example), ...reports(session, example)].map(({ name, kind, text }) =>
      ending(name, kind, handoffOf(session, text, cardType, facts)),
    ),
    ...MAY_ASK[session.role].map((to) => ending(`asks the ${to}`, 'asks', asks(to, 'Which one?')(session))),
    ending('gets stuck', 'gets stuck', getsStuck(session)),
    ...WITHOUT_HANDOFF.map(({ name, kind, change }) => ending(name, kind, null, change)),
  ];
}

function cleaned(example: string): string {
  const passed = example
    .replace('verdict: blocking', 'verdict: clean')
    .replace('result: fail', 'result: pass')
    .replace(/^- (C\d+) fail .*$/gm, '- $1 pass — it works')
    .replace(/^screenshots:\n(?:- .*\n)+/m, 'screenshots: none\n');
  return passed.includes('\n- blocking: ') ? withEntry(passed, FINDINGS_KEY, NO_FINDINGS) : passed;
}

function judgements(session: Session, example: string): Written[] {
  const kind = 'sends back';
  if (['reviewer', 'tech-writer', 'check'].includes(session.role))
    return [{ name: 'sends it back', kind, text: sentBack(session, example) }];
  if (session.role !== 'qa') return [];
  const docsFail = withEntry(cleaned(example), 'docs', DOCS_FAILED).replace('result: pass', 'result: fail');
  return [
    { name: 'fails the product', kind, text: example },
    { name: 'fails the docs', kind, text: docsFail },
    { name: 'fails the product and the docs', kind, text: withEntry(example, 'docs', DOCS_FAILED) },
  ];
}

// Every finding of the note is still there, so a card that is sent back like this never converges.
function sentBack({ role, note }: Session, example: string): string {
  const noted = note !== null && 'findings' in note ? note.findings : [];
  if (noted.length === 0 && example.includes('\n- blocking: ')) return example;
  const isOwn = note?.from === role;
  const findings = isOwn && noted.length > 0 ? noted : [role === 'check' ? C1 : W1];
  const judged = withEntry(example, FINDINGS_KEY, findings.map(findingLine)).replace(
    'verdict: clean',
    role === 'check' ? 'verdict: blocking\nask: architect' : 'verdict: blocking',
  );
  const answers = noted.map(({ id, text }) => `${id} still — ${text}`);
  return answers.length === 0 ? judged : withEntry(judged, PREVIOUS_KEY, answers);
}

function reports({ role, note }: Session, example: string): Written[] {
  const kind = 'reports';
  if (role === 'tech-lead') {
    const unplanned = example.replace(/^(?:points|plan|tasks): .*\n/gm, '');
    const text = withEntry(withEntry(unplanned, 'points', '8'), 'split', TWO_PIECES);
    return [{ name: 'splits the card', kind: 'works', text }];
  }
  if (role !== 'investigator') return [];
  switch (note?.reason) {
    case 'root-cause':
      return [
        { name: 'finds that the structure changes', kind: 'works', text: withEntry(example, 'structure', 'yes') },
      ];
    case 'quiet-session':
      return [
        { name: 'sees progress', kind: 'works', text: withEntry(example, 'progress', 'yes') },
        { name: 'sees it is stuck', kind, text: example.replace('look: working\nprogress: no', 'look: stuck') },
      ];
    default:
      return investigations(example);
  }
}

function investigations(example: string): Written[] {
  const kind = 'reports';
  const broken = withEntry(example, 'path', 'A');
  const undecided = withEntry(example, 'path', 'C');
  return [
    { name: 'finds a broken tool', kind, text: withEntry(broken, 'affects', 'this card') },
    { name: 'finds a tool broken for every card', kind, text: withEntry(broken, 'affects', 'every card') },
    { name: 'needs the Architect to decide', kind, text: withEntry(undecided, 'ask', 'architect') },
    { name: 'needs the Tech lead to decide', kind, text: withEntry(undecided, 'ask', 'tech-lead') },
  ];
}

function withEntry(text: string, key: string, value: string | readonly string[]): string {
  const entry =
    typeof value === 'string' ? `${key}: ${value}\n` : `${key}:\n${value.map((item) => `- ${item}\n`).join('')}`;
  const written = new RegExp(`^${key}:.*\\n(?:- .*\\n)*`, 'm');
  return written.test(text) ? text.replace(written, entry) : text.replace(/^done$/m, `${entry}done`);
}
