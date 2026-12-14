// PreToolUse guard for unattended card sessions. Pure string analysis: it catches the
// forms a deny rule's pattern misses. Commands built at run time (eval "$x", sh -c "$x",
// interpreter one-liners, scripts) are left to the Bash sandbox by design.
import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The one gh call card sessions may make: `start`'s default-branch query, answered by shims/gh.
export const GH_ALLOWED = ['repo', 'view', '--json', 'defaultBranchRef', '-q', '.defaultBranchRef.name'];
export const ghAllowed = (args) => args.length === GH_ALLOWED.length && args.every((a, i) => a === GH_ALLOWED[i]);

// Home-relative secret paths, shared with the settings generator.
export const SECRET_PATHS = ['.ssh', '.aws', '.config/gcloud', '.azure', '.kube', '.docker/config.json', '.gnupg', '.netrc', '.config/gh'];

const CLOUD_CLIS = new Set(['aws', 'gcloud', 'gsutil', 'az', 'kubectl', 'flyctl', 'fly', 'vercel', 'doctl', 'heroku']);
const CLOUD_SUBCOMMANDS = { terraform: ['apply', 'destroy', 'import'], tofu: ['apply', 'destroy', 'import'], netlify: ['deploy'], pulumi: ['up', 'destroy'] };
// Programs that act through the user's session bus, systemd or ssh agent, outside the sandbox.
const HOST_SESSION_CLIS = new Set(['systemd-run', 'busctl', 'dbus-send', 'gdbus', 'ssh-add']);
// docker global flags, and docker/compose run flags, that take a separate value. Anything else that
// starts with '-' is a boolean, so the first other word is the image or service.
const DOCKER_GLOBAL_VALUE_FLAGS = new Set(['-H', '--host', '-c', '--context', '--config', '-l', '--log-level', '--tlscacert', '--tlscert', '--tlskey']);
const COMPOSE_VALUE_FLAGS = new Set(['-f', '--file', '-p', '--project-name', '--project-directory', '--env-file', '--profile', '--ansi', '--progress', '--parallel']);
const RUN_BOOLEAN_FLAGS = new Set(['-d', '--detach', '-i', '--interactive', '-t', '--tty', '--rm', '--privileged', '--init', '-P', '--publish-all',
  '--read-only', '--sig-proxy', '--no-healthcheck', '--oom-kill-disable', '--disable-content-trust', '-q', '--quiet', '--no-deps', '-T', '--no-TTY',
  '--service-ports', '--use-aliases', '--remove-orphans', '--build', '--quiet-pull']);
const WRAPPERS = new Set(['command', 'builtin', 'exec', 'nohup', 'time', 'sudo', 'nice', 'env', 'xargs', 'stdbuf', 'then', 'else', 'do', '!', '{', 'if', 'elif', 'while', 'until']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
// Wrapper flags that take a separate value, so the value isn't mistaken for the program.
const WRAPPER_VALUE_FLAGS = { env: /^-[uCS]$/, sudo: /^-[ugCpUDhrt]$/, nice: /^-n$/, xargs: /^-[nPILsdEa]$/, stdbuf: /^-[ioe]$/, exec: /^-a$/, timeout: /^-[sk]$/ };
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);
const GIT_CONFIG_SUBCOMMANDS = new Set(['set', 'unset', 'get', 'get-all', 'get-regexp', 'get-urlmatch', 'get-color', 'get-colorbool', 'list', 'edit', 'rename-section', 'remove-section', 'add', 'replace-all', 'unset-all']);
const GIT_CONFIG_READS = new Set(['get', 'get-all', 'get-regexp', 'get-urlmatch', 'get-color', 'get-colorbool', 'list']);
const GIT_CONFIG_READ_FLAGS = /^(--get|--get-all|--get-regexp|--get-urlmatch|--get-color|--get-colorbool|-l|--list)$/;
const GIT_CONFIG_WRITE_FLAGS = /^(--add|--replace-all|--unset|--unset-all|--rename-section|--remove-section|-e|--edit)$/;
// Files a later Claude session started in the loop folder would load.
export const LOOP_CONFIG_FILES = ['.claude/settings.json', '.claude/settings.local.json', '.mcp.json', 'CLAUDE.md'];
const WRITE_ALL_OPERANDS = new Set(['touch', 'mkdir', 'rmdir', 'tee', 'truncate', 'chmod', 'chown', 'ln', 'unlink']);
const WRITE_LAST_OPERAND = new Set(['cp', 'mv', 'install', 'rsync', 'scp']);
const KANEO_API = /\/api\/(task|project|column|comment|label|workspace|task-relation|activity|search)\b/;
// Config keys that rewire a remote or make git run a program. The loop folder's .git/config is the user's
// own repo in new-app and no-remote modes, so a key planted there would run in the user's next `git status`.
const GIT_CONFIG_DENY = new RegExp([
  '^alias\\.', '^include\\.', '^includeif\\.', '^remote\\..*\\.(url|pushurl|receivepack|uploadpack|proxy|vcs)$', '^url\\..*\\.(insteadof|pushinsteadof)$',
  '^core\\.(fsmonitor|hookspath|sshcommand|gitproxy|askpass|pager|editor|worktree)$', '^filter\\.', '^diff\\.external$',
  '^diff\\..*\\.(command|textconv)$', '^merge\\..*\\.driver$', '^credential\\.', '^pager\\.', '^gpg\\.', '^sequence\\.editor$',
  '^submodule\\..*\\.update$', '^uploadpack\\.packobjectshook$', '^protocol\\.',
].join('|'), 'i');

class Deny extends Error {}
const deny = (reason) => { throw new Deny(reason); };

export function decide(input, ctx) {
  try {
    if (!input || typeof input !== 'object' || typeof input.tool_name !== 'string' || !input.tool_input || typeof input.tool_input !== 'object') {
      deny('malformed hook input');
    }
    if (!ctx || typeof ctx.loopFolder !== 'string' || typeof ctx.originPath !== 'string' || typeof ctx.projectId !== 'string') {
      deny('malformed guard context');
    }
    const env = environment(ctx, input.cwd);
    const { tool_name: tool, tool_input: ti } = input;
    if (tool === 'Bash') {
      if (typeof ti.command !== 'string') deny('malformed Bash input');
      checkBash(ti.command, env);
    } else if (tool === 'Read') {
      checkRead(requirePath(ti.file_path), env);
    } else if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
      checkWrite(requirePath(ti.file_path ?? ti.notebook_path), env, tool);
    }
    return { decision: 'allow' };
  } catch (err) {
    if (err instanceof Deny) return { decision: 'deny', reason: err.message };
    return { decision: 'deny', reason: `could not check the call (${err.message})` };
  }
}

function requirePath(p) {
  if (typeof p !== 'string' || !p) deny('malformed file path');
  return p;
}

function realish(p) {
  let head = path.resolve(p);
  const tail = [];
  for (;;) {
    try { return path.join(realpathSync(head), ...tail.reverse()); } catch {}
    const parent = path.dirname(head);
    if (parent === head) return path.join(head, ...tail.reverse());
    tail.push(path.basename(head));
    head = parent;
  }
}

const inside = (p, dir) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
const strictlyInside = (p, dir) => p !== dir && inside(p, dir);

function environment(ctx, cwd) {
  const home = realish(process.env.HOME || os.homedir());
  const loop = realish(ctx.loopFolder);
  const worktrees = path.join(loop, '.claude', 'worktrees');
  const env = {
    home,
    loop,
    origin: realish(ctx.originPath),
    worktrees,
    tmp: [...new Set([realish(os.tmpdir()), realish('/tmp')])],
    secrets: SECRET_PATHS.map((s) => path.join(home, s)),
    projectId: ctx.projectId,
    kaneoUrl: typeof ctx.kaneoUrl === 'string' ? ctx.kaneoUrl.replace(/\/+$/, '') : '',
  };
  env.cwd = realish(typeof cwd === 'string' && path.isAbsolute(cwd) ? cwd : loop);
  return env;
}

function worktreeOf(p, env) {
  if (!strictlyInside(p, env.worktrees)) return null;
  return path.join(env.worktrees, path.relative(env.worktrees, p).split(path.sep)[0]);
}

// Expand what can be known statically; null when the word still depends on the run time.
function expand(word, env) {
  let w = word;
  if (w === '~' || w.startsWith('~/')) w = env.home + w.slice(1);
  w = w.replace(/\$\{?HOME\}?/g, env.home).replace(/\$\{?TMPDIR\}?/g, env.tmp[0]).replace(/\$\{?PWD\}?/g, env.cwd);
  return w.includes('$') || w.includes('`') ? null : w;
}

function resolveWord(word, env, cwd) {
  const w = expand(word, env);
  return w === null ? null : realish(path.resolve(cwd, w));
}

function secretReason(p, env, cwd) {
  if (env.secrets.some((s) => inside(p, s))) return `${p} is a secret path`;
  if (/^\.env(\..+)?$/.test(path.basename(p))) {
    const own = worktreeOf(cwd, env);
    if (!own || worktreeOf(p, env) !== own) return `${p} is an .env file outside the card's worktree`;
  }
  return null;
}

function protectedWriteReason(p, env) {
  if (inside(p, env.origin)) return `${p} is inside the bare repo`;
  if (inside(p, env.loop) && !strictlyInside(p, env.worktrees)) return `${p} is in the loop folder outside .claude/worktrees/`;
  if (env.secrets.some((s) => inside(p, s))) return `${p} is a secret path`;
  return null;
}

function checkRead(file, env) {
  const p = realish(path.resolve(env.cwd, file));
  const reason = secretReason(p, env, env.cwd);
  if (reason) deny(`read: ${reason}`);
}

function checkWrite(file, env, verb) {
  const p = realish(path.resolve(env.cwd, file));
  const reason = protectedWriteReason(p, env);
  if (reason) deny(`${verb}: ${reason}`);
  // File tools aren't sandboxed, so the guard holds them to the card's writable places.
  if (!strictlyInside(p, env.worktrees) && !env.tmp.some((t) => strictlyInside(p, t))) {
    deny(`${verb}: ${p} is outside .claude/worktrees/ and the temp dir`);
  }
}

// Splits a command line into simple commands: {words, redirects}. Recurses into $( ), backticks,
// <( ) and >( ), and skips heredoc bodies. Throws on unbalanced quotes or parentheses.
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
        if (op === '<<' || op === '<<-') { this.heredocs.push({ delim: target, strip: op === '<<-' }); cmd.stdinScript = true; }
        else if (op === '<<<') cmd.stdinScript = true;
        else if (!(op.endsWith('&') && /^(\d+|-)$/.test(target))) cmd.redirects.push({ op, target });
        continue;
      }
      if (c === '|' && s[this.i + 1] !== '|' && (cmd.words.length || cmd.redirects.length)) {
        flush();
        cmd.piped = true;
        this.i += s[this.i + 1] === '&' ? 2 : 1;
        continue;
      }
      if (c === ';' || c === '&' || c === '|') { flush(); this.i += s.startsWith('||', this.i) || s.startsWith('&&', this.i) ? 2 : 1; continue; }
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
        if ((c === '<' || c === '>') && s[this.i + 1] === '(' && w === '') { this.i += 2; this.sub(')'); w += '$(…)'; continue; }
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

function checkBash(command, env) {
  let commands;
  try {
    commands = parseShell(command);
  } catch (err) {
    deny(`could not parse the command (${err.message})`);
  }
  let cwd = env.cwd;
  for (const cmd of commands) cwd = checkSimple(cmd, env, cwd);
}

function checkSimple({ words: raw, redirects, piped = false, stdinScript = false }, env, cwd) {
  let words = [...raw];
  for (const r of redirects) {
    if (r.op.startsWith('<')) {
      const p = resolveWord(r.target, env, cwd);
      const reason = p && secretReason(p, env, cwd);
      if (reason) deny(`read: ${reason}`);
    } else if (r.target !== '/dev/null' && !r.target.startsWith('/dev/std')) {
      const p = resolveWord(r.target, env, cwd);
      const reason = p && protectedWriteReason(p, env);
      if (reason) deny(`redirect: ${reason}`);
    }
  }
  // Strip env assignments and wrappers to find the program.
  for (;;) {
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) {
      const [name, value] = [words[0].split('=')[0], words[0].slice(words[0].indexOf('=') + 1)];
      if (/^GIT_(DIR|WORK_TREE|COMMON_DIR)$/.test(name)) {
        const p = resolveWord(value, env, cwd);
        if (p && inside(p, env.origin)) deny(`${name} points into the bare repo`);
      }
      words.shift();
    }
    if (!words.length) return cwd;
    const head = path.basename(words[0]);
    if (WRAPPERS.has(head)) {
      words.shift();
      stripFlags(words, head);
      continue;
    }
    if (head === 'timeout') { words.shift(); stripFlags(words, head); words.shift(); continue; }
    break;
  }
  const program = path.basename(words[0]);
  const args = words.slice(1);

  for (const w of words) {
    if (w.includes('TEMPER_KANEO_TOKEN')) deny('the Kaneo token is only for temper-board');
    for (const part of w.startsWith('-') && w.includes('=') ? [w.slice(w.indexOf('=') + 1)] : [w]) {
      if (!(part.includes('/') || part.startsWith('~') || part.startsWith('$HOME') || part.startsWith('${HOME}') || /^\.env/.test(part))) continue;
      const p = resolveWord(part, env, cwd);
      const reason = p && secretReason(p, env, cwd);
      if (reason) deny(`read: ${reason}`);
    }
  }

  if (program === 'cd' || program === 'pushd') {
    const target = args.find((a) => !a.startsWith('-'));
    const p = target === undefined ? env.home : resolveWord(target, env, cwd);
    return p ?? cwd;
  }
  if (program === 'eval') {
    checkBash(args.join(' '), { ...env, cwd });
    return cwd;
  }
  if (SHELLS.has(program)) {
    // Scan every leading option: a cluster holding c (-c, -lc, -ec) takes the script from the
    // first operand; -o/-O/+o/+O (alone or ending a cluster), --rcfile and --init-file take a value.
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
    if (hasC) {
      const script = args[i];
      if (script !== undefined) checkBash(script, { ...env, cwd });
    } else if (piped || stdinScript || hasS || args[i] === '-') {
      deny(`${program} reading its script from stdin can't be checked`);
    }
    return cwd;
  }
  if (program === 'find') {
    for (let i = 0; i < args.length; i++) {
      if (!FIND_EXEC.has(args[i])) continue;
      const end = args.findIndex((a, j) => j > i && (a === ';' || a === '+'));
      checkSimple({ words: args.slice(i + 1, end === -1 ? undefined : end), redirects: [] }, env, cwd);
      if (end === -1) break;
      i = end;
    }
  }
  if (program === 'git') checkGit(args, env, cwd);
  else if (program === 'gh') { if (!ghAllowed(args)) deny('gh is not available in plain-git mode; only the default-branch query is answered'); }
  else if (program === 'rm') checkRm(args, env, cwd);
  else if (CLOUD_CLIS.has(program)) deny(`${program} is a cloud or deploy CLI`);
  else if (CLOUD_SUBCOMMANDS[program] && args.some((a) => CLOUD_SUBCOMMANDS[program].includes(a))) deny(`${program} ${args.find((a) => CLOUD_SUBCOMMANDS[program].includes(a))} deploys or changes infrastructure`);
  else if (program === 'temper-board') checkBoard(args, env);
  else if (HOST_SESSION_CLIS.has(program)) deny(`${program} acts through the host's session outside the sandbox`);
  else if (program === 'docker' || program === 'docker-compose') checkDocker(program, args, env, cwd);
  else if (['curl', 'wget', 'http', 'https', 'xh'].includes(program)) checkHttp(args, env);
  else if (WRITE_ALL_OPERANDS.has(program)) operands(args).forEach((a) => checkWriteWord(a, env, cwd, program));
  else if (WRITE_LAST_OPERAND.has(program)) {
    const t = args.findIndex((a) => a === '-t' || a === '--target-directory');
    const ops = operands(args);
    const dest = t >= 0 ? args[t + 1] : ops[ops.length - 1];
    if (dest !== undefined) checkWriteWord(dest, env, cwd, program);
    if (program === 'mv') ops.slice(0, -1).forEach((a) => checkWriteWord(a, env, cwd, program));
  } else if (program === 'dd') {
    for (const a of args) if (a.startsWith('of=')) checkWriteWord(a.slice(3), env, cwd, program);
  } else if (program === 'sed' && args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) {
    operands(args).slice(1).forEach((a) => checkWriteWord(a, env, cwd, program));
  }
  return cwd;
}

const operands = (args) => args.filter((a) => !a.startsWith('-'));

function stripFlags(words, head) {
  while (words.length && words[0].startsWith('-') && words[0] !== '-') {
    const flag = words.shift();
    if (flag === '--') return;
    if (WRAPPER_VALUE_FLAGS[head]?.test(flag)) words.shift();
  }
}

function checkWriteWord(word, env, cwd, program) {
  const p = resolveWord(word, env, cwd);
  const reason = p && protectedWriteReason(p, env);
  if (reason) deny(`${program}: ${reason}`);
}

function checkGit(args, env, cwd) {
  let i = 0;
  let dir = cwd;
  while (i < args.length && args[i].startsWith('-')) {
    const a = args[i];
    if (a === '-C' || a === '--git-dir' || a === '--work-tree') {
      const p = resolveWord(args[i + 1] ?? '', env, dir);
      if (p && inside(p, env.origin)) deny('git aimed at the bare repo');
      if (a === '-C' && p) dir = p;
      i += 2;
    } else if (a.startsWith('--git-dir=') || a.startsWith('--work-tree=')) {
      const p = resolveWord(a.slice(a.indexOf('=') + 1), env, dir);
      if (p && inside(p, env.origin)) deny('git aimed at the bare repo');
      i++;
    } else if (a === '-c' || a === '--config-env') {
      const key = (args[i + 1] ?? '').split('=')[0];
      if (GIT_CONFIG_DENY.test(key)) deny(`git -c ${key} is not allowed`);
      i += 2;
    } else i += a === '--namespace' ? 2 : 1;
  }
  const sub = args[i];
  const rest = args.slice(i + 1);
  if (sub === 'push' || sub === 'send-pack' || sub === 'http-push') deny(`git ${sub} is the runner's job, never a card session's`);
  if (sub === 'remote') {
    const verb = rest.find((a) => !a.startsWith('-'));
    if (['add', 'set-url', 'remove', 'rm', 'rename', 'set-head'].includes(verb)) deny(`git remote ${verb} is not allowed`);
  }
  if (sub === 'config') checkGitConfig(rest);
}

function checkGitConfig(rest) {
  const flags = [];
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '-f' || a === '--file' || a === '--blob' || a === '--type' || a === '--default' || a === '--comment') { i++; continue; }
    if (a.startsWith('-')) flags.push(a);
    else positional.push(a);
  }
  const sub = GIT_CONFIG_SUBCOMMANDS.has(positional[0]) ? positional.shift() : null;
  const [key, ...values] = positional;
  if (!key || !GIT_CONFIG_DENY.test(key)) return;
  const read = sub
    ? GIT_CONFIG_READS.has(sub)
    : flags.some((f) => GIT_CONFIG_READ_FLAGS.test(f)) || (values.length === 0 && !flags.some((f) => GIT_CONFIG_WRITE_FLAGS.test(f)));
  if (!read) deny(`git config ${key} is not allowed`);
}

function checkRm(args, env, cwd) {
  const own = worktreeOf(cwd, env);
  let endOfOptions = false;
  for (const a of args) {
    if (!endOfOptions && a === '--') { endOfOptions = true; continue; }
    if (!endOfOptions && a.startsWith('-')) continue;
    const p = resolveWord(a, env, cwd);
    if (!p) deny(`rm target ${a} can't be resolved before it runs`);
    const reason = protectedWriteReason(p, env);
    if (reason) deny(`rm: ${reason}`);
    const inTmp = env.tmp.some((t) => strictlyInside(p, t));
    const inWorktree = own ? inside(p, own) && p !== own : worktreeOf(p, env) !== null;
    if (!inTmp && !inWorktree) deny(`rm: ${p} is outside the card's worktree`);
  }
}

// The run flags that hand a container the host: privileged mode, the host's pid, network, ipc, user or
// uts namespace, added capabilities, devices, security options, another container's mounts, and bind
// mounts from outside the card's worktree. Named volumes are fine. A compose file's own host mounts
// aren't seen here (a known pass-through, left to a filtering socket proxy).
function checkDocker(program, args, env, cwd) {
  const rest = [...args];
  const skip = (valueFlags) => {
    while (rest.length && rest[0].startsWith('-')) {
      const flag = rest.shift();
      if (!flag.includes('=') && valueFlags.has(flag)) rest.shift();
    }
  };
  if (program === 'docker') {
    skip(DOCKER_GLOBAL_VALUE_FLAGS);
    const sub = rest.shift();
    if (sub === 'container') { if (rest.shift() !== 'run') return; }
    else if (sub === 'compose') { skip(COMPOSE_VALUE_FLAGS); if (rest.shift() !== 'run') return; }
    else if (sub !== 'run') return;
  } else {
    skip(COMPOSE_VALUE_FLAGS);
    if (rest.shift() !== 'run') return;
  }
  const own = worktreeOf(cwd, env);
  const checkHostPath = (source, flag) => {
    if (!/^[/.~$]/.test(source)) return; // a named volume
    const p = resolveWord(source, env, cwd);
    if (!p) deny(`docker run ${flag} ${source} can't be resolved before it runs`);
    if (own ? !inside(p, own) : worktreeOf(p, env) === null) deny(`docker run ${flag}: ${p} is outside the card's worktree`);
  };
  while (rest.length && rest[0].startsWith('-') && rest[0] !== '-') {
    const word = rest.shift();
    if (word === '--') break;
    const eq = word.indexOf('=');
    const flag = eq >= 0 ? word.slice(0, eq) : word;
    const takesValue = eq < 0 && !RUN_BOOLEAN_FLAGS.has(flag) && !/^-[a-zA-Z]{2,}$/.test(flag);
    const value = eq >= 0 ? word.slice(eq + 1) : takesValue ? rest.shift() ?? '' : '';
    if (flag === '--privileged' && value !== 'false') deny('docker run --privileged hands the container the host');
    if (flag === '--cap-add') deny('docker run --cap-add widens the container');
    if (flag === '--volumes-from') deny('docker run --volumes-from takes another container\'s mounts');
    if (flag === '--device') deny('docker run --device hands the container a host device');
    if (flag === '--security-opt') deny('docker run --security-opt can lift the container\'s confinement');
    if (['--ipc', '--userns', '--uts'].includes(flag) && value === 'host') deny(`docker run ${flag}=host shares the host's namespace`);
    if (flag === '--pid' && value === 'host') deny('docker run --pid=host shares the host\'s processes');
    if ((flag === '--network' || flag === '--net') && value === 'host') deny(`docker run ${flag}=host shares the host's network`);
    if (flag === '-v' || flag === '--volume') {
      const parts = value.split(':');
      if (parts.length > 1) checkHostPath(parts[0], flag);
    }
    if (flag === '--mount') {
      const kv = Object.fromEntries(value.split(',').map((f) => [f.split('=')[0], f.slice(f.indexOf('=') + 1)]));
      const source = kv.source ?? kv.src;
      if (source && (kv.type === 'bind' || /^[/.~$]/.test(source))) checkHostPath(source, flag);
    }
  }
}

// Verbs about the workspace or about projects other than the card's own: a card session needs none.
const BOARD_NOT_FOR_CARDS = new Set(['workspaces', 'projects', 'project-create', 'project-link', 'project-rename', 'project-set-origin',
  'project-find-by-repo', 'project-find-grilling']);

function checkBoard(args, env) {
  if (BOARD_NOT_FOR_CARDS.has(args[0])) deny(`temper-board ${args[0]} is not for a card session`);
  if (args.some((a) => a === '--workspace' || a.startsWith('--workspace='))) deny('temper-board --workspace is not for a card session');
  for (let i = 0; i < args.length; i++) {
    const id = args[i] === '--project' ? args[i + 1] : args[i].startsWith('--project=') ? args[i].slice(10) : undefined;
    if (id !== undefined && id !== env.projectId) deny(`temper-board is limited to project ${env.projectId}`);
  }
}

function checkHttp(args, env) {
  for (const a of args) {
    if ((env.kaneoUrl && a.includes(env.kaneoUrl)) || (/^[a-z]+:\/\/|^[\w.-]+(:\d+)?\//i.test(a) && KANEO_API.test(a))) {
      deny('Kaneo is reached only through temper-board');
    }
  }
}
