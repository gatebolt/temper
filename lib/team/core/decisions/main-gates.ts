import { stopped, stoppedUntilMainIsRight } from './stops.ts';

// What main's newest commit says of the gates that failed on the card. A `gate` is its command, and why it failed.
export type MainAnswer =
  | { kind: 'card-only' }
  | { kind: 'fails-too'; gate: string }
  | { kind: 'earlier-gate-fails'; gate: string }
  | { kind: 'could-not-run'; why: string };
type Stop = { reason: string; whatToDo: typeof stopped };

// Null when the failure is the card's own, so that a fix can help. `failed` says what failed on the card.
export function stopForMain(answer: MainAnswer, { main, failed }: { main: string; failed: string }): Stop | null {
  const cannotTell = `${failed}\ntemper cannot tell whether it fails on ${main} too, so it starts no fix`;
  const untilMainIsRight = (happened: string, branch: string) => stoppedUntilMainIsRight(happened, branch, main);
  switch (answer.kind) {
    case 'card-only':
      return null;
    case 'fails-too':
      return {
        reason: `this gate fails on ${main} too, so temper starts no fix: ${answer.gate}`,
        whatToDo: untilMainIsRight,
      };
    case 'earlier-gate-fails':
      return {
        reason: `${cannotTell}: another gate before it fails there: ${answer.gate}`,
        whatToDo: untilMainIsRight,
      };
    case 'could-not-run':
      return { reason: `${cannotTell}: the gates could not run there: ${answer.why}`, whatToDo: stopped };
  }
}
