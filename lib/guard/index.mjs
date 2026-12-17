// PreToolUse guard for unattended card sessions: the temper-only rules CC Safety Net can't express. Safety Net
// runs first and owns destructive commands, pushes and secret reads. Pure string analysis: it catches the forms
// a deny rule's pattern misses. Commands built at run time (eval "$x", sh -c "$x", interpreter one-liners,
// scripts) aren't seen.
import path from 'node:path';
import { HTTP_CLIENTS, checkBoard, checkHttp, checkTokenWords } from './board.mjs';
import { checkCloud } from './cloud.mjs';
import { Deny, deny } from './deny.mjs';
import { checkComposeAssignments, checkDocker } from './docker.mjs';
import { checkGh } from './gh.mjs';
import { checkGit, checkGitAssignments, checkGitUnsets } from './git.mjs';
import {
  checkFileRead, checkFileWrite, checkReadWords, checkRedirects, checkWriteCommand, environment, resolveWord,
} from './paths.mjs';
import { SHELLS, parseShell, unwrap } from './shell.mjs';

export { parseShell } from './shell.mjs';

const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);
// The watcher's own tool: a card never stops or starts it.
const WATCHER_TOOLS = new Set(['temper-watch']);
const SHELL_TOOLS = new Set(['Bash', 'Monitor', 'PowerShell']);
// Builtins that set a variable the commands after them see.
const DECLARERS = new Set(['export', 'declare', 'typeset', 'local', 'readonly']);

export function decide(input, ctx) {
  try {
    if (!input || typeof input !== 'object' || typeof input.tool_name !== 'string'
      || !input.tool_input || typeof input.tool_input !== 'object') {
      deny('malformed hook input');
    }
    if (!ctx || ['clone', 'projectId', 'stateDir', 'safetyNetDir', 'mirrorsDir']
      .some((k) => typeof ctx[k] !== 'string')) {
      deny('malformed guard context');
    }
    const env = environment(ctx, input.cwd);
    const { tool_name: tool, tool_input: ti } = input;
    if (SHELL_TOOLS.has(tool)) {
      if (typeof ti.command !== 'string') deny(`malformed ${tool} input`);
      checkBash(ti.command, env);
    } else if (tool === 'Read') {
      checkFileRead(requirePath(ti.file_path), env);
    } else if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
      checkFileWrite(requirePath(ti.file_path ?? ti.notebook_path), env, tool);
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
  checkRedirects(redirects, env, cwd);
  const { assignments, unsets, words } = unwrap(raw);
  checkGitAssignments(assignments, env, cwd);
  checkGitUnsets(unsets);
  checkComposeAssignments(assignments);
  if (!words.length) return cwd;
  checkTokenWords(words);
  checkReadWords(words, env, cwd);
  const program = path.basename(words[0]);
  const args = words.slice(1);

  if (program === 'cd' || program === 'pushd') {
    const target = args.find((a) => !a.startsWith('-'));
    const p = target === undefined ? env.home : resolveWord(target, env, cwd);
    return p ?? cwd;
  }
  if (DECLARERS.has(program)) {
    const exported = args.filter((a) => a.includes('=')).map((a) => [a.split('=')[0], a.slice(a.indexOf('=') + 1)]);
    checkGitAssignments(exported, env, cwd);
    checkComposeAssignments(exported);
    // `export -n` and `declare +x` stop passing a variable on to the commands after it.
    if (args.some((a) => a === '-n' || a.startsWith('+'))) checkGitUnsets(args.filter((a) => !/^[-+]/.test(a)));
  }
  if (program === 'unset') checkGitUnsets(args.filter((a) => !a.startsWith('-')));
  if (program === 'eval') {
    checkBash(args.join(' '), { ...env, cwd });
    return cwd;
  }
  if (SHELLS.has(program)) {
    checkShell(program, args, { piped, stdinScript }, env, cwd);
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
  else if (program === 'gh') checkGh(args);
  else if (program === 'temper-board') checkBoard(args, env);
  else if (WATCHER_TOOLS.has(program)) deny(`${program} is the watcher's, never a card session's`);
  // Every operand: a flag's value (`node -r ./x.cjs`) is one too.
  else if (program === 'node' && args.some((a) => WATCHER_TOOLS.has(path.basename(a)))) {
    deny(`${path.basename(args.find((a) => WATCHER_TOOLS.has(path.basename(a))))} is the watcher's, never a card session's`);
  }
  else if (program === 'docker' || program === 'docker-compose') checkDocker(program, args, env, cwd);
  else if (HTTP_CLIENTS.has(program)) checkHttp(args, env);
  else {
    checkCloud(program, args);
    checkWriteCommand(program, args, env, cwd);
  }
  return cwd;
}

// Scans every leading option: a cluster holding c (-c, -lc, -ec) takes the script from the first operand;
// -o/-O/+o/+O (alone or ending a cluster), --rcfile and --init-file take a value.
function checkShell(program, args, { piped, stdinScript }, env, cwd) {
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
}
