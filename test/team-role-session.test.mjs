import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { hooksDir } from '../lib/paths.ts';
import { handoffName } from '../lib/team/core/handoff-name.ts';
import { noteText } from '../lib/team/core/note.ts';
import { retryNoteText } from '../lib/team/core/retry-note.ts';
import { startMessage } from '../lib/team/core/start-message.ts';
import { ROLES } from '../lib/team/core/types.ts';
import { roleSessionFiles } from '../lib/team/role-command.ts';
import { changesBetween, readSnapshots } from '../lib/team/worktree-snapshots.ts';
import { alive } from './helpers/alive.mjs';
import {
  assertKeyGone, cardsFilesOf, closeRoleRigs, ended, FILES_WHILE_RUNNING, gate, HANG, NOTE, openRoleRigs,
  pauseCleanUp, RESULT, rig, ROOT, temporaryFoldersOf,
} from './helpers/role-rig.mjs';
import { longCall } from './helpers/quiet-role.mjs';
import { waitFor } from './helpers/wait-for.mjs';

const NO_CONTEXT = { peakTokens: 0, windowTokens: null, compactions: [] };

before(openRoleRigs);
after(closeRoleRigs);

const brief = (name) => readFileSync(join(ROOT, 'lib', 'team', 'briefs', `${name}.md`), 'utf8');

function runHook(settingsFile, bin, input) {
  const { hooks } = JSON.parse(readFileSync(settingsFile, 'utf8'));
  const hook = hooks.PreToolUse.flatMap((group) => group.hooks).find(({ command }) => command.includes(bin));
  assert.ok(hook, `no hook runs ${bin}`);
  const { status, stdout, stderr } = spawnSync('/bin/sh', ['-c', hook.command],
    { input: JSON.stringify(input), encoding: 'utf8' });
  assert.equal(status, 0, stderr);
  return stdout;
}

function guardDecision(settingsFile, cwd, command) {
  const input = { tool_name: 'Bash', tool_input: { command }, cwd, hook_event_name: 'PreToolUse' };
  const stdout = runHook(settingsFile, 'temper-guard', input);
  return stdout.trim() ? JSON.parse(stdout).hookSpecificOutput : null;
}

// Each test has a repo, a home and sessions of its own.
describe('a role session', { concurrency: 4 }, () => {
  for (const role of ROLES) {
    test(`the ${role} starts with the start message the core builds`, async () => {
      const t = rig();
      const session = await t.start([RESULT], t.orderFor({ role }));
      const expected = startMessage({ shared: brief('shared'), role: brief(role) }, session.order.invocation);
      assert.equal((await t.callOf(session)).argv[1], expected);
      assert.equal(session.startMessage, expected);
      await ended(session);
    });
  }

  test("claude gets today's flags and then the model, in the worktree, for the card", async () => {
    const t = rig();
    const session = await t.start([RESULT]);
    const { sessionId } = session.order.invocation;
    const { argv, cwd, env } = await t.callOf(session);
    assert.deepEqual(argv, [
      '-p', session.startMessage, '--session-id', sessionId,
      '--settings', roleSessionFiles(t.options, sessionId).settings, '--setting-sources', 'user', '--strict-mcp-config',
      '--permission-mode', 'bypassPermissions', '--output-format', 'stream-json', '--verbose', '--plugin-dir', ROOT,
      '--model', 'sonnet',
    ]);
    assert.equal(cwd, t.worktree);
    assert.equal(env.TEMPER_CARD, 'KAN-12');
    assert.equal(env.TEMPER_KANEO_PROJECT, 'p_1');
    assert.equal(basename(env.TEMPER_KANEO_KEY_FILE), sessionId);
    await ended(session);
  });

  test('a session that looks at another role only reads there, and takes no lock of git', async () => {
    const t = rig();
    const looksAt = join(dirname(t.worktree), 'kan-1-other');
    mkdirSync(looksAt);
    const look = await t.start([HANG], { ...t.orderFor({ role: 'investigator' }), looksAt });
    const other = await t.start([HANG]);
    const settingsOf = ({ order }) => roleSessionFiles(t.options, order.invocation.sessionId).settings;
    const touch = `touch ${join(looksAt, 'a')}`;
    assert.equal(guardDecision(settingsOf(look), t.worktree, touch)?.permissionDecision, 'deny');
    assert.equal(guardDecision(settingsOf(other), t.worktree, touch), null);
    assert.equal((await t.callOf(look)).env.GIT_OPTIONAL_LOCKS, '0');
    assert.equal((await t.callOf(other)).env.GIT_OPTIONAL_LOCKS, undefined);
    await Promise.all([look.stop(), other.stop()]);
  });

  test('a role and a look at it get the context limit in use, over the one in the environment of the watcher', async () => {
    const t = rig();
    t.options.limits.contextTokens = 150_000;
    t.options.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = '400000';
    const engineer = await t.start([HANG]);
    const look = await t.start([HANG], { ...t.orderFor({ role: 'investigator' }), looksAt: t.worktree });
    for (const session of [engineer, look]) {
      const { argv } = await t.callOf(session);
      const { env } = JSON.parse(readFileSync(argv[argv.indexOf('--settings') + 1], 'utf8'));
      assert.equal(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, '150000', session.order.invocation.role);
    }
    await Promise.all([engineer.stop(), look.stop()]);
  });

  test('the start does not wait for the session, and poll says it runs', async () => {
    const t = rig();
    t.options.now = () => 1000;
    const order = t.orderFor();
    const session = await t.start([HANG], order);
    assert.deepEqual(session.poll(), { state: 'running', lastActivityAt: 1000, context: NO_CONTEXT, runningNow: null });
    assert.equal(session.order, order);
    await session.stop();
  });

  test('poll says which call has no result yet', async () => {
    const t = rig();
    const call = longCall(t, 'pnpm test');
    const session = await t.start([call.action, HANG]);
    await waitFor(() => session.poll().runningNow === 'pnpm test', 'the call');
    call.end();
    await waitFor(() => session.poll().runningNow === null, 'its result');
    await session.stop();
  });

  test('the note is at every path the start message gives for it', async () => {
    const t = rig();
    const session = await t.start([HANG], t.orderFor({ note: NOTE }));
    const paths = [...session.startMessage.matchAll(/`([^`\s]*\/notes\/[^`\s]*)`/g)].map(([, path]) => path);
    assert.ok(paths.length > 0);
    for (const path of paths) assert.equal(readFileSync(join(t.worktree, path), 'utf8'), noteText(NOTE));
    await session.stop();
  });

  test('every path a start message names is where that file is, from one role to the next', async () => {
    const t = rig();
    const roles = [
      'researcher', 'architect', 'tech-lead', 'engineer', 'reviewer', 'tech-writer', 'qa', 'check', 'investigator',
    ];
    assert.deepEqual([...roles].sort(), [...ROLES].sort());
    const handoffs = {};
    for (const role of roles) {
      const session = await t.start([RESULT], t.orderFor({ role, engineerHandoff: handoffs.engineer }));
      const { sessionId } = session.order.invocation;
      const { cwd } = await t.callOf(session);
      const named = [...session.startMessage.matchAll(/`(\.scratch\/[^`]+)`/g)].map(([, path]) => path);
      const toWrite = [...session.startMessage.matchAll(/(?:write (?:it )?|notes |handoff |copy |screenshot )at `([^`]+)`/gi)]
        .map(([, path]) => path);
      const handoff = `.scratch/export-csv/handoffs/${handoffName({ task: 1, role, round: 1, sessionId })}`;
      assert.ok(toWrite.includes(handoff), `the ${role}'s handoff, in ${toWrite}`);
      handoffs[role] = handoff;
      if (role === 'reviewer') assert.ok(named.includes(handoffs.engineer), `the Engineer's handoff, in ${named}`);
      for (const path of named.filter((name) => !toWrite.includes(name))) {
        assert.ok(existsSync(join(cwd, path)), `no role wrote ${path}, which the ${role} is told to read`);
      }
      for (const path of toWrite) {
        const file = join(cwd, path.replace('<short-name>', 'csv-quoting'));
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, '');
      }
      await ended(session);
    }
  });

  for (const [gates, limit] of [
    [['pnpm typecheck', 'pnpm lint', 'pnpm test'], '3600000'],
    [['pnpm test'], '1200000'],
    [[], '1200000'],
  ]) {
    test(`with ${gates.length} gates one Bash call may take ${limit} ms`, async () => {
      const t = rig();
      const session = await t.start([RESULT], t.orderFor({ gates }));
      assert.equal((await t.callOf(session)).env.BASH_MAX_TIMEOUT_MS, limit);
      await ended(session);
    });
  }

  test('one Bash call of QA may take 3 hours, whatever the gates', async () => {
    const t = rig();
    const session = await t.start([RESULT], t.orderFor({ role: 'qa', gates: ['pnpm test'] }));
    assert.equal((await t.callOf(session)).env.BASH_MAX_TIMEOUT_MS, '10800000');
    await ended(session);
  });

  test('a second try with no job note still has its reason on disk, at the path the message gives', async () => {
    const t = rig();
    const refused = {
      reason: 'handoff-refused', to: 'engineer', about: { role: 'engineer', task: 1, round: 1 }, why: 'tests is missing',
    };
    const session = await t.start([RESULT], t.orderFor({ retryNotes: [refused] }));
    const { notePath } = session.order.invocation;
    assert.ok(session.startMessage.includes(`Read the note at \`${notePath}\``), session.startMessage);
    await ended(session);
    assert.equal(readFileSync(join(t.worktree, notePath), 'utf8'), retryNoteText(refused));
  });

  test('the note is still there after the session', async () => {
    const t = rig();
    const session = await t.start([RESULT], t.orderFor({ note: NOTE }));
    await ended(session);
    assert.equal(readFileSync(join(t.worktree, session.order.invocation.notePath), 'utf8'), noteText(NOTE));
  });

  test('without a note there is no notes folder', async () => {
    const t = rig();
    const session = await t.start([HANG]);
    assert.equal(existsSync(join(t.worktree, '.scratch', 'export-csv', 'notes')), false);
    await session.stop();
  });

  for (const [how, actions, filesLeft] of [
    ['a normal end', [RESULT], []],
    ['a crash', [{ exit: 3 }], []],
    ['a crash that wrote to stderr', [{ stderr: 'it broke' }, { exit: 3 }], ['stderr.log']],
  ]) {
    test(`TMPDIR is an empty folder of its own, and only an error log is left after ${how}`, async () => {
      const t = rig();
      const { closed, open } = gate(t);
      const session = await t.start([closed, ...actions], t.orderFor({ note: NOTE }));
      const { sessionId } = session.order.invocation;
      const { env } = await t.callOf(session);
      assert.equal(dirname(env.TMPDIR), tmpdir());
      assert.deepEqual(temporaryFoldersOf(sessionId), [basename(env.TMPDIR)]);
      assert.deepEqual(readdirSync(env.TMPDIR), []);
      assert.ok(t.hasKeyFile(sessionId) && t.hasKeyInKaneo(sessionId));
      assert.deepEqual(cardsFilesOf(t, sessionId), FILES_WHILE_RUNNING);
      writeFileSync(join(env.TMPDIR, 'throwaway'), 'x');
      open();
      await ended(session);
      assert.deepEqual(temporaryFoldersOf(sessionId), []);
      assertKeyGone(t, session.order);
      assert.deepEqual(cardsFilesOf(t, sessionId), filesLeft);
    });
  }

  test("only the Engineer's session is told that test commands run alone", async () => {
    const t = rig();
    const engineer = await t.start([HANG], t.orderFor({ role: 'engineer' }));
    const reviewer = await t.start([HANG], t.orderFor({ role: 'reviewer' }));
    const contextOf = ({ order }) => {
      const { settings } = roleSessionFiles(t.options, order.invocation.sessionId);
      return JSON.parse(readFileSync(settings.replace(/json$/, 'context.json'), 'utf8'));
    };
    assert.equal(contextOf(engineer).testsRunAlone, true);
    assert.equal(Object.hasOwn(contextOf(reviewer), 'testsRunAlone'), false);
    await Promise.all([engineer.stop(), reviewer.stop()]);
  });

  test('the guard its settings name refuses a board write and allows a read', async () => {
    const t = rig();
    const session = await t.start([HANG]);
    const { settings } = roleSessionFiles(t.options, session.order.invocation.sessionId);
    const write = guardDecision(settings, t.worktree, 'temper-board card-move --json \'{"ref":"KAN-12","column":"Done"}\'');
    assert.equal(write?.permissionDecision, 'deny');
    assert.equal(write.permissionDecisionReason, 'temper guard: Only temper changes the board. You can read cards, but '
      + 'not move, label or comment on them. Put what you want to say in your handoff.');
    assert.equal(guardDecision(settings, t.worktree, 'temper-board card-get --json \'{"ref":"KAN-12"}\''), null);
    await session.stop();
  });

  test('the hook its settings name saves the files before a command, and the record outlives the session', async () => {
    const t = rig();
    const session = await t.start([HANG]);
    const { sessionId } = session.order.invocation;
    const { settings, snapshots } = roleSessionFiles(t.options, sessionId);
    writeFileSync(join(t.worktree, 'new.txt'), 'new\n');
    runHook(settings, 'temper-worktree-snapshot', { tool_use_id: 'toolu_1', tool_name: 'Bash', cwd: t.worktree });
    await session.stop();
    assert.deepEqual(cardsFilesOf(t, sessionId), ['snapshots.jsonl']);
    const { tree } = readSnapshots(snapshots).get('toolu_1');
    assert.deepEqual(changesBetween(t.worktree, 'HEAD', tree), [{ file: 'new.txt', status: 'A' }]);
  });

  test('a role gets no GitHub token, only the user\'s git identity, the commit hooks and Safety Net', async () => {
    const t = rig();
    mkdirSync(t.options.home, { recursive: true });
    writeFileSync(join(t.options.home, '.gitconfig'),
      '[user]\n\tname = Real Name\n\temail = real@example.com\n[credential]\n\thelper = !gh auth git-credential\n');
    const session = await t.start([HANG]);
    const { env } = await t.callOf(session);
    assert.equal(env.GH_TOKEN, undefined);
    assert.equal(readFileSync(env.GIT_CONFIG_GLOBAL, 'utf8'),
      '[user]\n\tname = "Real Name"\n\temail = "real@example.com"\n');
    assert.equal(env.GIT_CONFIG_NOSYSTEM, '1');
    assert.deepEqual([env.GIT_CONFIG_COUNT, env.GIT_CONFIG_KEY_0, env.GIT_CONFIG_VALUE_0],
      ['1', 'core.hooksPath', hooksDir(t.options.home)]);
    const { settings } = roleSessionFiles(t.options, session.order.invocation.sessionId);
    const [safetyNet] = JSON.parse(readFileSync(settings, 'utf8')).hooks.PreToolUse[0].hooks;
    assert.ok(safetyNet.command.includes(join(t.base, 'safety-net', 'node_modules')), safetyNet.command);
    await session.stop();
  });

  test('a normal end gives its exit, times, usage, versions and key, the same at every poll', async () => {
    const t = rig();
    let clock = 1000;
    t.options.now = () => clock;
    const { closed, open } = gate(t);
    const init = { type: 'system', subtype: 'init', claude_code_version: '2.1.355' };
    const session = await t.start([{ raw: JSON.stringify(init) }, { stderr: 'a warning' }, closed, RESULT]);
    clock = 5000;
    open();
    const end = await ended(session);
    const { keys, usage, ...rest } = end;
    assert.deepEqual(rest, {
      state: 'ended', exit: { code: 0, signal: null }, stoppedByWatcher: false, cause: null, reportedError: false, errorText: '',
      versions: { claude: '2.1.355', superpowers: null, skills: null }, context: NO_CONTEXT, startedAt: 1000,
      endedAt: 5000,
    });
    assert.equal(usage.input_tokens, 5);
    assert.equal(usage.output_tokens, 7);
    assert.equal(keys.length, 1);
    assert.ok(keys[0].deletedAt);
    assert.equal(session.poll(), end);
  });

  test('a crash gives its exit code, its last error line and the tokens in its transcript', async () => {
    const t = rig();
    const end = await ended(await t.start([{ prompt: 400 }, { raw: 'stray' }, { stderr: 'it broke' }, { exit: 3 }]));
    assert.deepEqual(end.exit, { code: 3, signal: null });
    assert.equal(end.reportedError, null);
    assert.equal(end.errorText, 'it broke');
    assert.equal(end.usage.input_tokens, 400);
  });

  test('a crash with no transcript has unknown usage', async () => {
    const t = rig();
    const end = await ended(await t.start([{ prompt: 400 }, { transcript: null }, { exit: 3 }]));
    assert.equal(end.usage, null);
  });

  test('a transcript that can not be read leaves the usage unknown, with a note', async () => {
    const t = rig();
    const aFolderInItsPlace = { sh: 'mkdir "$(ls -d "$HOME"/.claude/projects/*)/$TEMPER_SESSION_ID.jsonl"' };
    const end = await ended(await t.start([{ transcript: null }, aFolderInItsPlace, { exit: 3 }]));
    assert.deepEqual(end.exit, { code: 3, signal: null });
    assert.equal(end.usage, null);
    assert.ok(t.posts.some((line) => line.startsWith('KAN-12 engineer: note — could not read its tokens: ')), t.posts.join('\n'));
  });

  const EARLY_REPORT = { resultEvent: { usage: { input_tokens: 5, output_tokens: 7 }, total_cost_usd: 0.5 } };

  test('a crash after an early report gives the tokens in its transcript, and no cost', async () => {
    const end = await ended(await rig().start([EARLY_REPORT, { prompt: 90_000 }, { exit: 3 }]));
    assert.equal(end.reportedError, null);
    assert.equal(end.usage.input_tokens, 90_000);
    assert.equal(end.usage.cost_usd, null);
  });

  test('a crash after an early report gives what that report said when there is no transcript', async () => {
    const actions = [EARLY_REPORT, { prompt: 90_000 }, { transcript: null }, { exit: 3 }];
    const end = await ended(await rig().start(actions));
    assert.equal(end.reportedError, null);
    assert.equal(end.usage.input_tokens, 5);
    assert.equal(end.usage.cost_usd, 0.5);
  });

  for (const [what, actions, reportedError, errorText] of [
    ['the final report', [{ stderr: 'a warning' }, { resultEvent: { is_error: true, result: 'Too long' } }], true, 'Too long'],
    ['stderr when the final report gives none', [{ stderr: 'it broke' }, { errorResult: {} }], true, 'it broke'],
    ['a stray output line when stderr is empty', [{ raw: 'no such option' }, { exit: 1 }], null, 'no such option'],
    ['nowhere when nothing was said', [{ exit: 1 }], null, ''],
    ['stderr when the process fails after a good report',
      [{ resultEvent: { result: 'All done' } }, { stderr: 'it broke' }, { exit: 3 }], false, 'it broke'],
    ['nowhere when the session ended well', [{ stderr: 'a warning' }, { resultEvent: { result: 'All done' } }], false, ''],
  ]) {
    test(`the error text comes from ${what}`, async () => {
      const end = await ended(await rig().start(actions));
      assert.equal(end.reportedError, reportedError);
      assert.equal(end.errorText, errorText);
    });
  }

  test('a compaction shows while the session runs and at its end', async () => {
    const t = rig();
    const { closed, open } = gate(t);
    const session = await t.start([{ prompt: 30_000 }, { compact: 190_000 }, { compact: null }, closed, RESULT]);
    await waitFor(() => session.poll().context.compactions.length === 2, 'the compactions');
    const expected = {
      peakTokens: 190_000, windowTokens: null, compactions: [{ tokensBefore: 190_000 }, { tokensBefore: null }],
    };
    assert.equal(session.poll().state, 'running');
    assert.deepEqual(session.poll().context, expected);
    open();
    assert.deepEqual((await ended(session)).context, expected);
  });

  test('output moves the last activity on', async () => {
    const t = rig();
    let clock = 1000;
    t.options.now = () => clock;
    const { closed, open } = gate(t);
    const session = await t.start([closed, { emit: 'at work' }, HANG]);
    assert.equal(session.poll().lastActivityAt, 1000);
    clock = 2000;
    open();
    await waitFor(() => session.poll().lastActivityAt === 2000, 'the activity');
    await session.stop();
  });

  test('a session that reports and then carries on runs until its process ends', async () => {
    const t = rig();
    const { closed, open } = gate(t);
    const session = await t.start([{ errorResult: { output_tokens: 1 } }, { prompt: 10 }, closed, RESULT]);
    await waitFor(() => session.poll().context.peakTokens === 10, 'the work after the first report');
    assert.equal(session.poll().state, 'running');
    open();
    const end = await ended(session);
    assert.equal(end.reportedError, false);
    assert.equal(end.usage.output_tokens, 7);
  });

  test('what the session started can still print after its process has gone, and is read', async () => {
    const t = rig();
    t.options.limits.killGraceMs = 30_000;
    const processGone = join(t.base, 'process-gone');
    const session = await t.start([RESULT, { lateLine: 'more work', after: processGone }]);
    const { pid } = await t.callOf(session);
    await waitFor(() => !alive(pid), 'the process to go');
    writeFileSync(processGone, '');
    assert.equal((await ended(session)).reportedError, null, 'the report was not the last thing said');
  });

  test('the session is running until its clean-up has finished', async () => {
    const t = rig();
    const { cleanUpStarted, letItFinish } = pauseCleanUp(t);
    const session = await t.start([RESULT]);
    await cleanUpStarted;
    assert.equal(session.poll().state, 'running');
    letItFinish();
    await ended(session);
  });

  test('a temporary folder that can not be deleted is reported, and the rest is still gone', {
    skip: process.getuid() === 0,
  }, async (testContext) => {
    const t = rig();
    const lock = 'mkdir "$TMPDIR/locked" && touch "$TMPDIR/locked/file" && chmod 500 "$TMPDIR/locked"';
    const session = await t.start([{ sh: lock }, RESULT], t.orderFor({ note: NOTE }));
    const { TMPDIR } = (await t.callOf(session)).env;
    testContext.after(() => {
      chmodSync(join(TMPDIR, 'locked'), 0o700);
      rmSync(TMPDIR, { recursive: true });
    });
    await ended(session);
    const said = 'KAN-12 engineer: note — could not delete its temporary folder: ';
    assert.ok(t.posts.some((line) => line.startsWith(said) && line.length > said.length), t.posts.join('\n'));
    assertKeyGone(t, session.order);
    assert.deepEqual(cardsFilesOf(t, session.order.invocation.sessionId), []);
  });

  test('a clean-up goes on when posting throws', async () => {
    const t = rig();
    const { closed, open } = gate(t);
    const session = await t.start([closed, RESULT], t.orderFor({ note: NOTE }));
    t.options.post = () => {
      throw new Error('the disk is full');
    };
    open();
    const { sessionId } = session.order.invocation;
    const end = await ended(session);
    assert.equal(end.reportedError, false);
    assert.equal(end.keys.length, 1);
    assert.ok(end.keys[0].deletedAt);
    assertKeyGone(t, session.order);
    assert.deepEqual(temporaryFoldersOf(sessionId), []);
    assert.deepEqual(cardsFilesOf(t, sessionId), []);
  });

  test('a secret is redacted in the error log and in the error text', async () => {
    const t = rig();
    t.secrets.push('hunter2');
    const onStderr = await t.start([{ stderr: 'bad key hunter2' }, { exit: 1 }]);
    assert.equal((await ended(onStderr)).errorText, 'bad key ***');
    const { stderr } = roleSessionFiles(t.options, onStderr.order.invocation.sessionId);
    assert.equal(readFileSync(stderr, 'utf8'), 'bad key ***\n');
    const reported = await t.start([{ resultEvent: { is_error: true, result: 'refused hunter2' } }]);
    assert.equal((await ended(reported)).errorText, 'refused ***');
  });

  test('a secret is redacted in the note about a clean-up step that failed', async () => {
    const t = rig();
    t.secrets.push('hunter2');
    t.options.keys.endSession = async () => {
      throw new Error('Kaneo refused hunter2');
    };
    await ended(await t.start([RESULT]));
    const said = 'KAN-12 engineer: note — could not end its key: Kaneo refused ***';
    assert.ok(t.posts.includes(said), t.posts.join('\n'));
  });

  test('a secret is redacted in a JSON line that was only half printed', async () => {
    const t = rig();
    t.secrets.push('pa"ss');
    const end = await ended(await t.start([{ raw: '{"key":"pa\\"ss' }, { exit: 1 }]));
    assert.equal(end.errorText, '{"key":"***');
  });
});
