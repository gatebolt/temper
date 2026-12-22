import { repoPath } from './line-parts.ts';
import { shellCommands, withoutQuotes, type ShellCommand } from './shell-commands.ts';

export type RunMatch = 'conclusive' | 'other-command' | { inconclusive: string };

export const RAN_IN_BACKGROUND = 'it ran in the background, so its result was never recorded';

const TIMING = /^(?:time|-p)$/;
const NEGATION = /^!(?:$|\()/;
const SETTING = /^([A-Za-z_]\w*)\+?=([^]*)$/;

export function matchRun(written: string, logged: string): RunMatch {
  const writtenCommands = shellCommands(written);
  const wanted = writtenCommands.slice(folderChangesBefore(writtenCommands));
  const ran = shellCommands(logged);
  const first = positionOf(wanted, ran);
  if (first === -1 || !mayBeSameFolder(folderOf(writtenCommands), folderOf(ran))) return 'other-command';
  const reason = whatFollowed(ran, first, first + wanted.length - 1) ?? whatCameBefore(ran, first);
  return reason === null ? 'conclusive' : { inconclusive: reason };
}

// The operator that keeps written commands from having one clear result, however they are run.
export function unclearOperator(commands: readonly ShellCommand[]): string | null {
  const unclear = commands.find(({ operator }, index) => {
    return operator === '&' || (operator !== '&&' && index < commands.length - 1);
  });
  return unclear?.operator ?? null;
}

export function runsSeveralCommands(commands: readonly ShellCommand[]): boolean {
  return commands.length - folderChangesBefore(commands) > 1;
}

export function turnsResultRound(commands: readonly ShellCommand[]): boolean {
  return commands.some(({ words }) => NEGATION.test(words.find((word) => !TIMING.test(word)) ?? ''));
}

// The folder a command changes to before it does anything else, or '' when it changes to none.
export function folderChangedTo(written: string): string {
  return folderOf(shellCommands(written));
}

function folderChangesBefore(commands: readonly ShellCommand[]): number {
  const first = commands.findIndex((command) => !isFolderChange(command));
  return first === -1 ? commands.length : first;
}

function folderOf(commands: readonly ShellCommand[]): string {
  return commands
    .slice(0, folderChangesBefore(commands))
    .map(({ words }) => plainFolder(words[1]))
    .reduce((from, to) => (from === '' || to.startsWith('/') ? to : `${from}/${to}`), '');
}

function plainFolder(word: string): string {
  return repoPath(withoutQuotes(word)).replace(/(?<=.)\/+$/, '');
}

// The shell keeps its folder between commands, so a command with no folder of its own may have run in the other's.
function mayBeSameFolder(written: string, ran: string): boolean {
  if (written === '' || ran === '') return true;
  return written === ran || written.endsWith(`/${ran}`) || ran.endsWith(`/${written}`);
}

function isFolderChange({ words, operator }: ShellCommand): boolean {
  return words.length === 2 && words[0] === 'cd' && operator === '&&';
}

function positionOf(wanted: readonly ShellCommand[], ran: readonly ShellCommand[]): number {
  if (wanted.length === 0) return -1;
  return ran.findIndex((_, start) =>
    wanted.every((command, index) => {
      const candidate = ran.at(start + index);
      if (candidate === undefined || !isSameCommand(command, candidate)) return false;
      return index === wanted.length - 1 || candidate.operator === command.operator;
    }),
  );
}

function isSameCommand(written: ShellCommand, ran: ShellCommand): boolean {
  if (plainText(written) !== plainText(ran)) return false;
  const ranWith = settingsOf(ran);
  return [...settingsOf(written)].every(([name, value]) => (ranWith.get(name) ?? value) === value);
}

function plainText({ words }: ShellCommand): string {
  return oneLine(words.slice(settingsBefore(words)).join(' '));
}

function settingsOf({ words }: ShellCommand): Map<string, string> {
  return new Map(
    words.slice(0, settingsBefore(words)).map((word) => {
      const [, name = '', value = ''] = SETTING.exec(word) ?? [];
      return [name, withoutQuotes(value)];
    }),
  );
}

function settingsBefore(words: readonly string[]): number {
  return Math.max(
    words.findIndex((word) => !SETTING.test(word)),
    0,
  );
}

function oneLine(text: string): string {
  return text
    .replace(/\\\r?\n/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Commands joined by && fail when any of them fails, so together they have one clear result.
function whatFollowed(ran: readonly ShellCommand[], first: number, last: number): string | null {
  const hiding = ran.findIndex(({ operator }, index) => index >= first && (index >= last || operator !== '&&'));
  const { operator } = ran[hiding];
  if (operator === '&') return RAN_IN_BACKGROUND;
  if (hiding === ran.length - 1) return null;
  const following = `"${oneLine(`${operator} ${ran[hiding + 1].text}`)}"`;
  if (operator === '|' || operator === '|&') return `${following} hides whether it passed or failed`;
  if (operator === '||') return `${following} makes a failure look like a pass`;
  if (operator === '&&') return `${following} came after it, so the result may not be its own`;
  return `${following} ran after it, so its result was replaced`;
}

function whatCameBefore(ran: readonly ShellCommand[], first: number): string | null {
  const start = folderChangesBefore(ran);
  return first <= start ? null : `"${oneLine(ran[start].text)}" ran before it, so a failure may not be its own`;
}
