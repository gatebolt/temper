import type { EventOf, Session, SessionEnd } from '../../lib/team/core/decisions/types.ts';
import { MAY_ASK } from '../../lib/team/core/may-ask.ts';
import type { CardType, Handoff } from '../../lib/team/core/types.ts';
import { shownExample } from './team-briefs.ts';
import { sentBack, sentBackForSomethingNew, withEntry, withFailedDocs, withoutFailures } from './team-example-texts.ts';
import { asks, getsStuck } from './team-scene.ts';
import { endOf, handoffOf } from './team-walk.ts';

type SessionEnded = EventOf<'session-ended'>;
export type EndingKind = 'works' | 'sends back' | 'reports' | 'asks' | 'gets stuck' | 'fails' | 'is cut off';
export type SessionEnding = { name: string; kind: EndingKind; event: SessionEnded };
type Written = { name: string; kind: EndingKind; text: string };

export const ONLY_QUESTION = 'Which one?';
const TWO_PIECES = ['3 points — Export to CSV — C1', '5 points — Quote the fields — C2'];

const WITHOUT_HANDOFF: readonly { name: string; kind: EndingKind; change: Partial<SessionEnded> }[] = [
  { name: 'crashes', kind: 'fails', change: { end: { kind: 'died', error: 'killed' }, savedCommit: 'saved1' } },
  { name: 'writes a refused handoff', kind: 'fails', change: { result: { refused: 'commit is missing' } } },
  { name: 'writes nothing', kind: 'fails', change: {} },
  { name: 'is stopped', kind: 'is cut off', change: { end: { kind: 'stopped' } } },
  { name: 'hits the usage limit', kind: 'is cut off', change: { end: { kind: 'usage-limit', resetsAt: 1 } } },
  { name: 'meets an outage', kind: 'is cut off', change: { end: { kind: 'outage' } } },
  { name: 'loses access', kind: 'is cut off', change: { end: { kind: 'no-access', error: 'logged out' } } },
];

// Each of these comes after a handoff that was written in full.
const CUT_OFF_AFTERWARDS: readonly { name: string; end: SessionEnd }[] = [
  { name: 'crashes', end: { kind: 'died', error: 'killed' } },
  { name: 'is stopped', end: { kind: 'stopped' } },
  { name: 'hits the usage limit', end: { kind: 'usage-limit', resetsAt: 1 } },
  { name: 'loses access', end: { kind: 'no-access', error: 'logged out' } },
];

// The first is the one that takes the card forward.
export function endingsOf(session: Session, cardType: CardType): [SessionEnding, ...SessionEnding[]] {
  const { text: example, facts } = shownExample(session, cardType);
  const ending = (name: string, kind: EndingKind, result: Handoff | null, change: Partial<SessionEnded> = {}) => {
    return { name, kind, event: { ...endOf(session, result), ...change } };
  };
  const written = [
    ...[...judgements(session, example), ...reports(session, example)].map(({ name, kind, text }) =>
      ending(name, kind, handoffOf(session, text, cardType, facts)),
    ),
    ...MAY_ASK[session.role].map((to) => ending(`asks the ${to}`, 'asks', asks(to, ONLY_QUESTION)(session))),
    ending('gets stuck', 'gets stuck', getsStuck(session)),
  ];
  const works = ending('works', 'works', handoffOf(session, withoutFailures(example), cardType, facts));
  return [
    works,
    ...written,
    ...[works, ...written].flatMap(cutOffAfterwards),
    ...WITHOUT_HANDOFF.map(({ name, kind, change }) => ending(name, kind, null, change)),
  ];
}

function cutOffAfterwards({ name, event }: SessionEnding): SessionEnding[] {
  return CUT_OFF_AFTERWARDS.map((cut): SessionEnding => {
    return { name: `${name} and then ${cut.name}`, kind: 'is cut off', event: { ...event, end: cut.end } };
  });
}

function judgements(session: Session, example: string): Written[] {
  const kind = 'sends back';
  if (['reviewer', 'tech-writer', 'check'].includes(session.role))
    return [
      { name: 'sends it back', kind, text: sentBack(session, example) },
      { name: 'sends it back for something new', kind, text: sentBackForSomethingNew(session, example) },
    ];
  if (session.role !== 'qa') return [];
  return [
    { name: 'fails the product', kind, text: example },
    { name: 'fails the docs', kind, text: withFailedDocs(withoutFailures(example)) },
    { name: 'fails the product and the docs', kind, text: withFailedDocs(example) },
  ];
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
