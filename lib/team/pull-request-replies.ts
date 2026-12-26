import type { CycleOptions } from '../watch/types.ts';
import type { PrComment } from './core/types.ts';
import { redactedAll } from './session-result.ts';

// The ids stay as they are, as the marks on GitHub name them.
export function redactedComments(comments: readonly PrComment[], o: CycleOptions): PrComment[] {
  return comments.map(({ id, ...said }) => ({ id, ...redactedAll(said, o) }));
}
