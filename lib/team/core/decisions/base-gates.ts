import { stopped, stoppedUntilBaseIsRight } from './stops.ts';

// What the base's newest commit says of the gates that failed on the card. A `gate` is its command, and why it failed.
export type BaseAnswer =
  | { kind: 'card-only' }
  | { kind: 'fails-too'; gate: string }
  | { kind: 'earlier-gate-fails'; gate: string }
  | { kind: 'could-not-run'; why: string };
type Stop = { reason: string; whatToDo: typeof stopped };

// Null when the failure is the card's own, so that a fix can help. `failed` says what failed on the card.
export function stopForBase(answer: BaseAnswer, { base, failed }: { base: string; failed: string }): Stop | null {
  const cannotTell = `${failed}\ntemper cannot tell whether it fails on ${base} too, so it starts no fix`;
  const untilBaseIsRight = (happened: string, branch: string) => stoppedUntilBaseIsRight(happened, branch, base);
  switch (answer.kind) {
    case 'card-only':
      return null;
    case 'fails-too':
      return {
        reason: `this gate fails on ${base} too, so temper starts no fix: ${answer.gate}`,
        whatToDo: untilBaseIsRight,
      };
    case 'earlier-gate-fails':
      return {
        reason: `${cannotTell}: another gate before it fails there: ${answer.gate}`,
        whatToDo: untilBaseIsRight,
      };
    case 'could-not-run':
      return { reason: `${cannotTell}: the gates could not run there: ${answer.why}`, whatToDo: stopped };
  }
}
