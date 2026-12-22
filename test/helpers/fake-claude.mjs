import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeBin } from './fake-bin.mjs';

const BOARD = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'temper-board');
const HERMETIC = join(dirname(fileURLToPath(import.meta.url)), 'hermetic.mjs');

// A stand-in for `claude -p "/temper:card <ticket> [resume] base=<branch>"`. It appends {pid, argv, cwd, env} as one JSON
// line to $FAKE_CLAUDE_LOG, then runs the actions $FAKE_CLAUDE_SCRIPT (a JSON file) holds for the ticket:
// the key "<ticket>#<n>" (its n-th run) first, then "<ticket>", then "*". Any other prompt is a role's start message:
// its session id takes the ticket's place in these keys. Actions:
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
//   {prompt: tokens}        an assistant message whose prompt held that many tokens
//   {compact: preTokens}    the context is compacted, from that many tokens
//   {handoff: text, commit: boolean}  the text at the handoff path the start message gives, committed alone or not at all
//   {bash: command}         a Bash call: the settings' PreToolUse hooks, then the command unless one of them blocks it
//   {edit: file, text}      an Edit call that makes text the file's whole content; no hook runs for it
//   {skill: name}           a Skill call that loads the skill
//   {noLog: true}           the session has no transcript, from now on
//   {unreadableLog: true}   a folder is in the place of its transcript, from now on
// Like claude, it keeps a transcript at $HOME/.claude/projects/<cwd, each non-alphanumeric a dash>/<--session-id>.jsonl:
// every event it prints, and each sh action's output as a tool result. The entries of prompt, compact, bash, edit
// and skill have the shape of a real transcript's.
export function fakeClaude(dir) {
  return fakeBin(dir, 'claude', `#!/usr/bin/env node
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
const argv = process.argv.slice(2);
const sessionIdIn = (args) => args[args.indexOf('--session-id') + 1];
const isForCard = (args) => args[1].startsWith('/temper:card ');
const keyOf = (args) => (isForCard(args) ? args[1].split(' ')[1] : sessionIdIn(args));
const key = keyOf(argv);
const isCard = isForCard(argv);
const ticket = isCard ? key : process.env.TEMPER_CARD;
// Every git here goes through the tests' hermetic wrapper: a named repo under a temp root, no GIT_DIR. It takes the temp
// root from TMPDIR as it loads, and a role's own TMPDIR is a folder in that root.
const givenTemp = process.env.TMPDIR;
if (!isCard) process.env.TMPDIR = dirname(givenTemp);
const { hermeticGit } = await import(pathToFileURL(${JSON.stringify(HERMETIC)}).href);
if (!isCard) process.env.TMPDIR = givenTemp;
const base = argv[1].match(/ base=(\S+)/)?.[1];
const log = process.env.FAKE_CLAUDE_LOG;
const previous = existsSync(log) ? readFileSync(log, 'utf8').split('\\n').filter(Boolean).map(JSON.parse) : [];
const run = previous.filter((c) => keyOf(c.argv) === key).length + 1;
appendFileSync(log, JSON.stringify({ pid: process.pid, argv, cwd: process.cwd(), env: process.env }) + '\\n');
const script = JSON.parse(readFileSync(process.env.FAKE_CLAUDE_SCRIPT, 'utf8'));
const actions = script[key + '#' + run] ?? script[key] ?? script['*'] ?? [];

const hasSession = argv.includes('--session-id');
const sessionId = sessionIdIn(argv);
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

let lastEntry = null;
const logEntry = (entry) => {
  const uuid = randomUUID();
  record({ parentUuid: lastEntry, isSidechain: false, ...entry, uuid, timestamp: new Date().toISOString(), userType: 'external', entrypoint: 'sdk-cli', cwd: process.cwd(), sessionId, version: '2.1.355', gitBranch: 'main' });
  lastEntry = uuid;
};
const print = (event) => process.stdout.write(JSON.stringify({ ...event, session_id: sessionId, uuid: randomUUID() }) + '\\n');
const newId = (prefix) => prefix + randomUUID().replaceAll('-', '');
const say = (content, tokens = 1) => {
  const usage = { input_tokens: tokens, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 };
  const message = { model: 'claude-fake', id: newId('msg_'), type: 'message', role: 'assistant', content: [content], usage };
  logEntry({ type: 'assistant', message });
  print({ type: 'assistant', message, parent_tool_use_id: null });
};
const call = (name, input) => {
  const id = newId('toolu_');
  say({ type: 'tool_use', id, name, input, caller: { type: 'direct' } });
  return id;
};
const answer = (id, content, toolUseResult, fields = {}) => {
  const message = { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...fields }] };
  logEntry({ type: 'user', message, toolUseResult });
  print({ type: 'user', message, parent_tool_use_id: null });
};
const fail = (id, content) => answer(id, content, 'Error: ' + content, { is_error: true });
// Why a hook blocks the call, or null.
const blockedBy = ({ command, onFailure }, input) => {
  const ran = spawnSync('/bin/sh', ['-c', command], { input: JSON.stringify(input), encoding: 'utf8' });
  if (ran.status !== 0) return ran.status === 2 || onFailure === 'block' ? ran.stderr.trim() : null;
  const said = ran.stdout.trim() ? JSON.parse(ran.stdout).hookSpecificOutput : null;
  return said?.permissionDecision === 'deny' ? said.permissionDecisionReason : null;
};
const bash = (command) => {
  const id = call('Bash', { command });
  const { hooks } = JSON.parse(readFileSync(argv[argv.indexOf('--settings') + 1], 'utf8'));
  const input = { session_id: sessionId, transcript_path: transcript, cwd: process.cwd(), hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, tool_use_id: id };
  const reasons = hooks.PreToolUse.filter(({ matcher }) => matcher === '*' || matcher.split('|').includes('Bash'))
    .flatMap((group) => group.hooks).map((hook) => blockedBy(hook, input)).filter((reason) => reason !== null);
  if (reasons.length) return fail(id, 'PreToolUse:Bash hook error: ' + reasons[0]);
  const { status, stdout, stderr } = spawnSync('/bin/sh', ['-c', command], { encoding: 'utf8' });
  const output = [stdout, stderr].map((text) => text.trimEnd()).filter(Boolean).join('\\n');
  // Claude Code doesn't call a search that matched nothing an error, though it exited 1.
  const noMatch = status === 1 && command.startsWith('grep ') && !output;
  if (status !== 0 && !noMatch) return fail(id, ['Exit code ' + status, output].filter(Boolean).join('\\n'));
  const meaning = noMatch ? { returnCodeInterpretation: 'No matches found', exitMeaning: 'no_match' } : {};
  answer(id, output || '(Bash completed with no output)', { stdout: stdout.trimEnd(), stderr: stderr.trimEnd(), interrupted: false, isImage: false, ...meaning, noOutputExpected: false }, { is_error: false });
};
const edit = (file, text) => {
  const filePath = join(process.cwd(), file);
  const originalFile = readFileSync(filePath, 'utf8');
  const change = { old_string: originalFile, new_string: text, replace_all: false };
  const id = call('Edit', { file_path: filePath, ...change });
  writeFileSync(filePath, text);
  answer(id, 'The file ' + filePath + ' has been updated successfully.', { filePath, oldString: originalFile, newString: text, originalFile, structuredPatch: [], userModified: false, replaceAll: false });
};
const writeHandoff = ({ handoff, commit }) => {
  const [, file] = argv[1].match(/^Write your handoff at \`([^\`]+)\`/m);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, handoff);
  if (!commit) return;
  hermeticGit([...ID, '-C', worktree, 'add', '-f', file], { stdio: 'ignore' });
  hermeticGit([...ID, ...hooksPath(), '-C', worktree, 'commit', '-q', '-m', 'chore: hand over', '--', file], { stdio: 'ignore' });
};
const loseTranscript = () => {
  rmSync(transcript, { force: true });
  transcriptGiven = true;
};

for (const a of actions) {
  if ('emit' in a) out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: a.emit }] } });
  else if ('prompt' in a) say({ type: 'text', text: 'working' }, a.prompt);
  else if ('compact' in a) {
    logEntry({ type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', level: 'info', compactMetadata: { trigger: 'auto', preTokens: a.compact } });
    print({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: a.compact } });
  }
  else if ('handoff' in a) writeHandoff(a);
  else if ('bash' in a) bash(a.bash);
  else if ('edit' in a) edit(a.edit, a.text);
  else if ('skill' in a) answer(call('Skill', { skill: a.skill }), 'Launching skill: ' + a.skill, { success: true, commandName: a.skill });
  else if ('noLog' in a) loseTranscript();
  else if ('unreadableLog' in a) {
    loseTranscript();
    mkdirSync(transcript);
  }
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
