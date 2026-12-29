import { LABEL } from '../../../workflow.ts';
import type { BuiltAs, BuiltAsEvent, CardEvent } from './history.ts';

export type Route = 'team' | 'bug';
type Labelled = { type: string | null; labels: readonly string[] };

const TYPES: readonly BuiltAs['type'][] = ['story', 'improvement', 'bug', 'chore'];
export const AS_STORY: BuiltAs = { type: 'story', docsOnly: false };

// Null: a type that temper doesn't build.
export function builtAs(card: Labelled): BuiltAs | null {
  const type = TYPES.find((known) => known === card.type);
  if (type === undefined) return null;
  return { type, docsOnly: type === 'chore' && card.labels.includes(LABEL.docsOnly) };
}

export function eventsAtStart(card: Labelled): BuiltAsEvent[] {
  const { type, docsOnly } = builtAs(card) ?? AS_STORY;
  return type === 'story' ? [] : [{ kind: 'built-as', type, docsOnly }];
}

export function builtAsIn(events: readonly CardEvent[]): BuiltAs {
  const newest = events.findLast((event) => event.kind === 'built-as');
  return newest === undefined ? AS_STORY : { type: newest.type, docsOnly: newest.docsOnly };
}

export function routeIn(events: readonly CardEvent[]): Route {
  return builtAsIn(events).type === 'bug' ? 'bug' : 'team';
}
