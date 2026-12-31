import { LABEL } from '../../../workflow.ts';
import { awaitsUnderstanding } from '../project/comment-ticket.ts';
import { bugCardIn } from '../project/made-cards.ts';
import type { BuiltAs, BuiltAsEvent, CardEvent, StartEvent } from './history.ts';

type Route = 'team' | 'bug' | 'docs-only' | 'project-design' | 'e2e' | 'comment';
export type Labelled = { type: string | null; labels: readonly string[]; description: string };

const WITHOUT_QA_FILE: readonly Route[] = ['docs-only', 'project-design', 'comment'];
const TYPES: readonly BuiltAs['type'][] = ['story', 'improvement', 'bug', 'chore'];
export const AS_STORY: BuiltAs = { type: 'story', docsOnly: false };
export const STARTED_DOCS_ONLY: BuiltAsEvent = { kind: 'built-as', type: 'chore', docsOnly: true };
export const LEFT_DOCS_ONLY: BuiltAsEvent = { kind: 'built-as', type: 'chore', docsOnly: false };

// Has its own run, of one role and without a pull request.
export const isOneRoleCard = (card: Pick<Labelled, 'type' | 'description'>): boolean =>
  card.type === 'initiative' || card.type === 'qa' || awaitsUnderstanding(card);

// Null: a type that temper doesn't build.
export function builtAs(card: Labelled): BuiltAs | null {
  if (card.type === null) return null;
  if (card.type === 'initiative') return { type: 'project', docsOnly: false };
  if (card.type === 'qa') return { type: 'e2e', docsOnly: false };
  if (awaitsUnderstanding(card)) return { type: 'comment', docsOnly: false };
  const type = TYPES.find((known) => known === card.type);
  if (type === undefined) return null;
  return { type, docsOnly: type === 'chore' && card.labels.includes(LABEL.docsOnly) };
}

export function eventsAtStart(card: Labelled): StartEvent[] {
  const { type, docsOnly } = builtAs(card) ?? AS_STORY;
  if (type === 'story') return [];
  const isSecondTry = type === 'bug' && bugCardIn(card.description)?.attempt === 2;
  return [{ kind: 'built-as', type, docsOnly }, ...(isSecondTry ? [{ kind: 'fix-did-not-help' } as const] : [])];
}

export function builtAsIn(events: readonly CardEvent[]): BuiltAs {
  const newest = events.findLast((event) => event.kind === 'built-as');
  return newest === undefined ? AS_STORY : { type: newest.type, docsOnly: newest.docsOnly };
}

export function routeIn(events: readonly CardEvent[]): Route {
  const { type, docsOnly } = builtAsIn(events);
  if (docsOnly) return 'docs-only';
  if (type === 'project') return 'project-design';
  if (type === 'e2e' || type === 'comment') return type;
  return type === 'bug' ? 'bug' : 'team';
}

export const isQaRun = (events: readonly CardEvent[]): boolean => routeIn(events) === 'e2e';

// The Tech lead says what a comment asks for.
export const isCommentRun = (events: readonly CardEvent[]): boolean => routeIn(events) === 'comment';

export const isOneRoleRun = (events: readonly CardEvent[]): boolean =>
  isQaRun(events) || isCommentRun(events) || routeIn(events) === 'project-design';

export const isRunOver = ({ type, labels }: Pick<Labelled, 'type' | 'labels'>): boolean =>
  type === 'initiative' && labels.includes(LABEL.designed);

export function needsQaFile(events: readonly CardEvent[]): boolean {
  return !WITHOUT_QA_FILE.includes(routeIn(events));
}

// Whose work the pull request shows.
export function builderIn(events: readonly CardEvent[]): 'engineer' | 'tech-writer' {
  return routeIn(events) === 'docs-only' ? 'tech-writer' : 'engineer';
}

export function routeStartedAt(events: readonly CardEvent[]): number {
  return events.findLastIndex(({ kind }) => kind === 'built-as');
}

// The first event of its kind is always the first of the card, so a later one means that the label came off.
export function hasLeftDocsOnly(events: readonly CardEvent[]): boolean {
  return routeStartedAt(events) > 0;
}

// Null for what happened before the user took `docs-only` off.
export function ofThisRoute<T extends { at: number }>(events: readonly CardEvent[], placed: T | null): T | null {
  return placed !== null && placed.at > routeStartedAt(events) ? placed : null;
}
