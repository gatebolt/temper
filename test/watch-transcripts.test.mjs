import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { fakeBin } from './helpers/fake-bin.mjs';
import { alive } from './helpers/alive.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { runCycle } from '../lib/watch/cycle.ts';
import { tempDir } from './helpers/temp-dir.ts';
import { FIXTURE_FACTS, breakLineMidFile, installFixture } from './helpers/agent-tree-fixtures.ts';
import { BOT_PASSWORD, NAMES, TOKEN, blockedNote, botKeys, done, entriesOf, esc, fake, ready, result, setup, sleep } from './helpers/watch-setup.mjs';

const sessionComments = (t) => t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
const keptTranscript = (t, id) => join(t.state, 'transcripts', 'KAN-1', `${id}.jsonl`);
const sessionLine = (t) => t.comments('s').find((c) => /^🔧 temper: Session /.test(c))?.split('\n').at(-1);
const gunzipped = (uploads) => gunzipSync(Buffer.concat(uploads.filter((u) => u.contentType === 'application/gzip')
  .map((u) => u.bytes))).toString('utf8');
const redactedKept = (kept) => kept.replaceAll(BOT_PASSWORD, '[redacted]');

// A session that says a progress line holding a secret, then runs a command.
const scriptedSession = () => [
  { type: 'user', timestamp: '2026-12-16T12:00:00.000Z', message: { role: 'user', content: 'go' } },
  { type: 'assistant', timestamp: '2026-12-16T12:00:01.000Z', message: { role: 'assistant', model: 'claude-opus-5-5',
    content: [{ type: 'text', text: `build: one — hello, found ${BOT_PASSWORD}` }] } },
  { type: 'assistant', timestamp: '2026-12-16T12:00:02.000Z', message: { role: 'assistant', model: 'claude-opus-5-5',
    content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }] } },
  { type: 'user', timestamp: '2026-12-16T12:00:09.000Z', message: { role: 'user',
    content: [{ type: 'tool_result', tool_use_id: 't1', content: 'all pass' }] } },
].map((line) => `${JSON.stringify(line)}\n`).join('');
const rawUploads = () => fake.state.uploads.filter((u) => u.contentType === 'application/gzip');

test('a session\'s transcript is kept on the VM and linked from its comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ transcript: scriptedSession() }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const id = t.cardState('KAN-1').sessions[0];
  const kept = readFileSync(keptTranscript(t, id), 'utf8');
  assert.match(kept, /build: one — hello/);
  const uploads = fake.state.uploads;
  assert.deepEqual(uploads.map((u) => [u.taskId, u.filename, u.contentType]),
    [[t.tasks.s.id, `${id}.jsonl.gz`, 'application/gzip'], [t.tasks.s.id, `${id}.log.md`, 'text/markdown']]);
  assert.equal(uploads[0].headers.authorization, undefined, 'no Kaneo key went to S3');
  assert.equal(gunzipped(uploads.slice(0, 1)), redactedKept(kept));
  const readable = uploads[1].bytes.toString('utf8');
  assert.match(readable, /^\d\d:\d\d:\d\d 💬 build: one — hello, found \[redacted\]$/m);
  assert.match(readable, /^\d\d:\d\d:\d\d ▶ .*npm test/m);
  assert.ok(!readable.includes(BOT_PASSWORD));
  assert.equal(sessionLine(t), `Transcript: [${id}.jsonl.gz](${uploads[0].url}), [${id}.log.md](${uploads[1].url})`);
  assert.match(sessionComments(t)[0], /^Summary:\n```\nSlowest commands:\n- 7 s · .*npm test/m);
  assert.equal(await t.column('s'), 'Done');
});

test('a secret cut short in the summary leaves none of itself in the comment', async () => {
  // The secret starts 66 characters in, so the summary's 80-character cut goes through it.
  const command = `${'echo padding '.repeat(5)}x`.padEnd(66, ' ') + `${BOT_PASSWORD} && sleep 600`;
  const lines = [
    { type: 'user', timestamp: '2026-12-16T12:00:00.000Z', message: { role: 'user', content: 'go' } },
    { type: 'assistant', timestamp: '2026-12-16T12:00:02.000Z', message: { role: 'assistant', model: 'claude-opus-5-5',
      content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command } }] } },
    { type: 'user', timestamp: '2026-12-16T12:10:02.000Z', message: { role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
  ].map((line) => `${JSON.stringify(line)}\n`).join('');
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ transcript: lines }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [comment] = sessionComments(t);
  assert.match(comment, /^- 10 min 00 s · echo padding .*\[redacted\]/m);
  for (let n = 8; n <= BOT_PASSWORD.length; n++) {
    assert.ok(!comment.includes(BOT_PASSWORD.slice(0, n)), `the comment holds ${BOT_PASSWORD.slice(0, n)}`);
  }
});

test('a readable record that can\'t be built leaves the raw upload and the comment intact', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { treeLimitBytes: 10 },
    script: { '*': [{ transcript: scriptedSession() }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const id = t.cardState('KAN-1').sessions[0];
  const uploads = fake.state.uploads;
  assert.deepEqual(uploads.map((u) => u.filename), [`${id}.jsonl.gz`]);
  assert.equal(sessionLine(t),
    `Transcript: [${id}.jsonl.gz](${uploads[0].url}); readable record not attached — session too large to read (0 MB)`);
  assert.match(t.events(), /^KAN-1 watch: note — readable record not attached: session too large to read \(0 MB\)$/m);
  assert.doesNotMatch(sessionComments(t)[0], /Summary/);
  assert.equal(await t.column('s'), 'Done');
});

test('the end-of-session comment carries the session\'s agent tree', async () => {
  const fixture = installFixture('nested', { configDir: tempDir('temper-tree-') });
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [comment] = sessionComments(t);
  assert.match(comment, /^Agents:\n```\n.*[✓✗⏳?] .+ · \d+ min · .+ · \d+ calls/m);
  assert.match(comment, /\n```\nSummary:\n```\n[^`]*\n```\n(?:.*\n)?Commits: /);
  assert.ok(comment.includes(FIXTURE_FACTS.nested.agents[0].name), 'a known agent is drawn');
});

test('a session with no agents gets no Agents block, even with an open call', async () => {
  const folder = tempDir('temper-tree-');
  const file = join(folder, 'root.jsonl');
  const dir = join(folder, 'root');
  mkdirSync(dir);
  writeFileSync(file, [
    { type: 'user', timestamp: '2026-12-16T12:00:00.000Z', message: { content: 'go' } },
    { type: 'assistant', timestamp: '2026-12-16T12:01:00.000Z', message: { model: 'claude-opus-5-5',
      content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'sleep 100' } }] } },
  ].map((line) => `${JSON.stringify(line)}\n`).join(''));
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ tree: { file, dir } }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [comment] = sessionComments(t);
  assert.doesNotMatch(comment, /Agents|now: /);
  assert.match(comment, /^Commits: /m);
});

test('a session too large to draw is a note, and the comment is still posted', async () => {
  const fixture = installFixture('nested', { configDir: tempDir('temper-tree-') });
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { treeLimitBytes: 1000 },
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [comment] = sessionComments(t);
  assert.match(comment, /^Agents: tree not drawn — session too large to draw \(\d+ MB\)$/m);
  assert.match(comment, /^Commits: /m);
  assert.equal(await t.column('s'), 'Done');
});

test('an unreadable tree is a note, and the comment is still posted', async () => {
  const fixture = installFixture('nested', { configDir: tempDir('temper-tree-') });
  breakLineMidFile(fixture.sessionFile, 1);
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [comment] = sessionComments(t);
  assert.match(comment, /^Agents: tree not drawn — .+$/m);
  assert.match(comment, /^Commits: /m);
  assert.equal(await t.column('s'), 'Done');
});

test('a large transcript is uploaded in parts', async () => {
  const limit = 200 * 1024;
  const text = `${randomBytes(500 * 1024).toString('base64')}\n`;
  const t = await setup({ cards: [{ key: 's', type: 'story' }], watch: JSON.stringify({ uploadLimitBytes: limit }),
    script: { '*': [{ transcript: text }, ...done] } });
  fake.state.uploadLimit = limit;
  assert.equal(await runCycle(t.opts), 'ran');
  const id = t.cardState('KAN-1').sessions[0];
  const uploads = rawUploads();
  assert.ok(uploads.length > 1, `${uploads.length} parts`);
  const names = uploads.map((u, i) => `${id}.jsonl.part${i + 1}of${uploads.length}.gz`);
  assert.deepEqual(uploads.map((u) => u.filename), names);
  assert.equal(gunzipped(uploads), text);
  assert.ok(sessionLine(t).startsWith(`Transcript: ${uploads.map((u) => `[${u.filename}](${u.url})`).join(', ')}`), sessionLine(t));
});

test('a failed upload is noted and the card still lands', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ worktree: 'kan-1-add-thing' }, { commit: 'feat: add thing' }, ...ready] } });
  fake.state.uploadFails = true;
  assert.equal(await runCycle(t.opts), 'ran');
  const id = t.cardState('KAN-1').sessions[0];
  assert.equal(sessionLine(t),
    `Transcript: not uploaded — storage unavailable; kept on the VM at ${keptTranscript(t, id)}`);
  assert.ok(existsSync(keptTranscript(t, id)));
  assert.match(t.events(), /^KAN-1 watch: note — transcript not uploaded: storage unavailable$/m);
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.ghState().prs.length, 1);
  assert.notEqual(await t.column('s'), 'Blocked');
});

test('a session stopped by a watcher shutdown still leaves its comment, with the VM copy of its transcript', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: one — hello' }, { sleep: 30_000 }] } });
  const controller = new AbortController();
  const running = runCycle({ ...t.opts, sleep: undefined, signal: controller.signal });
  await waitFor(() => t.events().includes('build: one — hello'), 'the session\'s first line');
  controller.abort();
  await running;
  const id = t.cardState('KAN-1').sessions[0];
  const mine = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.equal(mine.length, 1, t.comments('s').join('\n'));
  assert.match(mine[0], new RegExp(`^🔧 temper: Session ${id} — stopped\n`));
  assert.match(mine[0], new RegExp(`\\nKeys: ${esc(NAMES.session('KAN-1', id))} \\(id \\S+, starts \\S+\\) \\S+ → \\S+\\n`));
  assert.equal(sessionLine(t), `Transcript: on the VM at ${keptTranscript(t, id)}`);
  assert.deepEqual(fake.state.uploads, []);
});

test('a missing transcript is noted in the session comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  // Claude keeps its transcripts under CLAUDE_CONFIG_DIR when it is set; the fake writes under ~/.claude regardless.
  const env = { ...t.env, CLAUDE_CONFIG_DIR: join(t.base, 'claude-config') };
  assert.equal(await runCycle({ ...t.opts, env }), 'ran');
  assert.equal(sessionLine(t), 'Transcript: none found');
  assert.deepEqual(fake.state.uploads, []);
  assert.equal(await t.column('s'), 'Done');
});

test('no uploaded transcript contains a key, the bot password or the GitHub token', async () => {
  const fromGh = 'gho_FROM-GH-AUTH-555';
  const fromEnv = 'ghp_FROM-ENV-444';
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [
    { emit: `found ${BOT_PASSWORD}, ${TOKEN}, ${fromEnv} and ${fromGh}` }, { sh: 'cat "$TEMPER_KANEO_KEY_FILE"' },
    ...done] } });
  const ghDir = join(t.base, 'auth-gh');
  fakeBin(ghDir, 'gh', `#!/bin/sh\n[ "$1 $2" = "auth token" ] && echo ${fromGh}\n`);
  const env = { ...t.env, PATH: `${ghDir}:${t.env.PATH}`, GH_TOKEN: fromEnv };
  assert.equal(await runCycle({ ...t.opts, env }), 'ran');
  const id = t.cardState('KAN-1').sessions[0];
  const sessionKey = /key=([A-Za-z]{64})/.exec(readFileSync(keptTranscript(t, id), 'utf8'))?.[1];
  assert.ok(sessionKey, 'the session read its key into its transcript');
  const uploaded = gunzipped(fake.state.uploads);
  assert.match(uploaded, /found \[redacted\], \[redacted\], \[redacted\] and \[redacted\]/);
  for (const secret of [BOT_PASSWORD, TOKEN, fromEnv, fromGh, sessionKey, ...botKeys()]) {
    assert.ok(!uploaded.includes(secret), secret);
    assert.ok(!t.events().includes(secret), secret);
  }
});

// `gh auth token` gives what `tokenFile` holds, and fails without it. `rotate` is a shell command that does what temper
// rotate does to it: a new token, and gh's own hosts.yml written.
function rotatingGh(t, first) {
  const dir = join(t.base, 'auth-gh');
  const tokenFile = join(t.base, 'gh-token');
  const hosts = join(t.home, '.config', 'gh', 'hosts.yml');
  mkdirSync(dirname(hosts), { recursive: true });
  writeFileSync(tokenFile, `${first}\n`);
  writeFileSync(hosts, 'first\n');
  fakeBin(dir, 'gh', `#!/bin/sh\n[ "$1 $2" = "auth token" ] && cat "${tokenFile}"\n`);
  return { tokenFile, opts: { ...t.opts, env: { ...t.env, PATH: `${dir}:${t.env.PATH}` } },
    rotate: (token) => `echo ${token} > "${tokenFile}"; echo "${token} rotated" > "${hosts}"` };
}
const OLD_GITHUB = 'github_pat_OLD111';
const NEW_GITHUB = 'github_pat_NEW222';
const useScript = (t, script) => writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(script));
const sayingTokens = [{ worktree: 'kan-1-add-thing' }, { emit: `build: one — found ${OLD_GITHUB} and ${NEW_GITHUB}` },
  { stderr: `warning: ${OLD_GITHUB} and ${NEW_GITHUB}` }, { commit: `feat: add ${OLD_GITHUB} ${NEW_GITHUB}` }, ...done];
function assertHidden(t, ticket) {
  const stderr = readFileSync(join(t.state, 'cards', `${ticket}.stderr.log`), 'utf8');
  const comment = t.comments('s').findLast((c) => /^🔧 temper: Session /.test(c));
  assert.match(gunzipped(fake.state.uploads), /found \[redacted\] and \[redacted\]/);
  assert.match(stderr, /^warning: \*\*\* and \*\*\*$/m);
  assert.ok(t.events().includes(`${ticket} build: one — found *** and ***\n`), t.events());
  assert.match(comment, /^\S+ .*add \*\*\* \*\*\*/m);
  for (const token of [OLD_GITHUB, NEW_GITHUB]) {
    for (const text of [gunzipped(fake.state.uploads), stderr, t.events(), ...t.comments('s')]) {
      assert.ok(!text.includes(token), `${token} in ${text}`);
    }
  }
}

test('a GitHub token rotated between two sessions is hidden in all that the second leaves', async () => {
  const t = await setup({ cards: [{ key: 'first', type: 'story' }, { key: 's', type: 'story' }] });
  const gh = rotatingGh(t, OLD_GITHUB);
  useScript(t, { 'KAN-1': done, 'KAN-2': sayingTokens.map((a) => (a.worktree ? { worktree: 'kan-2-add-thing' } : a)) });
  assert.equal(await runCycle(gh.opts), 'ran');
  fake.state.uploads = [];
  execFileSync('/bin/sh', ['-c', gh.rotate(NEW_GITHUB)]);
  assert.equal(await runCycle(gh.opts), 'ran');
  assertHidden(t, 'KAN-2');
});

test('a GitHub token rotated during a session is hidden in all that the session leaves', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const gh = rotatingGh(t, OLD_GITHUB);
  useScript(t, { '*': [{ sh: gh.rotate(NEW_GITHUB) }, ...sayingTokens] });
  assert.equal(await runCycle(gh.opts), 'ran');
  assertHidden(t, 'KAN-1');
});

test('a GitHub token rotated during a session that crashes is not in the note that Blocks its card', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const gh = rotatingGh(t, OLD_GITHUB);
  // Only gh knows of the new one: the last line was read before the watcher did.
  useScript(t, { '*': [{ sh: `echo ${NEW_GITHUB} > "${gh.tokenFile}"` }, { emit: `build: one — found ${NEW_GITHUB}` },
    { exit: 3 }] });
  assert.equal(await runCycle(gh.opts), 'ran');
  assert.ok(blockedNote(t, 's', 'Got to: KAN-1 build: one — found ***'), t.comments('s').join('\n'));
  assert.ok(!t.comments('s').join('\n').includes(NEW_GITHUB));
});

test('a GitHub token rotated while the watcher lands a card is hidden in what it posts of that', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Progress', labels: ['ready-to-land'] }] });
  const gh = rotatingGh(t, OLD_GITHUB);
  const land = async () => {
    execFileSync('/bin/sh', ['-c', gh.rotate(NEW_GITHUB)]);
    throw new Error(`rejected ${OLD_GITHUB} and ${NEW_GITHUB}`);
  };
  await runCycle({ ...gh.opts, land });
  assert.match(t.events(), /^watch: note — landing KAN-1 failed: rejected \*\*\* and \*\*\*$/m);
  assert.deepEqual(entriesOf(t, 's', 'temper: landing').map((e) => e.description),
    ['temper: landing — failed: rejected [redacted] and [redacted]']);
});

test('a GitHub token that can not be read again keeps the ones known hidden, and the card goes on', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const gh = rotatingGh(t, OLD_GITHUB);
  useScript(t, { '*': [{ sh: `rm "${gh.tokenFile}"` }, { emit: `build: one — found ${OLD_GITHUB}` }, ...done] });
  assert.equal(await runCycle(gh.opts), 'ran');
  assert.equal(await runCycle(gh.opts), 'idle');
  assert.equal(await t.column('s'), 'Done');
  assert.match(gunzipped(fake.state.uploads), /found \[redacted\]/);
  assert.match(t.events(), /^KAN-1 build: one — found \*\*\*$/m);
});

test('a crashed session still gets its session comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ exit: 3 }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(t.comments('s').some((c) => /^🔧 temper: Session \S+ — crashed — 3\n/.test(c)), t.comments('s').join('\n'));
});

test('the old Duration comment is gone: tokens and cost are on the one session comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Done' }, result()] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(!t.comments('s').some((c) => /Duration \d+ min/.test(c)), t.comments('s').join('\n'));
  assert.equal(t.comments('s').filter((c) => /tokens (in|unknown)/.test(c)).length, 1, t.comments('s').join('\n'));
});

test('a session that lingers after labelling its card ready-to-land is stopped after the grace, and not Blocked',
  async () => {
  const pidFile = join(tempDir('temper-daemon-'), 'pid');
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], limits: { endGraceMs: 200 },
    script: { '*': [{ daemon: pidFile }, { label: 'ready-to-land' }, { sleep: 60_000 }] },
  });
  const dockerBin = join(t.base, 'dockerbin');
  fakeBin(dockerBin, 'docker');
  try {
    assert.equal(await runCycle({ ...t.opts, env: { ...t.env, PATH: `${dockerBin}:${t.env.PATH}` } }), 'ran');
    const pid = Number(readFileSync(pidFile, 'utf8'));
    await waitFor(() => !alive(pid), 'the detached child to die', { tries: 40 });
    const card = await t.card('s');
    assert.notEqual(card.column, 'Blocked');
    assert.ok(card.labels.includes('ready-to-land'));
    assert.match(t.events(), /^KAN-1 watch: ended — stopped the session 200 ms after the card's end state$/m);
    assert.match(readFileSync(join(dockerBin, 'docker.calls'), 'utf8'),
      /--filter label=com\.docker\.compose\.project=temper-kan-1-card/);
  } finally {
    try { process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL'); } catch { /* gone */ }
    rmSync(pidFile, { force: true });
  }
});

test('a stop gives the card session its kill grace, and leaves the card for the next watcher', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { killGraceMs: 5_000 } });
  const cleaned = join(t.base, 'cleaned');
  writeFileSync(join(t.base, 'script.json'), JSON.stringify({
    'KAN-1#1': [{ onTerm: { file: cleaned, ms: 300 } }, { sleep: 30_000 }], 'KAN-1#2': ready }));
  const controller = new AbortController();
  const running = runCycle({ ...t.opts, sleep: undefined, signal: controller.signal });
  await waitFor(() => t.calls().length, 'the card session');
  await sleep(200);
  controller.abort();
  await running;
  assert.equal(existsSync(cleaned), true, 'the session was killed before its SIGTERM handler finished');
  assert.equal(alive(t.calls()[0].pid), false);
  assert.equal(await t.column('s'), 'In Progress');
  rmSync(cleaned);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main', '/temper:card KAN-1 resume base=main']);
});
