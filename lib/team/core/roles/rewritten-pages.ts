import { itemsOf } from '../handoff-lines.ts';
import { asSentence, DASH, repoPath } from '../line-format.ts';
import type { DoneHandoff, KeyRule } from '../types.ts';

export type RewrittenPage = { page: string; why: string; kept: string };

export const PAGES_REWRITTEN = 'Pages rewritten:';

const REWRITTEN_ITEM = new RegExp(`^(\\S+) ${DASH} (.+?) ${DASH} kept: (.+)$`);

export const REWRITTEN: KeyRule = {
  key: 'rewritten',
  meaning: 'each page of which you changed most',
  shape: 'list',
  required: false,
  itemFormat: {
    shape: '<path> — <why you rewrote it> — kept: <what you kept, or nothing>',
    pattern: REWRITTEN_ITEM,
  },
};

export function rewrittenPagesIn({ fields }: DoneHandoff): RewrittenPage[] {
  return lastOfEachPage(itemsOf(fields[REWRITTEN.key]).flatMap(readPage));
}

export function lastOfEachPage(pages: readonly RewrittenPage[]): RewrittenPage[] {
  return [...new Map(pages.map((entry) => [entry.page, entry])).values()];
}

export function rewrittenProblem(handoff: DoneHandoff): string | null {
  const docs = itemsOf(handoff.fields.docs).map(repoPath);
  const stranger = rewrittenPagesIn(handoff).find(({ page }) => !docs.includes(page));
  return stranger === undefined ? null : `${REWRITTEN.key}: ${stranger.page} is not under docs`;
}

export function rewrittenInWords({ page, why, kept }: RewrittenPage): string {
  return `${page}: ${asSentence(why)} Kept: ${asSentence(kept)}`;
}

function readPage(item: string): RewrittenPage[] {
  const [, path, why, kept] = REWRITTEN_ITEM.exec(item) ?? [];
  return path === undefined ? [] : [{ page: repoPath(path), why, kept }];
}
