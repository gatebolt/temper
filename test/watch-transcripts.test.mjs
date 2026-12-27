import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fakeBin } from './helpers/fake-bin.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { runCycle } from '../lib/watch/cycle.ts';
import { runWatcher } from '../lib/watch.ts';
import { BRANCH, DONE, FAILS, GOOD_WORK, HANG, report, SKILLS, teamScript } from './helpers/build-rig.mjs';
import {
  BOT_PASSWORD, TOKEN, botKeys, buildNextCard, entriesOf, everyRole, fake, git, landingCard, sessionIdOf, sessionTickets, setup, story,
  uploadedText,
} from './helpers/watch-setup.mjs';

const keptTranscript = (t, id) => join(t.state, 'transcripts', 'KAN-1', `${id}.jsonl`);
const uploadNamed = (ending) => fake.state.uploads.find(({ filename }) => filename.endsWith(ending));
function assertNowhere(t, token) {
  const files = fake.state.uploads.map((upload) => [upload.filename, uploadedText(upload)]);
  const comments = t.comments('s').map((text) => [text.split('\n')[0], text]);
  for (const [where, text] of [...files, ...comments, ['events.log', t.events()]]) {
    assert.ok(!text.includes(token), `${token} in ${where}`);
  }
}

const scriptedRole = () => [
  { type: 'user', timestamp: '2026-12-16T12:00:00.000Z', message: { role: 'user', content: 'go' } },
  { type: 'assistant', timestamp: '2026-12-16T12:00:01.000Z', message: { role: 'assistant', model: 'claude-opus-5-5',
    content: [{ type: 'text', text: `build: one — hello, found ${BOT_PASSWORD}` }] } },
  { type: 'assistant', timestamp: '2026-12-16T12:00:02.000Z', message: { role: 'assistant', model: 'claude-opus-5-5',
    content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }] } },
  { type: 'user', timestamp: '2026-12-16T12:00:09.000Z', message: { role: 'user',
    content: [{ type: 'tool_result', tool_use_id: 't1', content: 'all pass' }] } },
].map((line) => `${JSON.stringify(line)}\n`).join('');

test("a role's transcript is kept on the VM and linked from REPORTS, with no Kaneo key sent to storage", async () => {
  const t = await setup({ cards: [story()], script: { '*': [{ transcript: scriptedRole() }, FAILS] } });
  await buildNextCard(t.opts);
  const id = sessionIdOf(t.calls()[0]);
  const kept = readFileSync(keptTranscript(t, id), 'utf8');
  assert.equal(kept, scriptedRole());
  const uploads = fake.state.uploads;
  assert.deepEqual(uploads.map((u) => [u.taskId, u.filename, u.contentType]), [
    [t.tasks.s.id, `${id}.start-message.md`, 'text/markdown'],
    [t.tasks.s.id, `${id}.log.md`, 'text/markdown'],
    [t.tasks.s.id, `${id}.jsonl.gz`, 'application/gzip'],
  ]);
  for (const { filename, headers } of uploads) assert.equal(headers.authorization, undefined, filename);
  const [, readable, raw] = uploads;
  assert.equal(uploadedText(raw), kept.replaceAll(BOT_PASSWORD, '[redacted]'));
  assert.match(uploadedText(readable), /^\d\d:\d\d:\d\d 💬 build: one — hello, found \[redacted\]$/m);
  assert.match(uploadedText(readable), /^\d\d:\d\d:\d\d ▶ .*npm test/m);
  assert.ok(!uploadedText(readable).includes(BOT_PASSWORD));
  for (const { filename, url } of [readable, raw]) {
    assert.ok(t.comment('s', 'REPORTS').includes(`Attached: [${filename}](${url})`), t.comment('s', 'REPORTS'));
  }
});

test('no uploaded transcript contains a key, the bot password or the GitHub token', async () => {
  const fromGh = 'gho_FROM-GH-AUTH-555';
  const fromEnv = 'ghp_FROM-ENV-444';
  const t = await setup({ cards: [story()], script: { '*': [
    { emit: `found ${BOT_PASSWORD}, ${TOKEN}, ${fromEnv} and ${fromGh}` }, { sh: 'cat "$TEMPER_KANEO_KEY_FILE"' }, FAILS] } });
  const ghDir = join(t.base, 'auth-gh');
  fakeBin(ghDir, 'gh', `#!/bin/sh\n[ "$1 $2" = "auth token" ] && echo ${fromGh}\n`);
  const env = { ...t.env, PATH: `${ghDir}:${t.env.PATH}`, GH_TOKEN: fromEnv };
  await buildNextCard({ ...t.opts, env });
  const roleKey = /key=([A-Za-z]{64})/.exec(readFileSync(keptTranscript(t, sessionIdOf(t.calls()[0])), 'utf8'))?.[1];
  assert.ok(roleKey, 'the role read its key into its transcript');
  assert.match(uploadedText(uploadNamed('.jsonl.gz')), /found \[redacted\], \[redacted\], \[redacted\] and \[redacted\]/);
  for (const secret of [BOT_PASSWORD, TOKEN, fromEnv, fromGh, roleKey, ...botKeys()]) assertNowhere(t, secret);
});

// `gh auth token` gives what `tokenFile` holds, and fails without it. `rotate` is a shell command that does what temper
// rotate does to it: a new token, and gh's own hosts.yml written. `rotateUnseen` leaves hosts.yml as it was.
function rotatingGh(t, first) {
  const dir = join(t.base, 'auth-gh');
  const tokenFile = join(t.base, 'gh-token');
  const hosts = join(t.home, '.config', 'gh', 'hosts.yml');
  mkdirSync(dirname(hosts), { recursive: true });
  writeFileSync(tokenFile, `${first}\n`);
  writeFileSync(hosts, 'first\n');
  fakeBin(dir, 'gh', `#!/bin/sh\n[ "$1 $2" = "auth token" ] && cat "${tokenFile}"\n`);
  return { opts: { ...t.opts, env: { ...t.env, PATH: `${dir}:${t.env.PATH}` } },
    rotate: (token) => `echo ${token} > "${tokenFile}"; echo "${token} rotated" > "${hosts}"`,
    rotateUnseen: (token) => `echo ${token} > "${tokenFile}"`, forget: `rm "${tokenFile}"` };
}
const OLD_GITHUB = 'github_pat_OLD111';
const NEW_GITHUB = 'github_pat_NEW222';
const SAYS_BOTH_TOKENS = [
  { emit: `found ${OLD_GITHUB} and ${NEW_GITHUB}` }, { stderr: `warning: ${OLD_GITHUB} and ${NEW_GITHUB}` },
];
function assertHidden(t) {
  assert.match(uploadedText(uploadNamed('.jsonl.gz')), /found \[redacted\] and \[redacted\]/);
  assert.equal(uploadedText(uploadNamed('.stderr.log')), 'warning: *** and ***\n');
  assert.match(t.comment('s', 'REPORTS'), /^error: warning: \*\*\* and \*\*\*$/m);
  assertNowhere(t, OLD_GITHUB);
  assertNowhere(t, NEW_GITHUB);
}

test('a GitHub token rotated between two roles is hidden in all that the second leaves', async () => {
  const t = await setup({ cards: [story({ key: 'first' }), story()] });
  const gh = rotatingGh(t, OLD_GITHUB);
  everyRole(t, [FAILS]);
  await buildNextCard(gh.opts);
  fake.state.uploads = [];
  execFileSync('/bin/sh', ['-c', gh.rotate(NEW_GITHUB)]);
  everyRole(t, [...SAYS_BOTH_TOKENS, { exit: 3 }]);
  await buildNextCard(gh.opts);
  assert.deepEqual(sessionTickets(t), ['KAN-1', 'KAN-2', 'KAN-2']);
  assert.match(t.needsYou('s')[0], /warning: \*\*\* and \*\*\*/);
  assertHidden(t);
});

for (const [what, rotate] of [['', 'rotate'], [', also when only gh knows of it', 'rotateUnseen']]) {
  test(`a GitHub token rotated while a role works is hidden in all that the role leaves${what}`, async () => {
    const t = await setup({ cards: [story()] });
    const gh = rotatingGh(t, OLD_GITHUB);
    everyRole(t, [{ sh: gh[rotate](NEW_GITHUB) }, ...SAYS_BOTH_TOKENS, { exit: 3 }]);
    await buildNextCard(gh.opts);
    assert.match(t.needsYou('s')[0], /warning: \*\*\* and \*\*\*/);
    const onBranch = git(['-C', t.clone(), 'log', '-p', BRANCH]);
    assert.match(onBranch, /^\+why: warning: \*\*\* and \*\*\*$/m);
    assert.doesNotMatch(onBranch, new RegExp(`${OLD_GITHUB}|${NEW_GITHUB}`));
    assertHidden(t);
  });
}

test('a GitHub token that only gh knows of is hidden in what a role leaves when the watcher stops at once', async () => {
  const t = await setup({ cards: [story()] });
  const gh = rotatingGh(t, OLD_GITHUB);
  const [rotated, said] = ['rotated', 'said'].map((name) => join(t.base, name));
  everyRole(t, [{ sh: `until [ -e '${rotated}' ]; do sleep 0.02; done` }, ...SAYS_BOTH_TOKENS, { sh: `touch '${said}'` }, HANG]);
  const controller = new AbortController();
  let isWatcherAsleep = false;
  const pollMs = () => {
    isWatcherAsleep = true;
    return 600_000;
  };
  const ended = runWatcher({ ...gh.opts, sleep: undefined, pollMs, signal: controller.signal });
  try {
    await waitFor(() => isWatcherAsleep && t.calls().length === 1, 'the role to be at work');
    execFileSync('/bin/sh', ['-c', gh.rotateUnseen(NEW_GITHUB)]);
    writeFileSync(rotated, '');
    await waitFor(() => existsSync(said), 'the role to say the token');
  } finally {
    writeFileSync(rotated, '');
    controller.abort();
    await ended;
  }
  assertHidden(t);
});

test('a GitHub token rotated while the watcher lands a card is hidden in what it posts of that', async () => {
  const t = await setup({ cards: [landingCard] });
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
  const t = await setup({ cards: [story()] });
  const gh = rotatingGh(t, OLD_GITHUB);
  const work = {
    'architect card': [...SKILLS, { sh: gh.forget }, { emit: `hello, found ${OLD_GITHUB}` }, ...GOOD_WORK['architect card'].slice(0, -1),
      report(0, ['Designed the CSV export', `Found ${OLD_GITHUB}`]), DONE],
    'tech-lead card': [FAILS],
  };
  writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work })));
  await buildNextCard(gh.opts);
  assert.equal(t.calls().length, 2, 'the next role started');
  assert.match(t.comment('s', 'REPORTS'), /summary: Found \*\*\*/);
  assert.match(uploadedText(uploadNamed('.jsonl.gz')), /hello, found \[redacted\]/);
  assertNowhere(t, OLD_GITHUB);
});
