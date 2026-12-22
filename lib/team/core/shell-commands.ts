import { repoPath } from './line-parts.ts';

// One simple command, and the operator that joins it to the next. Only its text has the redirections that can't
// change its result: those of its output, and no input.
export type ShellCommand = { text: string; words: readonly string[]; operator: string | null };

type Token = { kind: 'blank' | 'operator' | 'redirection' | 'word'; start: number; end: number };
type Heredoc = { delimiter: string; indented: boolean };

const BLANK = /(?:[ \t\r]|\\\r?\n)+|#[^\n]*/y;
const OPERATOR = /&&|\|\||\|&|[;|\n]|&(?!>(?!\())/y;
const REDIRECTION = /(?:\d+|&)?(?:<<<|<<-?|<&|<>|>>|>\||>&|<|>)(?!\()/y;
const SPACES = /(?:[ \t\r]|\\\r?\n)*/y;
const WORD_END = /[ \t\r\n;&|]|[<>](?!\()/y;
const KEEPS_THE_RESULT = /^[\d&]*>|^0?<\s*\/dev\/null$/;
const QUOTED_OR_ESCAPED = /'([^']*)'?|"((?:\\[^]|[^"\\])*)"?|\\([^])/g;
const ESCAPED_IN_DOUBLE_QUOTES = /\\(["$`\\])/g;
const HEREDOC = /^\d*<<(?!<)(-?)\s*([^]+)$/;

// lib/guard/shell.ts drops the operators and the quotes, and throws on odd input, so it can't answer this.
export function shellCommands(source: string): ShellCommand[] {
  const commands: { start: number; end: number; words: string[]; operator: string | null }[] = [];
  let isOpen = false;
  for (const { kind, start, end } of withCurlyGroupsAsWords(source, tokensOf(source))) {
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

export function withoutQuotes(word: string): string {
  return word.replace(QUOTED_OR_ESCAPED, (_, single?: string, double?: string, escaped?: string) => {
    return single ?? double?.replace(ESCAPED_IN_DOUBLE_QUOTES, '$1') ?? escaped ?? '';
  });
}

export function folderChangesBefore(commands: readonly ShellCommand[]): number {
  const first = commands.findIndex((command) => !isFolderChange(command));
  return first === -1 ? commands.length : first;
}

export function leadingFolder(commands: readonly ShellCommand[], startFolder = ''): string {
  return commands
    .slice(0, folderChangesBefore(commands))
    .map(({ words }) => plainFolder(words[1]))
    .reduce((from, to) => (from === '' || to.startsWith('/') ? to : `${from}/${to}`), startFolder);
}

function plainFolder(word: string): string {
  return repoPath(withoutQuotes(word)).replace(/(?<=.)\/+$/, '');
}

function isFolderChange({ words, operator }: ShellCommand): boolean {
  return words.length === 2 && words[0] === 'cd' && operator === '&&';
}

// The shell reads a curly bracket as one only where a command can start.
function withCurlyGroupsAsWords(source: string, tokens: readonly Token[]): Token[] {
  const joined: Token[] = [];
  let openGroups = 0;
  let canStartCommand = true;
  for (const { kind, start, end } of tokens) {
    const text = source.slice(start, end);
    const opens: boolean = canStartCommand && text === '{';
    const closes: boolean = canStartCommand && text === '}' && openGroups > 0;
    if (openGroups > 0) joined[joined.length - 1].end = end;
    else joined.push({ kind, start, end });
    if (opens) openGroups++;
    if (closes) openGroups--;
    const endsRoundGroup: boolean = canStartCommand && text.startsWith('(');
    canStartCommand = kind === 'operator' || opens || closes || endsRoundGroup;
  }
  return joined;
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
  return { kind: KEEPS_THE_RESULT.test(source.slice(start, end)) ? 'redirection' : 'word', start, end };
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
  return delimiter === undefined ? [] : [{ delimiter: withoutQuotes(delimiter), indented: dash === '-' }];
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
