// Shell parsing for the guard: a command line into simple commands, and a simple command's wrappers stripped.
import path from 'node:path';

const WRAPPERS = new Set(['command', 'builtin', 'exec', 'nohup', 'time', 'sudo', 'nice', 'env', 'xargs', 'stdbuf',
  'then', 'else', 'do', '!', '{', 'if', 'elif', 'while', 'until']);
export const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
// Wrapper flags that take a separate value, so the value isn't mistaken for the program.
const WRAPPER_VALUE_FLAGS = {
  env: /^-[uCS]$/, sudo: /^-[ugCpUDhrt]$/, nice: /^-n$/, xargs: /^-[nPILsdEa]$/, stdbuf: /^-[ioe]$/, exec: /^-a$/,
  timeout: /^-[sk]$/,
};

// Throws on unbalanced quotes or parentheses.
export function parseShell(src) {
  const commands = [];
  const p = new Parser(src, commands);
  p.list(null);
  if (p.i < src.length) throw new Error('unbalanced parenthesis');
  return commands;
}

class Parser {
  constructor(src, out) {
    this.src = src;
    this.i = 0;
    this.out = out;
    this.heredocs = [];
  }

  list(stop) {
    let cmd = { words: [], redirects: [] };
    const flush = () => {
      if (cmd.words.length || cmd.redirects.length) this.out.push(cmd);
      cmd = { words: [], redirects: [], piped: false, stdinScript: false };
    };
    const s = this.src;
    while (this.i < s.length) {
      const c = s[this.i];
      if (stop && c === stop) { flush(); return; }
      if (c === '\n') { flush(); this.i++; this.skipHeredocs(); continue; }
      if (c === ' ' || c === '\t') { this.i++; continue; }
      if (c === '#') { while (this.i < s.length && s[this.i] !== '\n') this.i++; continue; }
      const redirect = s.slice(this.i).match(/^(\d*|&)(>>|>\||>&|>|<<<|<<-|<<|<&|<>|<)(?!\()/);
      if (redirect) {
        this.i += redirect[0].length;
        while (s[this.i] === ' ' || s[this.i] === '\t') this.i++;
        const target = this.word();
        const op = redirect[2];
        if (op === '<<' || op === '<<-') {
          this.heredocs.push({ delim: target, strip: op === '<<-' });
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

  expect(ch) {
    if (this.src[this.i] !== ch) throw new Error(`missing ${ch}`);
    this.i++;
  }

  skipHeredocs() {
    while (this.heredocs.length) {
      const { delim, strip } = this.heredocs.shift();
      for (;;) {
        if (this.i >= this.src.length) return;
        let end = this.src.indexOf('\n', this.i);
        if (end === -1) end = this.src.length;
        const line = this.src.slice(this.i, end);
        this.i = Math.min(end + 1, this.src.length);
        if ((strip ? line.replace(/^\t+/, '') : line) === delim) break;
      }
    }
  }

  sub(stop) {
    const inner = new Parser(this.src, this.out);
    inner.i = this.i;
    inner.list(stop);
    inner.expect(stop);
    this.i = inner.i;
  }

  backtick() {
    let j = this.i;
    let body = '';
    while (j < this.src.length && this.src[j] !== '`') {
      if (this.src[j] === '\\' && j + 1 < this.src.length) { body += this.src[j + 1]; j += 2; continue; }
      body += this.src[j++];
    }
    if (j >= this.src.length) throw new Error('unterminated backtick');
    this.out.push(...parseShell(body));
    this.i = j + 1;
  }

  dollar() {
    const s = this.src;
    if (s.startsWith('$((', this.i)) {
      let depth = 0;
      for (let j = this.i + 1; j < s.length; j++) {
        if (s[j] === '(') depth++;
        else if (s[j] === ')' && --depth === 0) { this.i = j + 1; return '$((…))'; }
      }
      throw new Error('unterminated arithmetic');
    }
    if (s[this.i + 1] === '(') { this.i += 2; this.sub(')'); return '$(…)'; }
    return null;
  }

  word() {
    const s = this.src;
    let w = '';
    while (this.i < s.length) {
      const c = s[this.i];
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
    const s = this.src;
    let w = '';
    this.i++;
    while (this.i < s.length && s[this.i] !== '"') {
      const c = s[this.i];
      if (c === '\\' && '"\\$`\n'.includes(s[this.i + 1])) { w += s[this.i + 1]; this.i += 2; continue; }
      if (c === '`') { this.i++; this.backtick(); w += '`…`'; continue; }
      if (c === '$') {
        const d = this.dollar();
        if (d !== null) { w += d; continue; }
      }
      w += c;
      this.i++;
    }
    if (this.i >= s.length) throw new Error('unterminated double quote');
    this.i++;
    return w;
  }
}

// `unsets` gathers the names env removes, and `*` for an env that clears them all.
function stripFlags(words, head, unsets = []) {
  while (words.length && words[0].startsWith('-')) {
    const flag = words.shift();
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
// removed: { assignments: [[name, value]], unsets: [name], words }.
export function unwrap(raw) {
  const words = [...raw];
  const assignments = [];
  const unsets = [];
  for (;;) {
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) {
      const w = words.shift();
      assignments.push([w.split('=')[0], w.slice(w.indexOf('=') + 1)]);
    }
    if (!words.length) return { assignments, unsets, words };
    const head = path.basename(words[0]);
    if (WRAPPERS.has(head)) {
      words.shift();
      stripFlags(words, head, unsets);
      continue;
    }
    if (head === 'timeout') { words.shift(); stripFlags(words, head); words.shift(); continue; }
    return { assignments, unsets, words };
  }
}
