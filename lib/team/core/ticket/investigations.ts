import { oneLine } from '../../../watch/text.ts';
import type { Verdict } from '../decisions/quiet-role.ts';
import { listLines, minutesInWords } from '../line-format.ts';
import { taskText } from '../parties.ts';
import type { HandoffName } from '../types.ts';
import { dateAndTime } from './comments.ts';

export type TemperDid =
  'left-alone' | 'role-went-on' | 'role-had-ended' | 'stopped-card' | 'memory-was-full' | 'tries-again' | 'gives-up';
export type Investigation = {
  at: number; // when it started
  about: Pick<HandoffName, 'role' | 'task'>;
  quietMinutes: number;
  running: string | null;
  verdict: Verdict;
  stopBecause: string | null; // why the role must be stopped, though it can end first; null when it may go on
  temperDid: TemperDid;
};

const WHAT_TEMPER_DID: Record<TemperDid, string> = {
  'left-alone': 'left it alone',
  'role-went-on': 'nothing, as the role went on by itself',
  'role-had-ended': 'nothing, as the role had ended',
  'stopped-card': 'stopped it, as temper stopped work on this card',
  'memory-was-full': 'stopped it, as its memory was full',
  'tries-again': 'stopped it, to try once more in a new session that goes on from its work',
  'gives-up': 'stopped it, to move the card to Blocked, as this was its second try',
};

// The texts must be redacted already.
export function withInvestigation(ticket: string, before: readonly string[], newest: Investigation): string[] {
  const [cardLine = `card: ${ticket}`, ...looks] = before;
  return [cardLine, ...looks, blockOf(looks.length + 1, newest)];
}

function blockOf(number: number, look: Investigation): string {
  const { at, about, quietMinutes, running, verdict, stopBecause, temperDid } = look;
  return [
    `investigation: ${number}`,
    `time: ${dateAndTime(at)} UTC`,
    `role: ${about.role}, ${taskText(about.task)}`,
    `quiet for: ${minutesInWords(quietMinutes)}`,
    `running: ${running === null ? 'nothing that temper can see' : oneLine(running)}`,
    `result: ${verdict.result}`,
    `cause: ${oneLine(stopBecause ?? verdict.cause)}`,
    ...evidenceLines(verdict.evidence.map(oneLine)),
    `temper did: ${WHAT_TEMPER_DID[temperDid]}`,
  ].join('\n');
}

function evidenceLines(evidence: readonly string[]): string[] {
  return evidence.length === 0 ? ['evidence: none'] : listLines('evidence', evidence);
}
