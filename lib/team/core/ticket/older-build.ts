import { buildStartOf, progressHeading, statusHeading } from './comments.ts';
import type { CardStory } from './story.ts';

type NowLine = { start: string; stillTrue: readonly string[] };

const NEWEST_IS_BELOW = 'This part is from another computer. The newest is below.';
const IN_STATUS: NowLine = {
  start: '**Now:** ',
  stillTrue: ['**Now:** temper has stopped', '**Now:** the pull request is merged'],
};
const IN_PROGRESS: NowLine = { start: 'now: ', stillTrue: ['now: stopped at ', 'now: done at '] };

// The text of a comment on the card. In one of a build before this story's, the line that says that work is under way
// is replaced. The rest is history.
export function withoutWorkUnderWay(
  heading: string,
  text: string,
  { startedAt, progress }: Pick<CardStory, 'startedAt' | 'progress'>,
): string {
  const status = statusHeading(heading);
  // Without a newer PROGRESS, the older one is the only place to go on from.
  const placeOnCard = progress.length === 0 ? null : progressHeading(heading);
  const facts = status ?? placeOnCard;
  if (facts === null || facts.buildStarted >= buildStartOf(startedAt)) return text;
  const { start, stillTrue } = status === null ? IN_PROGRESS : IN_STATUS;
  const isFalse = (line: string) => line.startsWith(start) && !stillTrue.some((known) => line.startsWith(known));
  return text
    .split('\n')
    .map((line) => (isFalse(line) ? NEWEST_IS_BELOW : line))
    .join('\n');
}
