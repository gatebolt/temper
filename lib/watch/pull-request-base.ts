import type { Card } from '../board.ts';
import type { PrStore } from '../prs.ts';
import { kindOfPr, onBase } from '../team/on-base.ts';
import type { Ctx, Memo } from './types.ts';

// Whether the pull request goes into another branch from now on, as its project is over. `base` is the branch that the
// card lands on now.
export async function followBase(
  { m, ctx, prs }: { m: Memo; ctx: Ctx; prs: PrStore },
  card: Card,
  base: string,
): Promise<boolean> {
  const rec = prs.get(card.id);
  if (rec?.kind !== 'project-ticket' || rec.base === base) return false;
  ctx.host.retarget(rec.number, base);
  prs.track({ cardId: card.id, ...kindOfPr(onBase(ctx, base)), phase: rec.phase });
  // So that a later round reads the card back on its new base.
  m.finishedCards.delete(card.id);
  return true;
}
