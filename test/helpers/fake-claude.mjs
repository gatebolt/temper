import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeBin } from './fake-bin.mjs';

const BOARD = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'temper-board');
const HERMETIC = join(dirname(fileURLToPath(import.meta.url)), 'hermetic.mjs');
const EXAMPLE_REPORT = join(dirname(fileURLToPath(import.meta.url)), 'example-report.mjs');

// A stand-in for `claude -p "/temper:card <ticket> [resume] base=<branch>"`. It appends {pid, argv, cwd, env} as one JSON
// line to $FAKE_CLAUDE_LOG, then runs the actions $FAKE_CLAUDE_SCRIPT (a JSON file) holds for the ticket:
// the key "<ticket>#<n>" (its n-th run) first, then "<ticket>", then "*". Any other prompt is a role's
// start message: its session id takes the ticket's place in these keys, and "<ticket> <role> <task>" comes before "*".
// Actions:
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
//   {bash: command}         a Bash call, as claude makes one: the settings' snapshot hook, then the command, both lines logged
//                           with the folder the call ended in. The next call starts there, or at the top of the worktree
//                           when this one left it. A failed call moves nothing
//   {bashes: [command]}     Bash calls sent in one message
//   {withoutHook: command}  a Bash call whose snapshot hook did not run
//   {background: command}   a Bash call left running in the background
//   {skill: name}           a skill loaded
//   {report: n, edits}      the role's n-th example report, about this session's own task, commits and QA level, committed as
//                           its handoff. `edits` are [text, replacement] pairs made in the example first
//   {sleep: ms}
//   {advanceClock: ms}      adds ms to the fake clock in $FAKE_CLOCK, a file holding a number of ms
//   {daemon: file}          a detached (setsid) node child that runs for ever, its pid written to file
//   {lateLine: text, after: file}  a detached child that outlives the session and its reap, holding its stdout: the
//                           text as an assistant message once `file` exists
//   {exit: code}
//   {onTerm: {file, ms}}    from now on a SIGTERM writes `file` ms later, then exits 143
//   {tree: {file, dir}}     the session's transcript is a copy of `file`, and `dir` is copied beside it as <session id>/
//   {transcript: text}      the session's transcript is exactly this text, from now on; null leaves it with none
//   {prompt: tokens}        an assistant message whose prompt held that many tokens
//   {compact: tokens}       the context is compacted, from that many tokens; null leaves the size out
// Like claude, it keeps a transcript at $HOME/.claude/projects/<cwd, each non-alphanumeric a dash>/<--session-id>.jsonl:
// every event it prints, and each sh action's output as a tool result. Its tool calls are logged in the shape of
// test/fixtures/team/session-log.jsonl.
export function fakeClaude(dir) {
  return fakeBin(dir, 'claude', `#!/usr/bin/env node
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
// Every git here goes through the tests' hermetic wrapper: a named repo under a temp root, no GIT_DIR.
// Loaded only when used: it takes the temp root from TMPDIR, which for a role is a folder of its own.
const git = async (args) => (await import(pathToFileURL(${JSON.stringify(HERMETIC)}).href)).hermeticGit(args, { stdio: 'ignore' });

const argv = process.argv.slice(2);
const sessionIdOf = (args) => args[args.indexOf('--session-id') + 1];
const scriptKeyOf = (args) => (args[1].startsWith('/temper:card ') ? args[1].split(' ')[1] : sessionIdOf(args));
const scriptKey = scriptKeyOf(argv);
const ticket = process.env.TEMPER_CARD;
const base = argv[1].match(/ base=(\S+)/)?.[1];
const log = process.env.FAKE_CLAUDE_LOG;
const previous = existsSync(log) ? readFileSync(log, 'utf8').split('\\n').filter(Boolean).map(JSON.parse) : [];
const run = previous.filter((c) => scriptKeyOf(c.argv) === scriptKey).length + 1;
appendFileSync(log, JSON.stringify({ pid: process.pid, argv, cwd: process.cwd(), env: process.env }) + '\\n');
const script = JSON.parse(readFileSync(process.env.FAKE_CLAUDE_SCRIPT, 'utf8'));
const { task, role } = /\\/handoffs\\/(?<task>[^./]+)\\.(?<role>[^./]+)\\.r/.exec(argv[1])?.groups ?? {};
const actions = script[scriptKey + '#' + run] ?? script[scriptKey] ?? script[[ticket, role, task].join(' ')] ?? script['*'] ?? [];

const hasSession = argv.includes('--session-id');
const sessionId = sessionIdOf(argv);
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

let shellFolder = process.cwd();
let loggedFolder = shellFolder;
const logTurn = (type, message, extra = {}) => {
  record({ parentUuid: null, isSidechain: false, message, type, uuid: randomUUID(), timestamp: new Date().toISOString(), ...extra, cwd: loggedFolder, sessionId, version: '2.1.353' });
  process.stdout.write(JSON.stringify({ type, message, parent_tool_use_id: null, session_id: sessionId }) + '\\n');
};
const callTool = (name, input, run, messageId = 'msg_' + randomUUID()) => {
  const id = 'toolu_' + randomUUID().replaceAll('-', '').slice(0, 24);
  const usage = { input_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 };
  const content = [{ type: 'tool_use', id, name, input, caller: { type: 'direct' } }];
  loggedFolder = shellFolder;
  const { result, toolUseResult } = run(id);
  logTurn('assistant', { model: 'claude-fake', id: messageId, type: 'message', role: 'assistant', content, stop_reason: 'tool_use', usage });
  logTurn('user', { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', ...result }] }, { toolUseResult });
};
const runSnapshotHook = (toolUseId, toolInput) => {
  const { hooks } = JSON.parse(readFileSync(argv[argv.indexOf('--settings') + 1], 'utf8'));
  const hook = hooks.PreToolUse.flatMap((group) => group.hooks).find(({ command }) => command.includes('temper-worktree-snapshot'));
  const input = { session_id: sessionId, transcript_path: transcript, cwd: shellFolder, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: toolInput, tool_use_id: toolUseId };
  spawnSync('/bin/sh', ['-c', hook.command], { cwd: shellFolder, input: JSON.stringify(input) });
};
const bashDetails = (stdout) => ({ stdout, stderr: '', interrupted: false, isImage: false, noOutputExpected: false });
const runInShell = (command) => {
  const { status, output } = spawnSync('/bin/sh', ['-c', 'eval "$1" 2>&1 && pwd -P >&3', 'sh', command], { cwd: shellFolder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe', 'pipe'] });
  const said = output[1].trimEnd();
  if (status !== 0) {
    const failure = 'Exit code ' + status + (said && '\\n' + said);
    return { result: { content: failure, is_error: true }, toolUseResult: 'Error: ' + failure };
  }
  loggedFolder = output[3].trimEnd();
  const leftTheWorktree = !(loggedFolder + '/').startsWith(process.cwd() + '/');
  shellFolder = leftTheWorktree ? process.cwd() : loggedFolder;
  const reset = leftTheWorktree ? '\\nShell cwd was reset to ' + shellFolder : '';
  return { result: { content: (said || '(Bash completed with no output)') + reset, is_error: false }, toolUseResult: bashDetails(said) };
};
const runInBackground = (command) => {
  spawn('/bin/sh', ['-c', command], { cwd: shellFolder, stdio: 'ignore' }).unref();
  const backgroundTaskId = randomUUID().slice(0, 9);
  return { result: { content: 'Command running in background with ID: ' + backgroundTaskId + '.', is_error: false }, toolUseResult: { ...bashDetails(''), backgroundTaskId } };
};
const callBash = (input, run, messageId) => callTool('Bash', input, (id) => { runSnapshotHook(id, input); return run(input.command); }, messageId);

for (const a of actions) {
  if ('emit' in a) out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: a.emit }] } });
  else if ('prompt' in a) {
    const usage = { input_tokens: a.prompt, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 };
    const message = { model: 'claude-fake', id: 'msg_' + randomUUID(), type: 'message', role: 'assistant', content: [{ type: 'text', text: 'working' }], usage };
    out({ type: 'assistant', message, parent_tool_use_id: null });
  }
  else if ('compact' in a) {
    const size = a.compact === null ? {} : { pre_tokens: a.compact };
    out({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', ...size } });
  }
  else if ('raw' in a) process.stdout.write(a.raw + '\\n');
  else if ('stderr' in a) process.stderr.write(a.stderr + '\\n');
  else if ('result' in a) out({ type: 'result', subtype: 'success', is_error: false, usage: a.result });
  else if ('resultEvent' in a) out({ type: 'result', subtype: 'success', is_error: false, ...a.resultEvent });
  else if ('errorResult' in a) out({ type: 'result', subtype: 'error_during_execution', is_error: true, usage: a.errorResult });
  else if ('worktree' in a) {
    worktree = join(process.cwd(), '.claude', 'worktrees', a.worktree);
    if (!existsSync(worktree)) await git(['-C', process.cwd(), 'worktree', 'add', '-q', '-b', 'feat/' + a.worktree, worktree, ...(base ? ['origin/' + base] : [])]);
  } else if ('commit' in a) {
    writeFileSync(join(worktree, a.commit.replace(/\\W+/g, '-') + '.txt'), a.commit + '\\n');
    await git([...ID, '-C', worktree, 'add', '-A']);
    await git([...ID, ...hooksPath(), '-C', worktree, 'commit', '-q', '-m', a.commit]);
  } else if ('move' in a) board('card-move', { ref: ticket, column: a.move });
  else if ('label' in a) board('card-label', { ref: ticket, name: a.label });
  else if ('board' in a) board(a.board[0], a.board[1]);
  else if ('sh' in a) {
    const said = execFileSync('/bin/sh', ['-c', a.sh], { encoding: 'utf8', cwd: worktree });
    record({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: said }] } });
    if (process.env.FAKE_CLAUDE_SH_LOG) appendFileSync(process.env.FAKE_CLAUDE_SH_LOG, said);
  }
  else if ('bash' in a) callBash({ command: a.bash }, runInShell);
  else if ('bashes' in a) {
    const messageId = 'msg_' + randomUUID();
    for (const command of a.bashes) callBash({ command }, runInShell, messageId);
  }
  else if ('withoutHook' in a) callTool('Bash', { command: a.withoutHook }, () => runInShell(a.withoutHook));
  else if ('background' in a) callBash({ command: a.background, run_in_background: true }, runInBackground);
  else if ('report' in a) {
    const { exampleReport } = await import(pathToFileURL(${JSON.stringify(EXAMPLE_REPORT)}).href);
    const { file, text } = exampleReport({ startMessage: argv[1], folder: process.cwd(), ...a });
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, text);
    callBash({ command: "git add -f '" + file + "' && git -c core.hooksPath=/dev/null commit -qm 'hand over'" }, runInShell);
  }
  else if ('skill' in a) callTool('Skill', { skill: a.skill }, () => ({ result: { content: 'Launching skill: ' + a.skill }, toolUseResult: { success: true, commandName: a.skill } }));
  else if ('transcript' in a) {
    if (a.transcript === null) rmSync(transcript, { force: true });
    else if (hasSession) writeFileSync(transcript, a.transcript);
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
