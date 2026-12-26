import { COLUMN } from '../../../workflow.ts';
import { atLineStart } from '../parties.ts';

// What brings a stopped card on: the user's answer or a move to Ready, only that move, or nothing.
export type WayOn = 'answer' | 'ready' | 'none';

export const WAY_ON = {
  question: 'answer',
  stuck: 'answer',
  refusedTwice: 'answer',
  fixFailedAfterDecision: 'answer',
  tooManyPoints: 'answer',
  died: 'ready',
  brokenTool: 'ready',
  toPutRight: 'ready',
  redOnMain: 'ready',
  branchGone: 'ready',
  othersPushed: 'ready',
  pullRequest: 'ready',
  notBuildable: 'none',
  notStarted: 'none',
  folderTaken: 'none',
  placeLost: 'none',
} as const satisfies Record<string, WayOn>;

export type Stop = keyof typeof WAY_ON;
export type Wording = { withoutAnswer?: string; beforeReady?: string };

const COMMENT_AN_ANSWER = 'comment `Answer: ...`';
const GOES_ON = 'goes on where it stopped';
const FOR_LATER = `move the card to ${COLUMN.backlog} to leave it for later.`;

export function wayOnOptions(
  wayOn: WayOn,
  who: string,
  {
    withoutAnswer = 'tries again',
    beforeReady = 'put the cause right, if there is something to put right',
  }: Wording = {},
): string[] {
  switch (wayOn) {
    case 'answer':
      return [
        `${COMMENT_AN_ANSWER} on this card with your answer. ${atLineStart(who)} goes on with it.`,
        `move the card to ${COLUMN.ready} without an answer: ${who} ${withoutAnswer}.`,
        FOR_LATER,
      ];
    case 'ready':
      return [`${beforeReady}, then move the card to ${COLUMN.ready}: ${who} ${GOES_ON}.`, FOR_LATER];
    case 'none':
      return [];
  }
}

// A promise that temper cannot keep once it has restarted.
export function promisesToGoOn(options: string): boolean {
  return offersAnAnswer(options) || options.includes(GOES_ON);
}

export function offersAnAnswer(options: string): boolean {
  return options.includes(COMMENT_AN_ANSWER);
}
