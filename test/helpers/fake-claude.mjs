import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeBin } from './fake-bin.mjs';

const BOARD = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'temper-board');
const EXAMPLE_REPORT = join(dirname(fileURLToPath(import.meta.url)), 'example-report.mjs');

// A stand-in for `claude -p "<a role's start message>"`. It appends {pid, argv, cwd, env} as one JSON line to
// $FAKE_CLAUDE_LOG, then runs the actions $FAKE_CLAUDE_SCRIPT (a JSON file) holds for the session: the key is its session
// id, else "<ticket> <role> <task>", else "*". A list of sessions in place of the actions has one for each start of that role on
// that task. A session with no actions of its own fails, and a second try cannot help it.
// Actions:
//   {emit: text}            an assistant text message, as stream-json
//   {raw: text}             a raw stdout line
//   {result: usage}         a result event carrying that usage
//   {errorResult: usage}    an is_error result event
//   {resultEvent: fields}   a result event with exactly these fields (modelUsage, total_cost_usd)
//   {apiError, resultEvent} the same, after the message in which claude names the API error that ended its turn
//   {stderr: text}          a line on stderr
//   {board: [verb, args]}   any real temper-board verb
//   {sh: command}           a /bin/sh command, its stdout appended to $FAKE_CLAUDE_SH_LOG
//   {bash: command}         a Bash call, as claude makes one: the settings' snapshot hook, then the command, both lines logged
//                           with the folder the call ended in. The next call starts there, or at the top of the worktree
//                           when this one left it. A failed call moves nothing
//   {bashes: [command]}     Bash calls sent in one message
//   {withoutHook: command}  a Bash call whose snapshot hook did not run
//   {edit: command}         an Edit call, after the settings' snapshot hook; the command makes the change
//   {background: command}   a Bash call left running in the background
//   {awaitBackground: true}  waits for every background command to end, and logs each end as claude does: a queue-operation
//                           line, then a user line
//   {running, started, until}  a Bash call of that command which does not end before the file `until` exists. The file
//                           `started` says that the call is printed. Meanwhile it prints heartbeats, as claude does
//   {skill: name}           a skill loaded
//   {report: n, edits}      the role's n-th example report, about this session's own work, commits and QA level, committed as
//                           its handoff. `edits` are [text, replacement] pairs made in the example first
//   {sleep: ms}
//   {daemon: file}          a detached (setsid) node child that runs for ever, its pid written to file
//   {lateLine: text, after: file}  a detached child that outlives the session and its reap, holding its stdout: the
//                           text as an assistant message once `file` exists
//   {exit: code}
//   {onTerm: {file, ms, code}}  from now on a SIGTERM writes `file` ms later, then exits with `code`, or 143 without one
//   {transcript: text}      the session's transcript is exactly this text, from now on; null leaves it with none
//   {prompt: tokens}        an assistant message whose prompt held that many tokens
//   {compact: tokens}       the context is compacted, from that many tokens; null leaves the size out
// Like claude, it keeps a transcript at $HOME/.claude/projects/<cwd, each non-alphanumeric a dash>/<--session-id>.jsonl:
// every event it prints, and each sh action's output as a tool result. Its tool calls are logged in the shape of
// test/fixtures/team/session-log.jsonl.
export function fakeClaude(dir) {
  return fakeBin(dir, 'claude', `#!/usr/bin/env node
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
const sessionId = argv[argv.indexOf('--session-id') + 1];
const earlierCalls = existsSync(process.env.FAKE_CLAUDE_LOG) ? readFileSync(process.env.FAKE_CLAUDE_LOG, 'utf8').split('\\n').filter(Boolean).map(JSON.parse) : [];
const script = JSON.parse(readFileSync(process.env.FAKE_CLAUDE_SCRIPT, 'utf8'));
const workerOf = (call) => {
  const { task, role } = /\\/handoffs\\/(?<task>[^./]+)\\.(?<role>[^./]+)\\.r/.exec(call.argv[1])?.groups ?? {};
  return [call.env.TEMPER_CARD, role, task].join(' ');
};
const worker = workerOf({ argv, env: process.env });
const NOTHING_SCRIPTED = [{ apiError: 'model_not_found', resultEvent: { is_error: true } }];
const scripted = script[sessionId] ?? script[worker] ?? script['*'] ?? NOTHING_SCRIPTED;
const earlierStarts = earlierCalls.filter((call) => workerOf(call) === worker).length;
const actions = Array.isArray(scripted[0]) ? scripted[earlierStarts] ?? NOTHING_SCRIPTED : scripted;

const transcriptDir = join(process.env.HOME, '.claude', 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-'));
const transcript = join(transcriptDir, sessionId + '.jsonl');
let transcriptGiven = false;
mkdirSync(transcriptDir, { recursive: true });
writeFileSync(transcript, '');
appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ pid: process.pid, argv, cwd: process.cwd(), env: process.env }) + '\\n');
const record = (event) => {
  if (!transcriptGiven) appendFileSync(transcript, JSON.stringify(event) + '\\n');
};
const out = (event) => { record(event); process.stdout.write(JSON.stringify(event) + '\\n'); };
const board = (verb, args) => execFileSync(process.execPath, ['${BOARD}', verb, '--project', process.env.TEMPER_KANEO_PROJECT, '--json', JSON.stringify(args)], { stdio: 'ignore' });

let shellFolder = process.cwd();
let loggedFolder = shellFolder;
const logTurn = (type, message, extra = {}) => {
  record({ parentUuid: null, isSidechain: false, message, type, uuid: randomUUID(), timestamp: new Date().toISOString(), ...extra, cwd: loggedFolder, sessionId, version: '2.1.353' });
  process.stdout.write(JSON.stringify({ type, message, parent_tool_use_id: null, session_id: sessionId }) + '\\n');
};
const newCallId = () => 'toolu_' + randomUUID().replaceAll('-', '').slice(0, 24);
const logCall = (id, name, input, messageId = 'msg_' + randomUUID()) => {
  const usage = { input_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 };
  const content = [{ type: 'tool_use', id, name, input, caller: { type: 'direct' } }];
  logTurn('assistant', { model: 'claude-fake', id: messageId, type: 'message', role: 'assistant', content, stop_reason: 'tool_use', usage });
};
const logResult = (id, { result, toolUseResult }) =>
  logTurn('user', { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', ...result }] }, { toolUseResult });
const callTool = (name, input, run, messageId) => {
  const id = newCallId();
  loggedFolder = shellFolder;
  const ended = run(id);
  logCall(id, name, input, messageId);
  logResult(id, ended);
};
const runSnapshotHook = (toolUseId, toolName, toolInput) => {
  const { hooks } = JSON.parse(readFileSync(argv[argv.indexOf('--settings') + 1], 'utf8'));
  const hook = hooks.PreToolUse.filter(({ matcher }) => matcher.split('|').includes(toolName))
    .flatMap((group) => group.hooks).find(({ command }) => command.includes('temper-worktree-snapshot'));
  if (hook === undefined) return;
  const input = { session_id: sessionId, transcript_path: transcript, cwd: shellFolder, hook_event_name: 'PreToolUse', tool_name: toolName, tool_input: toolInput, tool_use_id: toolUseId };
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
const inBackground = [];
const runInBackground = (command, toolUseId) => {
  const child = spawn('/bin/sh', ['-c', command], { cwd: shellFolder, stdio: 'ignore' });
  child.unref();
  const backgroundTaskId = randomUUID().slice(0, 9);
  inBackground.push({ child, exited: once(child, 'exit'), command, toolUseId, backgroundTaskId });
  return { result: { content: 'Command running in background with ID: ' + backgroundTaskId + '.', is_error: false }, toolUseResult: { ...bashDetails(''), backgroundTaskId } };
};
const awaitBackground = async () => {
  for (const { child, exited, command, toolUseId, backgroundTaskId } of inBackground.splice(0)) {
    child.ref();
    const [exitCode] = await exited;
    const [status, ending] = exitCode === 0 ? ['completed', 'completed (exit code 0)'] : ['failed', 'failed with exit code ' + exitCode];
    const content = ['<task-notification>', '<task-id>' + backgroundTaskId + '</task-id>', '<tool-use-id>' + toolUseId + '</tool-use-id>',
      '<status>' + status + '</status>', '<summary>Background command "' + command + '" ' + ending + '</summary>', '</task-notification>'].join('\\n');
    record({ type: 'queue-operation', operation: 'enqueue', timestamp: new Date().toISOString(), sessionId, content });
    logTurn('user', { role: 'user', content }, { origin: { kind: 'task-notification' } });
  }
};
const callUntil = async (command, { started, until }) => {
  const id = newCallId();
  loggedFolder = shellFolder;
  runSnapshotHook(id, 'Bash', { command });
  logCall(id, 'Bash', { command });
  writeFileSync(started, '');
  const heartbeat = { type: 'tool_progress', tool_use_id: id, tool_name: 'Bash', parent_tool_use_id: null, elapsed_time_seconds: 30, heartbeat: true };
  while (!existsSync(until)) {
    process.stdout.write(JSON.stringify(heartbeat) + '\\n');
    await new Promise((r) => setTimeout(r, 20));
  }
  logResult(id, { result: { content: 'it ended', is_error: false }, toolUseResult: bashDetails('it ended') });
};
const callBash = (input, run, messageId) => callTool('Bash', input, (id) => { runSnapshotHook(id, 'Bash', input); return run(input.command, id); }, messageId);
const callEdit = (command) => callTool('Edit', { command }, (id) => {
  runSnapshotHook(id, 'Edit', { command });
  execFileSync('/bin/sh', ['-c', command], { cwd: process.cwd(), stdio: 'ignore' });
  return { result: { content: 'The file has been updated.' }, toolUseResult: {} };
});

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
  else if ('resultEvent' in a) {
    if ('apiError' in a) {
      const message = { role: 'assistant', content: [{ type: 'text', text: 'API Error' }] };
      out({ type: 'assistant', parent_tool_use_id: null, error: a.apiError, message });
    }
    out({ type: 'result', subtype: 'success', is_error: false, ...a.resultEvent });
  }
  else if ('errorResult' in a) out({ type: 'result', subtype: 'error_during_execution', is_error: true, usage: a.errorResult });
  else if ('board' in a) board(a.board[0], a.board[1]);
  else if ('sh' in a) {
    const said = execFileSync('/bin/sh', ['-c', a.sh], { encoding: 'utf8', cwd: process.cwd() });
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
  else if ('awaitBackground' in a) await awaitBackground();
  else if ('edit' in a) callEdit(a.edit);
  else if ('running' in a) await callUntil(a.running, a);
  else if ('report' in a) {
    const { exampleReport } = await import(pathToFileURL(${JSON.stringify(EXAMPLE_REPORT)}).href);
    const { file, text } = exampleReport({ startMessage: argv[1], folder: process.cwd(), ...a });
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, text);
    callBash({ command: "git add -f '" + file + "' && git commit -qm 'docs: hand over'" }, runInShell);
  }
  else if ('skill' in a) callTool('Skill', { skill: a.skill }, () => ({ result: { content: 'Launching skill: ' + a.skill }, toolUseResult: { success: true, commandName: a.skill } }));
  else if ('transcript' in a) {
    if (a.transcript === null) rmSync(transcript, { force: true });
    else writeFileSync(transcript, a.transcript);
    transcriptGiven = true;
  }
  else if ('sleep' in a) await new Promise((r) => setTimeout(r, a.sleep));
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
  else if ('onTerm' in a) process.on('SIGTERM', () => setTimeout(() => { writeFileSync(a.onTerm.file, 'cleaned up'); process.exit(a.onTerm.code ?? 143); }, a.onTerm.ms));
  else if ('exit' in a) process.exit(a.exit);
}
`);
}
