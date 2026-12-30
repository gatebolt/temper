// The line `PR: <url>` at the top of a card's description.
import type { Board, Card } from './board.ts';
import { versionText } from './version.ts';

const PR_LINE = /^PR: /;

export const hasPrLine = ({ description }: Pick<Card, 'description'>) =>
  description.split('\n').some((line) => PR_LINE.test(line));

// Null for a pull request of another repo too.
export function numberInPrLine({ description }: Pick<Card, 'description'>, repo: string): number | null {
  const line = description.split('\n').find((one) => PR_LINE.test(one));
  const [, found, number] = /\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)\s*$/.exec(line ?? '') ?? [];
  return found === repo ? Number(number) : null;
}

function withPrLine(description: string, url: string) {
  const rest = description.split('\n').filter((l) => !PR_LINE.test(l)).join('\n').replace(/^\n+/, '');
  return rest ? `PR: ${url}\n\n${rest}` : `PR: ${url}`;
}

// The link goes on the card once: a PR reused by a later land is already there.
export async function recordPr(board: Board, card: Card, url: string, version: string | null) {
  let isNew = false;
  await board.rewriteDescription(card, (description) => {
    const withLink = withPrLine(description, url);
    isNew = withLink !== description;
    return withLink;
  });
  if (isNew) await board.comment(card.id, `PR: ${url}\nOpened by temper ${versionText(version)}`);
}
