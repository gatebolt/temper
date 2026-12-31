// Shell parsing for the guard: a command line into simple commands, and a simple command's wrappers stripped.
import path from 'node:path';

const WRAPPERS = new Set(['command', 'builtin', 'exec', 'nohup', 'time', 'sudo', 'nice', 'env', 'cross-env', 'xargs',
  'stdbuf', 'then', 'else', 'do', '!', '{', 'if', 'elif', 'while', 'until']);
export const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
// Wrapper flags that take a separate value, so the value isn't mistaken for the program.
const WRAPPER_VALUE_FLAGS: Record<string, RegExp> = {
  env: /^-[uCS]$/, sudo: /^-[ugCpUDhrt]$/, nice: /^-n$/, xargs: /^-[nPILsdEa]$/, stdbuf: /^-[ioe]$/, exec: /^-a$/,
  timeout: /^-[sk]$/,
};

// A split can stand inside an operator, so the whole run of operator characters is joined before any is read.
// `(` is not one of them: `$(` and `(` on two lines can be commands to zsh, where `$((` is arithmetic.
const OPERATOR_RUN = /(?:\\\n|[\d&|;<>$-])+/y;
// Nothing that runs a command, and nothing that can hide a parenthesis.
const PLAIN_ARITHMETIC = /^(?:\\\n|\$\{\w+\}|\$(?!(?:\\\n)*\()|[\w \t()[\]+\-*/%<>=!&|^~?:,])*$/;
const ENDS_IN_CONTINUATION = /(?<!\\)(?:\\\\)*\\$/;

// Throws on unbalanced quotes or parentheses.
export type Redirect = { op: string; target: string };
export type Command = { words: string[]; redirects: Redirect[]; piped?: boolean; stdinScript?: boolean };

export function parseShell(src: string) {
  const commands: Command[] = [];
  const p = new Parser(src, commands);
  p.list(null);
  if (p.i < p.src.length) throw new Error('unbalanced parenthesis');
  return commands;
}

type Heredoc = { delim: string; strip: boolean; joinsLines: boolean };

class Parser {
  src: string;
  i: number;
  joinedTo: number;
  out: Command[];
  heredocs: Heredoc[];

  constructor(src: string, out: Command[]) {
    this.src = src;
    this.i = 0;
    this.joinedTo = 0;
    this.out = out;
    this.heredocs = [];
  }

  // Never called inside single quotes, a comment or a heredoc, where bash joins lines in another way or not at all.
  nextChar(): string | undefined {
    if (this.i >= this.joinedTo) this.joinOperatorRun();
    return this.src[this.i];
  }

  joinOperatorRun() {
    OPERATOR_RUN.lastIndex = this.i;
    const run = OPERATOR_RUN.exec(this.src)?.[0] ?? '';
    const joined = run.replaceAll('\\\n', '');
    if (joined !== run) this.src = this.src.slice(0, this.i) + joined + this.src.slice(this.i + run.length);
    this.joinedTo = this.i + joined.length;
  }

  skipBlanks() {
    for (let c = this.nextChar(); c === ' ' || c === '\t'; c = this.nextChar()) this.i++;
  }

  list(stop: string | null): void {
    let cmd: Command = { words: [], redirects: [] };
    const flush = () => {
      if (cmd.words.length || cmd.redirects.length) this.out.push(cmd);
      cmd = { words: [], redirects: [], piped: false, stdinScript: false };
    };
    for (let c = this.nextChar(); c !== undefined; c = this.nextChar()) {
      const s = this.src;
      if (stop && c === stop) { flush(); return; }
      if (c === '\n') { flush(); this.i++; this.skipHeredocs(); continue; }
      if (c === ' ' || c === '\t') { this.i++; continue; }
      if (c === '#') { while (this.i < s.length && s[this.i] !== '\n') this.i++; continue; }
      const redirect = s.slice(this.i).match(/^(\d*|&)(>>|>\||>&|>|<<<|<<-|<<|<&|<>|<)(?!\()/);
      if (redirect) {
        this.i += redirect[0].length;
        this.skipBlanks();
        const start = this.i;
        const target = this.word();
        const op = redirect[2];
        if (op === '<<' || op === '<<-') {
          const isQuoted = /['"\\]/.test(this.src.slice(start, this.i));
          this.heredocs.push({ delim: target, strip: op === '<<-', joinsLines: !isQuoted });
          cmd.stdinScript = true;
        } else if (op === '<<<') cmd.stdinScript = true;
        else if (!(op.endsWith('&') && /^(\d+|-)$/.test(target))) cmd.redirects.push({ op, target });
        continue;
      }
      if (c === '|' && s[this.i + 1] !== '|' && (cmd.words.length || cmd.redirects.length)) {
        flush();
        cmd.piped = true;
        this.i += s[this.i + 1] === '&' ? 2 : 1;
        continue;
      }
      if (c === ';' || c === '&' || c === '|') {
        flush();
        this.i += s.startsWith('||', this.i) || s.startsWith('&&', this.i) ? 2 : 1;
        continue;
      }
      if (c === '(') { flush(); this.i++; this.list(')'); this.expect(')'); continue; }
      if (c === ')') { flush(); return; }
      cmd.words.push(this.word());
    }
    if (stop) throw new Error(`missing ${stop}`);
    flush();
  }

  expect(ch: string) {
    if (this.src[this.i] !== ch) throw new Error(`missing ${ch}`);
    this.i++;
  }

  skipHeredocs() {
    while (this.heredocs.length) {
      const { delim, strip, joinsLines } = this.heredocs.shift() as Heredoc;
      for (;;) {
        if (this.i >= this.src.length) return;
        const line = joinsLines ? this.joinedLine() : this.line();
        if ((strip ? line.replace(/^\t+/, '') : line) === delim) break;
      }
    }
  }

  line() {
    let end = this.src.indexOf('\n', this.i);
    if (end === -1) end = this.src.length;
    const line = this.src.slice(this.i, end);
    this.i = Math.min(end + 1, this.src.length);
    return line;
  }

  joinedLine() {
    let line = this.line();
    while (ENDS_IN_CONTINUATION.test(line) && this.i < this.src.length) line = line.slice(0, -1) + this.line();
    return line;
  }

  sub(stop: string) {
    const inner = new Parser(this.src, this.out);
    inner.i = this.i;
    inner.list(stop);
    inner.expect(stop);
    this.src = inner.src;
    this.i = inner.i;
  }

  backtick() {
    let j = this.i;
    let body = '';
    while (j < this.src.length && this.src[j] !== '`') {
      if (this.src.startsWith('\\\n', j)) { j += 2; continue; }
      if (this.src[j] === '\\' && j + 1 < this.src.length) { body += this.src[j + 1]; j += 2; continue; }
      body += this.src[j++];
    }
    if (j >= this.src.length) throw new Error('unterminated backtick');
    this.out.push(...parseShell(body));
    this.i = j + 1;
  }

  // `$((a); b)` is a subshell in a substitution: arithmetic closes both parentheses together. Null also when it
  // can't tell, so that the text is then checked as commands.
  arithmeticEnd(open: number): number | null {
    let depth = 0;
    for (let j = open; j < this.src.length; j++) {
      if (this.src[j] === '(') depth++;
      else if (this.src[j] === ')' && --depth === 0) {
        const isArithmetic = this.src[j + 1] === ')' && PLAIN_ARITHMETIC.test(this.src.slice(open + 1, j));
        return isArithmetic ? j + 2 : null;
      }
    }
    return null;
  }

  dollar() {
    const s = this.src;
    const end = s.startsWith('$((', this.i) ? this.arithmeticEnd(this.i + 2) : null;
    if (end !== null) { this.i = end; return '$((…))'; }
    if (s[this.i + 1] === '(') { this.i += 2; this.sub(')'); return '$(…)'; }
    return null;
  }

  word() {
    let w = '';
    for (let c = this.nextChar(); c !== undefined; c = this.nextChar()) {
      const s = this.src;
      if (' \t\n;&|()<>'.includes(c)) {
        if ((c === '<' || c === '>') && s[this.i + 1] === '(' && w === '') {
          this.i += 2;
          this.sub(')');
          w += '$(…)';
          continue;
        }
        break;
      }
      if (c === '\\') { w += s[this.i + 1] ?? ''; this.i += 2; continue; }
      if (c === "'") {
        const end = s.indexOf("'", this.i + 1);
        if (end === -1) throw new Error('unterminated single quote');
        w += s.slice(this.i + 1, end);
        this.i = end + 1;
        continue;
      }
      if (c === '$' && s[this.i + 1] === "'") {
        let j = this.i + 2;
        while (j < s.length && s[j] !== "'") j += s[j] === '\\' ? 2 : 1;
        if (j >= s.length) throw new Error('unterminated $\'');
        w += s.slice(this.i + 2, j);
        this.i = j + 1;
        continue;
      }
      if (c === '"') { w += this.doubleQuoted(); continue; }
      if (c === '`') { this.i++; this.backtick(); w += '`…`'; continue; }
      if (c === '$') {
        const d = this.dollar();
        if (d !== null) { w += d; continue; }
      }
      w += c;
      this.i++;
    }
    return w;
  }

  doubleQuoted() {
    let w = '';
    this.i++;
    for (let c = this.nextChar(); c !== undefined && c !== '"'; c = this.nextChar()) {
      const s = this.src;
      if (c === '\\' && '"\\$`'.includes(s[this.i + 1])) { w += s[this.i + 1]; this.i += 2; continue; }
      if (c === '`') { this.i++; this.backtick(); w += '`…`'; continue; }
      if (c === '$') {
        const d = this.dollar();
        if (d !== null) { w += d; continue; }
      }
      w += c;
      this.i++;
    }
    if (this.i >= this.src.length) throw new Error('unterminated double quote');
    this.i++;
    return w;
  }
}

// `unsets` gathers the names env removes, and `*` for an env that clears them all.
function stripFlags(words: string[], head: string, unsets: string[] = []) {
  while (words.length && words[0].startsWith('-')) {
    const flag = words.shift() as string;
    if (flag === '--') return;
    if (head === 'env') {
      if (flag === '-' || flag === '-i' || flag === '--ignore-environment') unsets.push('*');
      else if (flag === '-u' || flag === '--unset') unsets.push(words[0] ?? '');
      else if (/^-u./.test(flag)) unsets.push(flag.slice(2));
      else if (flag.startsWith('--unset=')) unsets.push(flag.slice('--unset='.length));
      if (flag === '--unset') { words.shift(); continue; }
    } else if (flag === '-') { words.unshift(flag); return; }
    if (WRAPPER_VALUE_FLAGS[head]?.test(flag)) words.shift();
  }
}

// The words of a simple command with its leading NAME=value assignments and wrappers (env, sudo, timeout, ...)
// removed, and the assignments and unsets it found.
export function unwrap(raw: readonly string[]) {
  const words = [...raw];
  const assignments: string[][] = [];
  const unsets: string[] = [];
  for (;;) {
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) {
      const w = words.shift() as string;
      assignments.push([w.split('=')[0], w.slice(w.indexOf('=') + 1)]);
    }
    if (!words.length) return { assignments, unsets, words };
    const head = path.basename(words[0]);
    // `command -v` only says where a program is.
    if (head === 'command' && /^-p?[vV]/.test(words[1] ?? '')) return { assignments, unsets, words };
    if (WRAPPERS.has(head)) {
      words.shift();
      stripFlags(words, head, unsets);
      continue;
    }
    if (head === 'timeout') { words.shift(); stripFlags(words, head); words.shift(); continue; }
    return { assignments, unsets, words };
  }
}

// Scans every leading option of a shell: a cluster holding c (-c, -lc, -ec) takes the script from the first operand;
// -o/-O/+o/+O (alone or ending a cluster), --rcfile and --init-file take a value.
export function shellOptions(args: string[]): { takesScript: boolean; readsStdin: boolean; operand: string | undefined } {
  let i = 0;
  let hasC = false;
  let hasS = false;
  while (i < args.length) {
    const a = args[i];
    if (a === '--') { i++; break; }
    if (a === '--rcfile' || a === '--init-file') { i += 2; continue; }
    if (a.startsWith('--')) { i++; continue; }
    if (/^[-+][a-zA-Z]+$/.test(a)) {
      if (a[0] === '-' && a.includes('c')) hasC = true;
      if (a[0] === '-' && a.includes('s')) hasS = true;
      i += /[oO]/.test(a) ? 2 : 1;
      continue;
    }
    break;
  }
  return { takesScript: hasC, readsStdin: hasS || args[i] === '-', operand: args[i] };
}
