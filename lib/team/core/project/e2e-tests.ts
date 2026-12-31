// The tests that a QA card runs.
import type { Card } from '../../../board.ts';
import type { Refusal } from '../types.ts';
import { JOURNEY_COLUMNS, journeysOf, mayHaveJourneys, type Journey } from './journeys.ts';
import { rowOf, tableStart } from './table.ts';
import { childrenOf, qaCardsOf } from './tree.ts';

export type UnreadableTests = Refusal & { card: Card };

const ALL = 'all';

// The last QA card of a project runs those of every Epic again, before any of its own.
export function journeysToRun(qaCard: Card, cards: Card[]): Journey[] | UnreadableTests {
  const ofEpics = qaCardsOfEpicsBeside(qaCard, cards);
  const hasOwn = ofEpics.length === 0 || mayHaveJourneys(qaCard.description);
  const tests: Journey[] = [];
  for (const card of [...ofEpics, ...(hasOwn ? [qaCard] : [])]) {
    const journeys = journeysOf(card.description);
    if ('refused' in journeys) return { ...journeys, card };
    tests.push(...(card === qaCard ? journeys : journeys.map((journey) => namedAfter(card, journey))));
  }
  return tests;
}

function qaCardsOfEpicsBeside({ parentId }: Card, cards: Card[]): Card[] {
  const initiative = cards.find(({ id, type }) => id === parentId && type === 'initiative');
  if (initiative === undefined) return [];
  const epics = childrenOf(initiative, cards).filter(({ type }) => type === 'epic');
  return epics.flatMap((epic) => qaCardsOf(epic, cards)).sort((a, b) => a.number - b.number);
}

function namedAfter({ ticket }: Card, journey: Journey): Journey {
  const steps = journey.steps.map((step) => ({ ...step, id: `${ticket}.${step.id}` }));
  return { ...journey, id: `${ticket}.${journey.id}`, steps };
}

export function testsText(tests: readonly Journey[]): string {
  return `${tests.map(testText).join('\n\n')}\n`;
}

export function testText({ id, title, start, steps }: Journey): string {
  const rows = steps.map((step) => rowOf([step.id, step.do, step.expect]));
  return [`### ${id}: ${title}`, '', `Start: ${start}`, '', ...tableStart(JOURNEY_COLUMNS), ...rows].join('\n');
}

// By what QA is told of each test.
export function changedTests(started: readonly Journey[], now: readonly Journey[] | Refusal): string[] {
  if ('refused' in now) return [ALL];
  const textIn = (tests: readonly Journey[], id: string) =>
    tests
      .filter((test) => test.id === id)
      .map(testText)
      .join();
  const ids = new Set([...started, ...now].map(({ id }) => id));
  return [...ids].filter((id) => textIn(started, id) !== textIn(now, id));
}
