export type RunMatch = 'conclusive' | 'other-command' | { inconclusive: string };

export const RAN_IN_BACKGROUND = 'it ran in the background, so its result was never recorded';

// One simple command, and the operator that joins it to the next. Output redirections are only in its text.
type ShellCommand = { text: string; words: readonly string[]; operator: string | null };

type Token = { kind: 'blank' | 'operator' | 'output' | 'word'; start: number; end: number };
type Heredoc = { delimiter: string; indented: boolean };

const BLANK = /(?:[ \t\r]|\\\r?\n)+|#[^\n]*/y;
const OPERATOR = /&&|\|\||\|&|[;|\n]|&(?!>(?!\())/y;
const REDIRECTION = /(?:\d+|&)?(?:<<<|<<-?|<&|<>|>>|>\||>&|<|>)(?!\()/y;
const SPACES = /(?:[ \t\r]|\\\r?\n)*/y;
const WORD_END = /[ \t\r\n;&|]|[<>](?!\()/y;
const SENDS_OUTPUT = /^[\d&]*>/;
const HEREDOC = /^\d*<<(?!<)(-?)\s*([^]+)$/;
const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;

export function matchRun(written: string, logged: string): RunMatch {
  const writtenCommands = shellCommands(written);
  const wanted = writtenCommands.slice(folderChangesBefore(writtenCommands));
  const ran = shellCommands(logged);
  const first = positionOf(wanted, ran);
  if (first === -1) return 'other-command';
  const reason = whatFollowed(ran, first, first + wanted.length - 1) ?? whatCameBefore(ran, first);
  return reason === null ? 'conclusive' : { inconclusive: reason };
}

function folderChangesBefore(commands: readonly ShellCommand[]): number {
  const first = commands.findIndex((command) => !isFolderChange(command));
  return first === -1 ? commands.length : first;
}

function isFolderChange({ words, operator }: ShellCommand): boolean {
  return words.length === 2 && words[0] === 'cd' && operator === '&&';
}

function positionOf(wanted: readonly ShellCommand[], ran: readonly ShellCommand[]): number {
  if (wanted.length === 0) return -1;
  return ran.findIndex((_, start) =>
    wanted.every((command, index) => {
      const candidate = ran.at(start + index);
      if (candidate === undefined || plainText(candidate) !== plainText(command)) return false;
      return index === wanted.length - 1 || candidate.operator === command.operator;
    }),
  );
}

function plainText({ words }: ShellCommand): string {
  const program = words.findIndex((word) => !ASSIGNMENT.test(word));
  return oneLine(words.slice(Math.max(program, 0)).join(' '));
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
  return `${following} ran after it, so its result was replaced`;
}

function whatCameBefore(ran: readonly ShellCommand[], first: number): string | null {
  const start = folderChangesBefore(ran);
  return first <= start ? null : `"${oneLine(ran[start].text)}" ran before it, so a failure may not be its own`;
}

// lib/guard/shell.ts drops the operators and the quotes, and throws on odd input, so it can't answer this.
function shellCommands(source: string): ShellCommand[] {
  const commands: { start: number; end: number; words: string[]; operator: string | null }[] = [];
  let isOpen = false;
  for (const { kind, start, end } of tokensOf(source)) {
    const text = source.slice(start, end);
    if (kind === 'operator') {
      if (isOpen) commands[commands.length - 1].operator = text;
      isOpen = false;
      continue;
    }
    if (!isOpen) commands.push({ start, end, words: [], operator: null });
    isOpen = true;
    const command = commands[commands.length - 1];
    command.end = end;
    if (kind === 'word') command.words.push(text);
  }
  return commands.map(({ start, end, words, operator }) => ({ text: source.slice(start, end), words, operator }));
}

function tokensOf(source: string): Token[] {
  const tokens: Token[] = [];
  let heredocs: Heredoc[] = [];
  let at = 0;
  while (at < source.length) {
    const token = tokenAt(source, at);
    if (token.kind !== 'blank') tokens.push(token);
    at = token.end;
    const text = source.slice(token.start, token.end);
    if (token.kind === 'word') heredocs.push(...heredocOf(text));
    if (text !== '\n') continue;
    at = heredocs.reduce((from, heredoc) => heredocEnd(source, from, heredoc), at);
    heredocs = [];
  }
  return tokens;
}

function tokenAt(source: string, start: number): Token {
  const blank = matchEnd(BLANK, source, start);
  if (blank !== null) return { kind: 'blank', start, end: blank };
  const operator = matchEnd(OPERATOR, source, start);
  if (operator !== null) return { kind: 'operator', start, end: operator };
  const redirection = matchEnd(REDIRECTION, source, start);
  if (redirection === null) return { kind: 'word', start, end: wordEnd(source, start) };
  const end = wordEnd(source, matchEnd(SPACES, source, redirection) ?? redirection);
  return { kind: SENDS_OUTPUT.test(source.slice(start, end)) ? 'output' : 'word', start, end };
}

function matchEnd(pattern: RegExp, source: string, at: number): number | null {
  pattern.lastIndex = at;
  return pattern.test(source) ? pattern.lastIndex : null;
}

function wordEnd(source: string, start: number): number {
  const closers: string[] = [];
  let at = start;
  while (at < source.length && (closers.length > 0 || matchEnd(WORD_END, source, at) === null)) {
    const inside = closers.at(-1);
    const closer = closerOf(source, at, inside);
    if (source[at] === inside) closers.pop();
    else if (closer !== null) closers.push(closer);
    else if (source[at] === '\\' && inside !== "'") at++;
    at++;
  }
  return Math.min(at, source.length);
}

function closerOf(source: string, at: number, inside: string | undefined): string | null {
  const char = source[at];
  if (inside === "'" || inside === '`') return null;
  if (char === '`') return char;
  if (char === '(') return inside !== '"' || source[at - 1] === '$' ? ')' : null;
  return (char === '"' || char === "'") && inside !== '"' ? char : null;
}

function heredocOf(redirection: string): Heredoc[] {
  const [, dash, delimiter] = HEREDOC.exec(redirection) ?? [];
  return delimiter === undefined ? [] : [{ delimiter: delimiter.replace(/['"\\]/g, ''), indented: dash === '-' }];
}

function heredocEnd(source: string, start: number, { delimiter, indented }: Heredoc): number {
  let at = start;
  while (at < source.length) {
    const newline = source.indexOf('\n', at);
    const line = source.slice(at, newline === -1 ? source.length : newline);
    at += line.length + 1;
    if ((indented ? line.replace(/^\t+/, '') : line) === delimiter) break;
  }
  return at;
}
