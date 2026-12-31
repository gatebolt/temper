import type { PieceState } from '../decisions/pieces.ts';
import { asPlainText } from '../markdown.ts';
import { withLooksOf } from './investigations.ts';
import { newStory, type CardStory, type Details, type DetailsOfSubTicket, type StoryOfSubTickets } from './story.ts';

const DETAILS = [
  'steps',
  'notes',
  'reports',
  'investigations',
  'fullMemory',
  'testRuns',
] as const satisfies (keyof Details)[];
const NO_DETAILS: DetailsOfSubTicket = {
  steps: [],
  notes: [],
  reports: [],
  investigations: [],
  fullMemory: [],
  testRuns: [],
  isBehind: false,
  isOnParent: false,
};
const STATE_IN_WORDS: Record<PieceState, string> = {
  waiting: 'not built yet',
  'being-built': 'being built',
  done: 'built',
  held: 'on hold, as you moved it',
  'left-out': 'taken out by you',
};

// From here on, what the role at work does goes to this sub-ticket. Null: to the card itself.
export function roleWorksOn({ subTickets }: CardStory, ticket: string | null): Pick<CardStory, 'subTickets'> {
  if (subTickets === undefined && ticket === null) return {};
  const details = subTickets?.details ?? {};
  const withTicket = ticket === null || ticket in details ? details : { ...details, [ticket]: NO_DETAILS };
  return { subTickets: { roleOn: ticket, details: withTicket } };
}

// What the card or sub-ticket of the role at work has so far.
export function storyOfRole(story: CardStory): CardStory {
  const held = detailsOfRole(story.subTickets);
  return held === null ? story : { ...story, ...detailsIn(held) };
}

// Makes a change of the card's story, of which the details go to the sub-ticket of the role at work.
export function whereRoleWorks(
  story: CardStory,
  change: (before: CardStory) => Partial<CardStory>,
): Partial<CardStory> {
  const { subTickets } = story;
  const changes = change(storyOfRole(story));
  const ticket = subTickets?.roleOn ?? null;
  if (subTickets === undefined || ticket === null) return changes;
  const held = subTickets.details[ticket];
  const {
    steps = held.steps,
    notes = held.notes,
    reports = held.reports,
    investigations = held.investigations,
    fullMemory = held.fullMemory,
    testRuns = held.testRuns,
    ...ofCard
  } = changes;
  const details: Details = { steps, notes, reports, investigations, fullMemory, testRuns };
  if (DETAILS.every((key) => details[key] === held[key])) return ofCard;
  const newest = { ...held, ...details, isBehind: true };
  return { ...ofCard, subTickets: { ...subTickets, details: { ...subTickets.details, [ticket]: newest } } };
}

// Null when its label goes on the card itself.
export function subTicketOfRole({ subTickets }: CardStory): string | null {
  return detailsOfRole(subTickets)?.isOnParent === false ? (subTickets?.roleOn ?? null) : null;
}

export function subTicketsBehind({ subTickets }: CardStory): string[] {
  return Object.entries(subTickets?.details ?? {})
    .filter(([, { isBehind, isOnParent }]) => isBehind && !isOnParent)
    .map(([ticket]) => ticket);
}

export function withSubTicket(story: CardStory, ticket: string, now: Partial<DetailsOfSubTicket>): CardStory {
  const { subTickets } = story;
  if (subTickets === undefined) return story;
  const details = { ...subTickets.details, [ticket]: { ...subTickets.details[ticket], ...now } };
  return { ...story, subTickets: { ...subTickets, details } };
}

// A sub-ticket saved before temper had one of its details has nothing in that one.
export function withEveryDetail({ roleOn, details }: StoryOfSubTickets): StoryOfSubTickets {
  const complete = Object.entries(details).map(([ticket, saved]) => [ticket, { ...NO_DETAILS, ...saved }]);
  return { roleOn, details: Object.fromEntries(complete) };
}

export function storyOnSubTicket(parent: string, { startedAt, subTickets }: CardStory, ticket: string): CardStory {
  const now = `${parent} says what happens now. Answer and comment there, as temper reads nothing that you write here`;
  return {
    ...newStory(startedAt),
    ...detailsIn(subTickets?.details[ticket] ?? NO_DETAILS),
    now,
    next: `see ${parent}`,
  };
}

// Each step that ended a session of a sub-ticket is on its parent too, so the cost there is the sum.
export function storyOnParent(parent: string, story: CardStory): CardStory {
  const all = Object.entries(story.subTickets?.details ?? {});
  if (all.length === 0) return story;
  const moved = all.map(([, details]) => details).filter(({ isOnParent }) => isOnParent);
  const steps = all.flatMap(([ticket, details]) =>
    details.steps
      .filter(({ cost }) => cost !== 'none' || details.isOnParent)
      .map((step) => ({ ...step, text: `${ticket}: ${step.text}` })),
  );
  return {
    ...story,
    steps: inOrder([story.steps, steps]),
    notes: inOrder([story.notes, ...moved.map(({ notes }) => notes)]),
    reports: inOrder([story.reports, ...moved.map(({ reports }) => reports)]),
    investigations: moved.reduce((looks, one) => withLooksOf(parent, looks, one.investigations), story.investigations),
    fullMemory: inOrder([story.fullMemory, ...moved.map(({ fullMemory }) => fullMemory)]),
    testRuns: inOrder([story.testRuns, ...moved.map(({ testRuns }) => testRuns)]),
  };
}

// How far each sub-ticket is, and the steps that its cost comes from.
export function pieceLines({ pieces = [], subTickets }: CardStory): { text: string; steps: CardStory['steps'] }[] {
  return pieces.map(({ ticket, name, state }) => {
    const { steps, isOnParent } = subTickets?.details[ticket] ?? NO_DETAILS;
    const where = isOnParent ? ', with its details on this card' : '';
    return { text: `- ${ticket} (${asPlainText(name)}): ${STATE_IN_WORDS[state]}${where}`, steps };
  });
}

function detailsOfRole(subTickets: StoryOfSubTickets | undefined): DetailsOfSubTicket | null {
  const ticket = subTickets?.roleOn ?? null;
  return subTickets === undefined || ticket === null ? null : subTickets.details[ticket];
}

const detailsIn = (details: Details): Details =>
  Object.fromEntries(DETAILS.map((key) => [key, details[key]])) as Details;

const inOrder = <Dated extends { at: number }>(lists: readonly (readonly Dated[])[]): Dated[] =>
  lists.flat().toSorted((one, other) => one.at - other.at);
