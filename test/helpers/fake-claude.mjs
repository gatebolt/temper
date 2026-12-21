import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeBin } from './fake-bin.mjs';

const BOARD = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'temper-board');
const HERMETIC = join(dirname(fileURLToPath(import.meta.url)), 'hermetic.mjs');

// A stand-in for a role session's
// `claude -p "/temper:role-<role> <ticket> task=<n|card> round=<r> session=<id> base=<branch>"`. It appends
// {pid, argv, cwd, env} as one JSON line to $FAKE_CLAUDE_LOG, then runs the actions $FAKE_CLAUDE_SCRIPT (a JSON file)
// holds for it: for a role session the keys "<ticket>:<role>@<n>" (the n-th session of that role on the ticket),
// "<ticket>:<role>#<round>", "<ticket>:<role>" and "<role>" first; then
// "<ticket>#<n>" (the ticket's n-th run), "<ticket>", and "*". A role's note (note=<file>) is logged with its call, as the
// file is gone once the session ends. Actions:
//   {emit: text}            an assistant text message, as stream-json
//   {raw: text}             a raw stdout line
//   {result: usage}         a result event carrying that usage
//   {errorResult: usage}    an is_error result event
//   {resultEvent: fields}   a result event with exactly these fields (modelUsage, total_cost_usd)
//   {stderr: text}          a line on stderr
//   {worktree: slug}        git worktree add .claude/worktrees/<slug> on feat/<slug>, from origin/<base> when the
//                           prompt names a base; later commits go there
//   {commit: message}       a new file, committed in that worktree
//   {move: column}          the real temper-board card-move for this card
//   {label: name}           the real temper-board card-label for this card
//   {board: [verb, args]}   any real temper-board verb
//   {sh: command}           a /bin/sh command, its stdout appended to $FAKE_CLAUDE_SH_LOG
//   {sleep: ms}
//   {advanceClock: ms}      adds ms to the fake clock in $FAKE_CLOCK, a file holding a number of ms
//   {daemon: file}          a detached (setsid) node child that runs for ever, its pid written to file
//   {lateLine: text, after: file}  a detached child that outlives the session and its reap, holding its stdout: the
//                           text as an assistant message once `file` exists
//   {exit: code}
//   {onTerm: {file, ms}}    from now on a SIGTERM writes `file` ms later, then exits 143
//   {tree: {file, dir}}     the session's transcript is a copy of `file`, and `dir` is copied beside it as <session id>/
//   {transcript: text}      the session's transcript is exactly this text, from now on
//   {plan: text}            writes .scratch/<slug>/plan.md in the worktree, for the next commit or handoff to commit
//   {handoff: {task, role, round, fields}}  writes the handoff .scratch/<slug>/handoffs/<task>.<role>.r<round>.<session>.md;
//                           a field value {HEAD} is the worktree's HEAD sha
//                           in the worktree and commits it; task, role and round default to the prompt's, and the slug
//                           is the worktree folder's name without its "<ticket>-"
// Like claude, it keeps a transcript at $HOME/.claude/projects/<cwd, each non-alphanumeric a dash>/<--session-id>.jsonl:
// every event it prints, and each sh action's output as a tool result.
export function fakeClaude(dir) {
  return fakeBin(dir, 'claude', `#!/usr/bin/env node
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
// Every git here goes through the tests' hermetic wrapper: a named repo under a temp root, no GIT_DIR.
const { hermeticGit } = await import(pathToFileURL(${JSON.stringify(HERMETIC)}).href);

const argv = process.argv.slice(2);
const [, ticket] = argv[1].split(' ');
const base = argv[1].match(/ base=(\S+)/)?.[1];
const log = process.env.FAKE_CLAUDE_LOG;
const previous = existsSync(log) ? readFileSync(log, 'utf8').split('\\n').filter(Boolean).map(JSON.parse) : [];
const run = previous.filter((c) => c.argv[1].split(' ')[1] === ticket).length + 1;
const noteFile = argv[1].match(/ note=(\\S+)/)?.[1];
const note = noteFile && existsSync(noteFile) ? readFileSync(noteFile, 'utf8') : undefined;
appendFileSync(log, JSON.stringify({ pid: process.pid, argv, cwd: process.cwd(), env: process.env, note }) + '\\n');
const script = JSON.parse(readFileSync(process.env.FAKE_CLAUDE_SCRIPT, 'utf8'));
const [command] = argv[1].split(' ');
const role = command.startsWith('/temper:role-') ? command.slice('/temper:role-'.length) : undefined;
const given = (key) => argv[1].split(' ').find((w) => w.startsWith(key + '='))?.slice(key.length + 1);
const roleRun = previous.filter((c) => c.argv[1].startsWith(command + ' ' + ticket + ' ')).length + 1;
const roleKeys = role ? [ticket + ':' + role + '@' + roleRun, ticket + ':' + role + '#' + given('round'), ticket + ':' + role, role] : [];
const key = [...roleKeys, ticket + '#' + run, ticket, '*'].find((k) => k in script);
const actions = key ? script[key] : [];

const hasSession = argv.includes('--session-id');
const sessionId = argv[argv.indexOf('--session-id') + 1];
const transcriptDir = join(process.env.HOME, '.claude', 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-'));
const transcript = join(transcriptDir, sessionId + '.jsonl');
let transcriptGiven = false;
if (hasSession) { mkdirSync(transcriptDir, { recursive: true }); writeFileSync(transcript, ''); }
const record = (event) => {
  if (hasSession && !transcriptGiven) appendFileSync(transcript, JSON.stringify(event) + '\\n');
};
const out = (event) => { record(event); process.stdout.write(JSON.stringify(event) + '\\n'); };
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];
const board = (verb, args) => execFileSync(process.execPath, ['${BOARD}', verb, '--project', process.env.TEMPER_KANEO_PROJECT, '--json', JSON.stringify(args)], { stdio: 'ignore' });
// The hermetic git drops the GIT_CONFIG_* the watcher sets, so the card's hooks folder is read from them and passed
// as -c, the same command scope.
const hooksPath = () => {
  const env = process.env;
  for (let i = 0; i < Number(env.GIT_CONFIG_COUNT ?? 0); i++) {
    if (env['GIT_CONFIG_KEY_' + i] === 'core.hooksPath') return ['-c', 'core.hooksPath=' + env['GIT_CONFIG_VALUE_' + i]];
  }
  return [];
};
let worktree = process.cwd();

for (const a of actions) {
  if ('emit' in a) out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: a.emit }] } });
  else if ('raw' in a) process.stdout.write(a.raw + '\\n');
  else if ('stderr' in a) process.stderr.write(a.stderr + '\\n');
  else if ('result' in a) out({ type: 'result', subtype: 'success', is_error: false, usage: a.result });
  else if ('resultEvent' in a) out({ type: 'result', subtype: 'success', is_error: false, ...a.resultEvent });
  else if ('errorResult' in a) out({ type: 'result', subtype: 'error_during_execution', is_error: true, usage: a.errorResult });
  else if ('worktree' in a) {
    worktree = join(process.cwd(), '.claude', 'worktrees', a.worktree);
    if (!existsSync(worktree)) hermeticGit(['-C', process.cwd(), 'worktree', 'add', '-q', '-b', 'feat/' + a.worktree, worktree, ...(base ? ['origin/' + base] : [])], { stdio: 'ignore' });
  } else if ('commit' in a) {
    writeFileSync(join(worktree, a.commit.replace(/\\W+/g, '-') + '.txt'), a.commit + '\\n');
    hermeticGit([...ID, '-C', worktree, 'add', '-A'], { stdio: 'ignore' });
    hermeticGit([...ID, ...hooksPath(), '-C', worktree, 'commit', '-q', '-m', a.commit], { stdio: 'ignore' });
  } else if ('plan' in a) {
    const dir = join(worktree, '.scratch', basename(worktree).slice(ticket.length + 1));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'plan.md'), a.plan);
  } else if ('handoff' in a) {
    const h = { task: given('task'), role, round: given('round'), ...a.handoff };
    const slug = basename(worktree).slice(ticket.length + 1);
    const dir = join(worktree, '.scratch', slug, 'handoffs');
    const head = () => hermeticGit(['-C', worktree, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    for (const [k, v] of Object.entries(h.fields ?? {})) if (v === '{HEAD}') h.fields[k] = head();
    const body = Object.entries(h.fields ?? {}).flatMap(([k, v]) => Array.isArray(v) ? [k + ':', ...v.map((i) => '- ' + i)] : [k + ': ' + v]);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, h.task + '.' + h.role + '.r' + h.round + '.' + sessionId + '.md'), [...body, 'done', ''].join('\\n'));
    hermeticGit([...ID, '-C', worktree, 'add', '-A'], { stdio: 'ignore' });
    hermeticGit([...ID, ...hooksPath(), '-C', worktree, 'commit', '-q', '-m', 'chore(' + ticket + '): ' + h.role + ' handoff'], { stdio: 'ignore' });
  } else if ('move' in a) board('card-move', { ref: ticket, column: a.move });
  else if ('label' in a) board('card-label', { ref: ticket, name: a.label });
  else if ('board' in a) board(a.board[0], a.board[1]);
  else if ('sh' in a) {
    const said = execFileSync('/bin/sh', ['-c', a.sh], { encoding: 'utf8', cwd: worktree });
    record({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: said }] } });
    if (process.env.FAKE_CLAUDE_SH_LOG) appendFileSync(process.env.FAKE_CLAUDE_SH_LOG, said);
  }
  else if ('transcript' in a) {
    if (hasSession) writeFileSync(transcript, a.transcript);
    transcriptGiven = true;
  }
  else if ('tree' in a) {
    if (hasSession) {
      cpSync(a.tree.file, transcript);
      cpSync(a.tree.dir, join(transcriptDir, sessionId), { recursive: true });
    }
    transcriptGiven = true;
  }
  else if ('sleep' in a) await new Promise((r) => setTimeout(r, a.sleep));
  else if ('advanceClock' in a) {
    const clock = process.env.FAKE_CLOCK;
    writeFileSync(clock, String(Number(existsSync(clock) ? readFileSync(clock, 'utf8') || 0 : 0) + a.advanceClock));
  }
  else if ('daemon' in a) {
    const d = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { detached: true, stdio: 'ignore' });
    d.unref();
    writeFileSync(a.daemon, String(d.pid));
  }
  else if ('lateLine' in a) {
    const line = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: a.lateLine }] } });
    const code = 'const [,line,file]=process.argv;const t=setInterval(()=>{if(require("fs").existsSync(file)){console.log(line);clearInterval(t)}},20);setTimeout(()=>process.exit(),30000).unref()';
    spawn(process.execPath, ['-e', code, line, a.after], { detached: true, stdio: ['ignore', 'inherit', 'ignore'], env: {} }).unref();
  }
  else if ('onTerm' in a) process.on('SIGTERM', () => setTimeout(() => { writeFileSync(a.onTerm.file, 'cleaned up'); process.exit(143); }, a.onTerm.ms));
  else if ('exit' in a) process.exit(a.exit);
}
`);
}
