// The git a card may not run: pushes (Safety Net refuses them too), risky config keys, remote rewiring, and git
// aimed at a repo outside the clone. Destructive git is Safety Net's.
import { RISKY_GIT_CONFIG } from '../safe-git.ts';
import { deny } from './deny.ts';
import { inside, resolveWord } from './paths.ts';
import type { Env } from './paths.ts';

const GIT_CONFIG_READS = new Set(['get', 'get-all', 'get-regexp', 'get-urlmatch', 'get-color', 'get-colorbool',
  'list']);
const GIT_CONFIG_SUBCOMMANDS = new Set([...GIT_CONFIG_READS, 'set', 'unset', 'edit', 'rename-section',
  'remove-section', 'add', 'replace-all', 'unset-all']);
const GIT_CONFIG_READ_FLAGS = /^(--get|--get-all|--get-regexp|--get-urlmatch|--get-color|--get-colorbool|-l|--list)$/;
const GIT_CONFIG_WRITE_FLAGS =
  /^(--add|--replace-all|--unset|--unset-all|--rename-section|--remove-section|-e|--edit)$/;
// The keys a card session may not set: the runner's risky keys, plus aliases, remote URLs, and the two whose
// value the runner checks instead of refusing the key.
const GIT_CONFIG_DENY = [...RISKY_GIT_CONFIG, /^alias\./, /^remote\..+\.url$/, /^core\.(fsmonitor|hookspath)$/];
const gitConfigDenied = (key: string) => GIT_CONFIG_DENY.some((r) => r.test(key.toLowerCase()));

function checkRepoPath(what: string, value: string, env: Env, cwd: string) {
  const p = resolveWord(value, env, cwd);
  if (p && !inside(p, env.clone)) deny(`${what} points outside the clone`);
}

// Variables git reads config, credentials or ssh from: refused before any command, since every git child sees them.
const GIT_ENV_DENY = /^GIT_(CONFIG_(COUNT|KEY_\d+|VALUE_\d+|PARAMETERS|GLOBAL|SYSTEM|NOSYSTEM)|ASKPASS|SSH|SSH_COMMAND)$/;

// GIT_DIR=… and friends before a command, or exported.
export function checkGitAssignments(assignments: string[][], env: Env, cwd: string) {
  for (const [name, value] of assignments) {
    if (GIT_ENV_DENY.test(name)) deny(`setting ${name} is not allowed`);
    if (/^GIT_(DIR|WORK_TREE|COMMON_DIR)$/.test(name)) checkRepoPath(name, value, env, cwd);
  }
}

export function checkGit(args: string[], env: Env, cwd: string) {
  let i = 0;
  let dir = cwd;
  while (i < args.length && args[i].startsWith('-')) {
    const a = args[i];
    if (a === '-C') {
      dir = resolveWord(args[i + 1] ?? '', env, dir) ?? dir;
      i += 2;
    } else if (a === '--git-dir' || a === '--work-tree') {
      checkRepoPath(`git ${a}`, args[i + 1] ?? '', env, dir);
      i += 2;
    } else if (a.startsWith('--git-dir=') || a.startsWith('--work-tree=')) {
      checkRepoPath(`git ${a.slice(0, a.indexOf('='))}`, a.slice(a.indexOf('=') + 1), env, dir);
      i++;
    } else if (a === '-c' || a === '--config-env' || a.startsWith('--config-env=')) {
      const glued = a.startsWith('--config-env=');
      const key = (glued ? a.slice('--config-env='.length) : args[i + 1] ?? '').split('=')[0];
      if (gitConfigDenied(key)) deny(`git ${glued ? '--config-env' : a} ${key} is not allowed`);
      i += glued ? 1 : 2;
    } else i += a === '--namespace' ? 2 : 1;
  }
  const sub = args[i];
  const rest = args.slice(i + 1);
  if (['push', 'send-pack', 'http-push'].includes(sub)) deny(`git ${sub} is the watcher's job, never a card session's`);
  if (sub === 'credential' || sub?.startsWith('credential-')) deny(`git ${sub} would read a stored GitHub token`);
  if (sub === 'remote') {
    const verb = rest.find((a) => !a.startsWith('-'));
    if (['add', 'set-url', 'remove', 'rm', 'rename', 'set-head'].includes(verb as string)) {
      deny(`git remote ${verb} is not allowed`);
    }
  }
  if (sub === 'config') checkGitConfig(rest);
}

function checkGitConfig(rest: string[]) {
  const flags: string[] = [];
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (['-f', '--file', '--blob', '--type', '--default', '--comment'].includes(a)) { i++; continue; }
    if (a.startsWith('-')) flags.push(a);
    else positional.push(a);
  }
  const sub = GIT_CONFIG_SUBCOMMANDS.has(positional[0]) ? positional.shift() as string : null;
  const [key, ...values] = positional;
  if (!key || !gitConfigDenied(key)) return;
  const read = sub
    ? GIT_CONFIG_READS.has(sub)
    : flags.some((f) => GIT_CONFIG_READ_FLAGS.test(f))
      || (values.length === 0 && !flags.some((f) => GIT_CONFIG_WRITE_FLAGS.test(f)));
  if (!read) deny(`git config ${key} is not allowed`);
}
