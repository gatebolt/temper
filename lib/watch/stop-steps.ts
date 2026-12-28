import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { redact } from '../events.ts';
import { statePaths } from '../paths.ts';
import type { WayOn } from '../team/core/decisions/ways-on.ts';
import { withJsonForms } from '../transcripts.ts';
import { oneLine } from './text.ts';
import type { CurrentCard, Options } from './types.ts';

export type CardAtStop =
  | { kind: 'blocked'; wayOn: WayOn }
  // The user had moved it.
  | { kind: 'left'; column: string }
  | { kind: 'pull-request-ended'; column: string }
  | { kind: 'deleted' }
  // Not claimed yet, so nothing was done to it.
  | { kind: 'not-started' }
  // `lastSeenIn`: the column that temper last knew it in, when that is not In Progress.
  | { kind: 'not-told'; isBegun: boolean; isMoveTried: boolean; lastSeenIn: string | null };
export type StopRecord =
  | { kind: 'watcher'; pid: number }
  | { kind: 'card'; ticket: string; doing: string }
  | { kind: 'step'; text: string }
  | { kind: 'card-left'; ticket: string; how: CardAtStop }
  | { kind: 'over' };

// What a build says while it stops, each time once it is done.
export type StopSteps = {
  say(step: string): void;
  progressWritten(isAllWritten: boolean): void;
  // The first one counts.
  cardIs(how: CardAtStop): void;
};
export type StopOfCard = StopSteps & {
  returned(): void;
  // `why` follows "not written, ".
  notTold(why: string, soFar: ToldSoFar): void;
};

// Of the build, as a poll before the stop can have written and tried it.
type ToldSoFar = { isBegun: boolean; isProgressTold: boolean; isMoveTried: boolean; lastSeenIn: string | null };
type Writing = Pick<Options, 'paths' | 'secrets'>;

const PROGRESS = 'Writing PROGRESS on the card...';

// For every stop that is not temper's own.
export const NO_STEPS: StopSteps = {
  say() {},
  progressWritten() {},
  cardIs() {},
};

export function beginStopSteps(o: Writing): void {
  write(o, writeFileSync, { kind: 'watcher', pid: process.pid });
}

export function stepsOfStop(
  o: Writing,
  { ticket, doing }: Pick<Required<CurrentCard>, 'ticket' | 'doing'>,
): StopOfCard {
  let isCardTold = false;

  const say = (text: string) => add(o, { kind: 'step', text });
  function cardIs(how: CardAtStop): void {
    if (isCardTold) return;
    isCardTold = true;
    add(o, { kind: 'card-left', ticket, how });
  }

  add(o, { kind: 'card', ticket, doing });
  return {
    say,
    progressWritten(isAllWritten) {
      say(`${PROGRESS} ${isAllWritten ? 'written.' : 'not all of it: Kaneo refused a part.'}`);
    },
    cardIs,
    returned: () => cardIs({ kind: 'not-started' }),
    notTold(why, { isBegun, isProgressTold, isMoveTried, lastSeenIn }) {
      if (isBegun && !isProgressTold) say(`${PROGRESS} not written, ${why}.`);
      cardIs({ kind: 'not-told', isBegun, isMoveTried, lastSeenIn });
    },
  };
}

export function stopIsOver(o: Writing): void {
  add(o, { kind: 'over' });
}

const add = (o: Writing, record: StopRecord): void => write(o, appendFileSync, record);

function write(o: Writing, to: typeof appendFileSync | typeof writeFileSync, record: StopRecord): void {
  try {
    const forms = withJsonForms(o.secrets());
    const quoted = (_key: string, value: unknown) =>
      typeof value === 'string' ? oneLine(redact(value, forms)) : value;
    to(o.paths.stopSteps, `${JSON.stringify(record, quoted)}\n`);
  } catch {
    // On a full disk the card must still be saved and told: only temper stop then has less to show.
  }
}

// Empty when there is no file that can be read.
export function readStopSteps(home: string): StopRecord[] {
  // What follows the last line's end is still being written.
  return textOf(statePaths(home).stopSteps).split('\n').slice(0, -1).flatMap(recordIn);
}

function textOf(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

// A full disk can cut a line short, and the next record is then on the same line.
function recordIn(line: string): StopRecord[] {
  try {
    return [JSON.parse(line)];
  } catch {
    return [];
  }
}
