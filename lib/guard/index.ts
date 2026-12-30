// PreToolUse guard for unattended card sessions: the temper-only rules CC Safety Net can't express. Safety Net
// runs first and owns destructive commands, pushes and secret reads. Pure string analysis: it catches the forms
// a deny rule's pattern misses. Commands built at run time (eval "$x", sh -c "$x", interpreter one-liners,
// scripts) aren't seen.
import path from 'node:path';
import { HTTP_CLIENTS, checkBoard, checkHttp, checkTokenWords } from './board.ts';
import { checkCloud } from './cloud.ts';
import { Deny, deny } from './deny.ts';
import { checkComposeAssignments, checkDocker } from './docker.ts';
import { checkGh } from './gh.ts';
import { checkGit, checkGitAssignments, checkGitUnsets } from './git.ts';
import {
  checkFileRead, checkFileWrite, checkReadWords, checkRedirects, checkWriteCommand, environment, resolveWord,
} from './paths.ts';
import type { Context, Env } from './paths.ts';
import { SHELLS, parseShell, unwrap } from './shell.ts';
import type { Command } from './shell.ts';
import { refuseJoinedTest, startsPackageTest, startsTest } from './test-runs.ts';
import { checkWatcher, isBoardCommand } from './watcher.ts';

export { parseShell } from './shell.ts';
export type { Context } from './paths.ts';

export type Decision = { decision: 'allow' } | { decision: 'deny'; reason: string };

// `call` is the whole text of the tool call, so that a script inside `sh -c` or `eval` is judged by what was written.
type CallEnv = Env & { call: string };

const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);
const SHELL_TOOLS = new Set(['Bash', 'Monitor', 'PowerShell']);
const DECLARERS = new Set(['export', 'declare', 'typeset', 'local', 'readonly']);

export function decide(rawInput: unknown, rawCtx: unknown): Decision {
  // Narrowed by the checks below, which deny anything that is not this shape.
  const input = rawInput as { tool_name: string; tool_input: Record<string, unknown>; cwd?: unknown };
  const ctx = rawCtx as Context;
  try {
    if (!input || typeof input !== 'object' || typeof input.tool_name !== 'string'
      || !input.tool_input || typeof input.tool_input !== 'object') {
      deny('malformed hook input');
    }
    if (!ctx || ['clone', 'projectId', 'stateDir', 'safetyNetDir', 'mirrorsDir']
      .some((k) => typeof ctx[k as keyof Context] !== 'string')) {
      deny('malformed guard context');
    }
    const env = environment(ctx, input.cwd);
    const { tool_name: tool, tool_input: ti } = input;
    if (SHELL_TOOLS.has(tool)) {
      if (typeof ti.command !== 'string') deny(`malformed ${tool} input`);
      checkBash(ti.command as string, { ...env, call: ti.command as string });
    } else if (tool === 'Read') {
      checkFileRead(requirePath(ti.file_path), env);
    } else if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
      checkFileWrite(requirePath(ti.file_path ?? ti.notebook_path), env, tool);
    }
    return { decision: 'allow' };
  } catch (err) {
    if (err instanceof Deny) return { decision: 'deny', reason: err.message };
    return { decision: 'deny', reason: `could not check the call (${(err as Error).message})` };
  }
}

function requirePath(p: unknown) {
  if (typeof p !== 'string' || !p) deny('malformed file path');
  return p as string;
}

function checkBash(command: string, env: CallEnv) {
  let commands: Command[];
  try {
    commands = parseShell(command);
  } catch (err) {
    deny(`could not parse the command (${(err as Error).message})`);
  }
  let cwd = env.cwd;
  for (const cmd of commands) cwd = checkSimple(cmd, env, cwd);
}

function checkSimple({ words: raw, redirects, piped = false, stdinScript = false }: Command, env: CallEnv, cwd: string): string {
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
  if (env.testsRunAlone && startsTest(words)) refuseJoinedTest(env.call);
  checkWatcher(program, args, {
    script: (text) => checkBash(text, { ...env, cwd }),
    words: (words) => void checkSimple({ words, redirects: [] }, env, cwd),
    packageCommand: (words) => {
      if (env.testsRunAlone && startsPackageTest(words)) refuseJoinedTest(env.call);
    },
  });
  if (program === 'git') checkGit(args, env, cwd);
  else if (program === 'gh') checkGh(args);
  else if (isBoardCommand(words[0])) checkBoard(args, env);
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
function checkShell(
  program: string, args: string[], { piped, stdinScript }: { piped: boolean; stdinScript: boolean }, env: CallEnv, cwd: string,
) {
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
