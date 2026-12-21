import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { waitFor } from './helpers/wait-for.mjs';
import { runCycle } from '../lib/watch/cycle.ts';
import { BOT_PASSWORD, NAMES, blockedNote, count, done, esc, fake, git, initEvent, pluginOf, result, setup, updateDuringSession } from './helpers/watch-setup.mjs';

test('crash without result is Blocked with the exit code and the stderr line', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/2 — add the table' }, { stderr: `Error: bad config ${BOT_PASSWORD}` }, { exit: 3 }] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's',
    'Needs you: card session exited 3 — stderr: Error: bad config ***. Got to: KAN-1 build: task 1/2 — add the table'),
    t.comments('s').join('\n'));
  assert.match(t.events(), /^KAN-1 watch: blocked — card session exited 3 — stderr: Error: bad config \*\*\*$/m);
  assert.match(readFileSync(join(t.state, 'cards', 'KAN-1.stderr.log'), 'utf8'), /Error: bad config \*\*\*/);
});

test('an error result is treated like a crash', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': [{ errorResult: { input_tokens: 5, output_tokens: 6 } }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(blockedNote(t, 's', 'Needs you: card session exited 0 with an error result'), t.comments('s').join('\n'));
});

test('a session that ends without reaching an end state sends its card to Blocked', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [result()] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(blockedNote(t, 's', 'Needs you: card session ended at In Progress'), t.comments('s').join('\n'));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 1);
});

test('records tokens and cost in the card state and the cost in its session comment', async () => {
  const resultEvent = {
    total_cost_usd: 1.25,
    modelUsage: { a: { inputTokens: 10, outputTokens: 5, costUSD: 1 }, b: { inputTokens: 1000, outputTokens: 200 } },
  };
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Done' }, { resultEvent }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(t.comments('s').some((c) => /^🔧 temper: Session [0-9a-f-]{36} — Done\nTime \d+ min · tokens in 1010 \/ out 205 · cost \$1\.25 · fix round 0 of 3\n/.test(c)),
    t.comments('s').join('\n'));
  const state = t.cardState('KAN-1');
  assert.deepEqual(state.tokens, { input: 1010, output: 205 });
  assert.equal(state.costUsd, 1.25);
  assert.equal(state.fixRounds, 0);
});
const sessionComment = (t, key) => t.comments(key).find((c) => c.startsWith('🔧 temper: Session ')).split('\n');
const UPDATED = '⚠ temper was updated from 0.17.0 to 0.18.0 while this session was running, so it may have used files '
  + 'from both.';
const noteOf = (t, key) => t.comments(key).find((c) => c.includes('Moved to Blocked')) ?? '';

test('the session comment says which versions the card was built with', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [initEvent, ...done] } });
  const { pluginDir } = pluginOf(t, '0.17.0');
  await runCycle({ ...t.opts, pluginDir });
  const lines = sessionComment(t, 's');
  assert.match(lines[1], /^Time \d+ min · tokens in 1 \/ out 1 · cost unknown · /);
  assert.equal(lines[2], "temper 0.17.0, Claude Code 2.1.351, Superpowers 7.0.2, Matt's skills 1.3.1");
  assert.doesNotMatch(lines.join('\n'), /⚠/);
});

test('a version that is not known is written unknown', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  const { pluginDir } = pluginOf(t, null);
  await runCycle({ ...t.opts, pluginDir });
  assert.equal(sessionComment(t, 's')[2],
    "temper unknown, Claude Code unknown, Superpowers unknown, Matt's skills unknown");
});

test('a wrap-up\'s comment has the versions too', async () => {
  const t = await setup({
    cards: [{ key: 'init', type: 'initiative', column: 'In Progress' }, { key: 'e', type: 'epic', column: 'Done',
      parent: 'init' }],
    script: { '*': [initEvent, { label: 'wrapped' }, result()] },
  });
  await runCycle(t.opts);
  assert.match(sessionComment(t, 'init')[2], /, Claude Code 2\.1\.351, Superpowers 7\.0\.2, /);
});

// Each way the watcher Blocks a card after its session, with temper updated while the session ran.
test('a temper update during a session whose card is then Blocked is in the Needs you: note and the comment', async () => {
  for (const [how, card, script, limits, why] of [
    ['a session that ends too early', { type: 'story' }, [result()], {}, 'card session ended at In Progress'],
    ['a session that takes its card over its cost', { type: 'epic', column: 'Testing' }, [
      { board: ['card-create', { type: 'bug', title: 'flow breaks', column: 'Backlog' }] },
      { board: ['card-link', { source: '#2', target: '#1', type: 'blocks' }] },
      { move: 'In Progress' }, { resultEvent: { total_cost_usd: 9 } }],
      { cardCostLimitUsd: 5 }, 'budget exceeded — cost $9.00 of $5.00'],
    ['a wrap-up that leaves no label', { type: 'initiative', column: 'In Progress' }, [result()], {},
      'the wrap-up session ended without labelling the Initiative wrapped'],
  ]) {
    const t = await setup({ cards: [{ key: 's', ...card }, ...(card.type === 'initiative'
      ? [{ key: 'e', type: 'epic', column: 'Done', parent: 's' }] : [])], script: { '*': script }, limits });
    const plugin = pluginOf(t, '0.17.0');
    updateDuringSession(t, plugin, '0.18.0');
    assert.equal(await runCycle({ ...t.opts, pluginDir: plugin.pluginDir }), 'ran');
    assert.ok(noteOf(t, 's').includes(`Needs you: ${why}`), t.comments('s').join('\n'));
    assert.equal(noteOf(t, 's').split('\n').at(-1), UPDATED, how);
    assert.equal(sessionComment(t, 's')[3], UPDATED, how);
    await fake.close();
  }
});

test('a temper update during a session that Blocked its own card is only in the session comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Blocked' }, result()] } });
  const plugin = pluginOf(t, '0.17.0');
  updateDuringSession(t, plugin, '0.18.0');
  await runCycle({ ...t.opts, pluginDir: plugin.pluginDir });
  assert.equal(t.comments('s').filter((c) => c.includes(UPDATED)).length, 1);
  assert.equal(sessionComment(t, 's')[3], UPDATED);
});

test('a version on disk that can not be read at the end of a session is not called an update', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [result()] } });
  const plugin = pluginOf(t, '0.17.0');
  updateDuringSession(t, plugin, null);
  await runCycle({ ...t.opts, pluginDir: plugin.pluginDir });
  assert.doesNotMatch(sessionComment(t, 's').join('\n'), /⚠/);
  assert.doesNotMatch(noteOf(t, 's'), /⚠/);
});

// How the session ends makes no difference: there is no card left to Block or comment on.
test('a card deleted from the board during its session is noted, and the cycle goes on', async () => {
  for (const [how, card, end, limits] of [
    ['ends well', { type: 'story' }, [result()], {}],
    ['crashes', { type: 'story' }, [{ exit: 3 }], {}],
    ['stalls', { type: 'story' }, [{ sleep: 20_000 }], { stallMs: 1000 }],
    ['wraps up an Initiative', { type: 'initiative', column: 'In Progress' }, [result()], {}],
  ]) {
    const t = await setup({ cards: [{ key: 's', ...card }, ...(card.type === 'initiative'
      ? [{ key: 'e', type: 'epic', column: 'Done', parent: 's' }] : [])], other: [{ key: 'o', type: 'story' }],
      script: { 'KAN-1': [{ sleep: 400 }, ...end], '*': done }, limits });
    const { id } = t.tasks.s;
    const running = runCycle(t.opts);
    await waitFor(() => t.calls().length, 'the card session');
    fake.state.tasks = fake.state.tasks.filter((x) => x.id !== id);
    const before = fake.state.comments.length;
    assert.equal(await running, 'ran', how);
    assert.equal(fake.state.comments.length, before, how);
    assert.equal(count(t.events(), 'KAN-1 watch: note — deleted from the board during its session; nothing to Block or '
      + 'comment on\n'), 1, t.events());
    assert.doesNotMatch(t.events(), /failed/);
    const logged = readFileSync(join(t.state, 'sessions.jsonl'), 'utf8').trimEnd().split('\n').map(JSON.parse);
    assert.deepEqual(logged.map((l) => [l.ticket, l.outcome]), [['KAN-1', 'deleted']], how);
    assert.equal(t.status().current, null);
    assert.equal(await runCycle(t.opts), 'ran');
    assert.deepEqual(t.prompts().slice(1), ['/temper:card APP-1 base=main']);
    await fake.close();
  }
});

test('each session leaves one session comment with its commits, files, check, fix round and keys', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [
    { worktree: 'kan-1-add-thing' }, { commit: 'feat: one' }, { emit: 'check: verdict — clean' },
    { label: 'ready-to-land' }, { result: { input_tokens: 1, output_tokens: 1 } }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const mine = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.equal(mine.length, 1, t.comments('s').join('\n'));
  const [text] = mine;
  const id = t.cardState('KAN-1').sessions[0];
  assert.match(text, new RegExp(`^🔧 temper: Session ${id} — ready to land\\nTime \\d+ min · tokens in 1 / out 1 · cost unknown · fix round 0 of 3\\n`));
  assert.match(text, /\nCommits:\n[0-9a-f]+ feat\(KAN-1\): one\n/);
  assert.match(text, /\nFiles changed: 1: feat-one\.txt\n/);
  assert.match(text, /\nCheck: clean\n/);
  assert.match(text, new RegExp(`\\nKeys: ${esc(NAMES.session('KAN-1', id))} \\(id \\S+, starts \\S+\\) \\S+ → \\S+\\n`));
  assert.match(text, new RegExp(`\\nTranscript: \\[${id}\\.jsonl\\.gz\\]\\(\\S+\\), \\[${id}\\.log\\.md\\]\\(\\S+\\)$`));
});

test("the session comment's check comes from the verdict the session commented, with no progress line", async () => {
  const verdict = (result) => ({ board: ['card-comment', { ref: 'KAN-1',
    markdown: `## Check verdict\n\n- Result: ${result}\n- Commit: abc1234, tree clean` }] });
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [
    { worktree: 'kan-1-add-thing' }, { commit: 'feat: one' }, verdict('not clean'), verdict('clean'),
    { label: 'ready-to-land' }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [text] = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.match(text, /\nCheck: clean\n/);
});

test('a verdict commented before the session started is not its check; the progress line is the fallback', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [
    { worktree: 'kan-1-add-thing' }, { commit: 'feat: one' }, { emit: 'check: verdict — not clean' },
    { label: 'ready-to-land' }] } });
  await t.kan.board.comment('KAN-1', '## Check verdict\n\n- Result: clean');
  assert.equal(await runCycle(t.opts), 'ran');
  const [text] = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.match(text, /\nCheck: not clean\n/);
});

test("a card session's commits carry the conventional title and trailers", async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [
    { worktree: 'kan-1-add-thing' }, { commit: 'feat: one' }, { label: 'ready-to-land' }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const id = t.cardState('KAN-1').sessions[0];
  const msg = git(['-C', t.clone(), 'log', '-1', '--format=%B', 'refs/heads/feat/kan-1-add-thing']);
  assert.equal(msg, `feat(KAN-1): one\n\nTemper-Card: KAN-1\nTemper-Sessions: ${id}`);
});

test("a clone with its own core.hooksPath still gets the card's title and trailers, and runs its own hooks",
  async () => {
    const t = await setup({ cards: [{ key: 's', type: 'story' }] });
    const log = join(t.base, 'own-hooks.log');
    const hook = (name, line) => `printf '#!/bin/sh\\n${line} >> ${log}\\n' > .husky/${name}`;
    writeFileSync(join(t.base, 'script.json'), JSON.stringify({ '*': [
      { worktree: 'kan-1-add-thing' },
      { sh: ['mkdir -p .husky', hook('pre-commit', 'echo pre-commit'), hook('commit-msg', 'head -n 1 "$1"'),
        'chmod +x .husky/pre-commit .husky/commit-msg', 'git config core.hooksPath .husky'].join(' && ') },
      { commit: 'feat: one' }, { label: 'ready-to-land' }] }));
    assert.equal(await runCycle(t.opts), 'ran');
    const id = t.cardState('KAN-1').sessions[0];
    const msg = git(['-C', t.clone(), 'log', '-1', '--format=%B', 'refs/heads/feat/kan-1-add-thing']);
    assert.equal(msg, `feat(KAN-1): one\n\nTemper-Card: KAN-1\nTemper-Sessions: ${id}`);
    assert.equal(readFileSync(log, 'utf8'), 'pre-commit\nfeat(KAN-1): one\n');
  });
