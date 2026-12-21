import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fakeBin } from './helpers/fake-bin.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { MOVE_MARKER } from '../lib/board.ts';
import { withSession } from '../lib/kaneo-auth.ts';
import { keyNames } from '../lib/keys.ts';
import { BOT_RIGHTS, BOT_ROLE } from '../lib/rights.ts';
import { readVersion } from '../lib/version.ts';
import { UNSANDBOXED_WARNING, runCycle, runWatcher } from '../lib/watch.ts';
import { ROOT, TOKEN, BOT_EMAIL, BOT_PASSWORD, HOST, esc, NAMES, TAG, sleep, MIN, setup, result, ready, done, count, blockedNote, gunzipped, start, entriesOf, landing, fake } from './helpers/watch-setup.mjs';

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

const ownerToken = (r) => r.headers.authorization === `Bearer ${TOKEN}`;

const watcherKeys = () => fake.state.keysOf('u_bot').filter((k) => k.name.startsWith(`${TAG} watcher `));

const KEY_LINE = /^watch: key — created (temper-\S+ watcher \S+) \(id (\S+), starts (\S+)\), expires (\S+)$/m;

test('the watcher acts as AI Snr Dev: every request after start is made with a bot key', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], other: [{ key: 'o', type: 'story' }],
    script: { '*': [{ label: 'ready-to-land' }, result()] } });
  const made = keepKeys();
  const from = fake.requests.length;
  assert.equal(await runCycle(t.opts), 'ran');
  const mine = fake.requests.slice(from);
  assert.ok(mine.length > 10, `${mine.length} requests`);
  assert.equal(mine.filter(ownerToken).length, 0, 'a request used the user\'s key');
  for (const r of mine.filter((x) => x.path !== '/api/auth/sign-in/email')) {
    assert.equal(r.userId, 'u_bot', `${r.method} ${r.path}`);
  }
  // The board calls use the watcher's key or the card session's own, never a sign-in session's token.
  const [key] = watcherKeys();
  const session = made.find((k) => k.name === NAMES.session('KAN-1', sessionIdOf(t.calls()[0])));
  const rest = mine.filter((r) => !r.path.startsWith('/api/auth/'));
  assert.ok(rest.length > 0);
  for (const r of rest) assert.ok([key.key, session.key].includes(bearerOf(r)), `${r.method} ${r.path}`);
  assert.ok(rest.some((r) => bearerOf(r) === session.key), 'the session made its own board calls');
  assert.ok(t.comments('s').some((c) => c.startsWith(`${MOVE_MARKER} Moved to In Progress`)));
  assert.equal(fake.state.comments.find((c) => c.taskId === t.tasks.s.id).userId, 'u_bot');
});

test('the first events-log lines say acting as AI Snr Dev and log the watcher key, never the key itself', async () => {
  const t = await setup();
  assert.equal(await runCycle(t.opts), 'idle');
  const lines = t.events().split('\n');
  assert.equal(lines[0], 'watch: acting as AI Snr Dev (ai-snr-dev@gatebolt.com)');
  const [, name, id, start, expires] = KEY_LINE.exec(lines[1]) ?? [];
  const [key] = watcherKeys();
  assert.deepEqual([name, id, start, expires], [key.name, key.id, key.start, key.expiresAt], lines[1]);
  assert.match(name, new RegExp(`^${TAG} watcher \\d{10}$`));
  assert.ok(!t.events().includes(key.key));
  assert.deepEqual(t.status().actingAs, { name: 'AI Snr Dev', email: 'ai-snr-dev@gatebolt.com' });
  assert.deepEqual(t.status().skipped, []);
});

for (const [problem, spoil, said] of [
  ['a missing', (t) => rmSync(t.botFile), /~\/\.config\/temper\/kaneo-bot, and it is missing/],
  ['a too-open', (t) => chmodSync(t.botFile, 0o644), /chmod 600 ~\/\.config\/temper\/kaneo-bot/],
  ['an incomplete', (t) => writeFileSync(t.botFile, `url=${fake.url}\nemail=${BOT_EMAIL}\n`),
    /kaneo-bot has no password= line/],
]) {
  test(`${problem} kaneo-bot file refuses to start, waits, and never uses the user's key`, async () => {
    const t = await setup({ cards: [{ key: 's', type: 'story' }] });
    spoil(t);
    const from = fake.requests.length;
    const slept = [];
    await assert.rejects(runWatcher({ ...t.opts, sleep: (ms) => { slept.push(ms); return sleep(ms); } }), said);
    assert.deepEqual(slept, [5]);
    assert.match(t.events(), /^watch: refused — /m);
    assert.match(t.events(), said);
    assert.ok(!t.events().includes(BOT_PASSWORD));
    assert.equal(fake.requests.slice(from).filter(ownerToken).length, 0);
    assert.equal(t.calls().length, 0);
    assert.equal(existsSync(join(t.state, 'watch.pid')), false);
  });
}

test('a bot url Kaneo does not trust as an origin refuses to start, naming the url, not the password', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const other = fake.url.replace('127.0.0.1', 'localhost');
  writeFileSync(t.botFile, `url=${other}\nemail=${BOT_EMAIL}\npassword=bot-pass\n`);
  await assert.rejects(runWatcher({ ...t.opts, sleep: () => sleep(1) }),
    /INVALID_ORIGIN.*must be the address Kaneo is set up with/);
  assert.doesNotMatch(t.events(), /Check the email and password/);
});

test('a wrong bot password refuses to start', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  writeFileSync(t.botFile, `url=${fake.url}\nemail=${BOT_EMAIL}\npassword=wrong-pass-SECRET\n`);
  const from = fake.requests.length;
  const slept = [];
  await assert.rejects(runWatcher({ ...t.opts, sleep: (ms) => { slept.push(ms); return sleep(ms); } }),
    /could not sign in as ai-snr-dev@gatebolt\.com/);
  assert.deepEqual(slept, [5]);
  assert.match(t.events(), /^watch: refused — could not sign in as ai-snr-dev@gatebolt\.com: .*kaneo-bot/m);
  assert.ok(!t.events().includes('wrong-pass-SECRET'));
  assert.equal(fake.requests.slice(from).filter(ownerToken).length, 0);
  assert.equal(await t.column('s'), 'Ready');
});

test('ai-snr-dev invites are accepted at start; an invite with another role is not', async () => {
  const t = await setup();
  for (const ws of ['ws2', 'ws3']) fake.state.workspaces.push({ id: ws, name: ws });
  fake.state.invitations.push(
    { id: 'inv_a', organizationId: 'ws2', email: BOT_EMAIL, role: BOT_ROLE, status: 'pending' },
    { id: 'inv_b', organizationId: 'ws3', email: BOT_EMAIL, role: 'admin', status: 'pending' });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.ok(fake.state.members.some((m) => m.workspaceId === 'ws2' && m.userId === 'u_bot' && m.role === BOT_ROLE));
  assert.ok(!fake.state.members.some((m) => m.workspaceId === 'ws3' && m.userId === 'u_bot'));
  assert.equal(fake.state.invitations.find((i) => i.id === 'inv_b').status, 'pending');
  assert.match(t.events(), /^watch: joined workspace ws2 as ai-snr-dev$/m);
  assert.doesNotMatch(t.events(), /ws3/);
});

test("this host's leftover keys and key files are deleted at startup; any other key is left", async () => {
  const t = await setup();
  const login = { url: fake.url, email: BOT_EMAIL, password: BOT_PASSWORD };
  const sid = '0b1c2d3e-1234-4abc-8def-0123456789ab';
  const elsewhere = keyNames(`${HOST}-2`);
  const kept = ['other', 'temper KAN-1 s1', 'temper notes', elsewhere.watcher(0), elsewhere.session('KAN-1', sid),
    `${NAMES.session('KAN-1', sid)} copy`, `${TAG} KAN-1 s1`];
  const made = await withSession(login, async (s) => {
    const all = [];
    for (const name of [NAMES.session('KAN-1', sid), NAMES.watcher(0), ...kept]) {
      all.push(await s.createKey(name));
    }
    return all;
  });
  const keysDir = join(t.state, 'keys');
  mkdirSync(keysDir, { recursive: true });
  writeFileSync(join(keysDir, sid), `url=${fake.url}\nkey=${made[0].key}\n`, { mode: 0o600 });
  assert.equal(await runCycle(t.opts), 'idle');
  const left = fake.state.keysOf('u_bot');
  assert.deepEqual(left.filter((k) => kept.includes(k.name)).map((k) => k.name).sort(), [...kept].sort());
  assert.equal(watcherKeys().length, 1);
  assert.ok(!left.some((k) => [made[0].id, made[1].id].includes(k.id)));
  assert.equal(left.length, kept.length + 1);
  assert.deepEqual(readdirSync(keysDir), []);
  assert.match(t.events(), new RegExp(`^watch: key — deleted ${esc(NAMES.session('KAN-1', sid))} \\(id ${made[0].id}, starts ${made[0].start}\\)$`, 'm'));
});

const skipLine = (reason) => `watch: skipped — APP (o/other): ${reason}\n`;

test('a board where the bot has an extra right is skipped and named; the other board builds', async () => {
  const t = await setup({ appIn: 'ws2', cards: [{ key: 'k', type: 'story' }], other: [{ key: 'o', type: 'story' }],
    script: { '*': done } });
  t.giveBot('ws2', { ...BOT_RIGHTS, task: [...BOT_RIGHTS.task, 'delete'] });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main']);
  assert.equal(await t.column('o'), 'Ready');
  assert.equal(count(t.events(), skipLine('AI Snr Dev has extra right task:delete')), 1, t.events());
  assert.deepEqual(t.status().skipped, [{ name: 'APP (o/other)', reason: 'AI Snr Dev has extra right task:delete', passes: false }]);
});

test('a board where the bot is missing a right is skipped and named', async () => {
  const t = await setup({ appIn: 'ws2', other: [{ key: 'o', type: 'story' }], script: { '*': done } });
  t.giveBot('ws2', { ...BOT_RIGHTS, label: ['create', 'read'] });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 0);
  assert.ok(t.events().includes(skipLine('AI Snr Dev is missing right label:update')), t.events());
});

const inviteBot = (workspaceId) => fake.state.invitations.push({ id: `inv_${workspaceId}`, organizationId: workspaceId,
  email: BOT_EMAIL, role: BOT_ROLE, status: 'pending' });

test('an invite that arrives mid-run is accepted at the next sign-in, and its board builds without a restart',
  async () => {
    const t = await setup({ appIn: 'ws2', cards: [{ key: 'k', type: 'story' }, { key: 'l', type: 'story' }],
      other: [{ key: 'o', type: 'story' }], script: { '*': done } });
    t.giveBot('ws2', { ...BOT_RIGHTS, label: ['create', 'read'] });
    assert.equal(await runCycle(t.opts), 'ran');
    assert.ok(t.events().includes(skipLine('AI Snr Dev is missing right label:update')), t.events());
    // The owner fixes the role, takes the bot out and invites it back.
    fake.state.members = fake.state.members.filter((x) => !(x.workspaceId === 'ws2' && x.userId === 'u_bot'));
    fake.state.setRole('ws2', BOT_ROLE, 'label:update');
    inviteBot('ws2');
    // KAN-2's session key is the next sign-in; it joins ws2, and ws2's failed check is forgotten.
    assert.equal(await runCycle(t.opts), 'ran');
    assert.match(t.events(), /^watch: joined workspace ws2 as ai-snr-dev$/m);
    assert.equal(await runCycle(t.opts), 'ran');
    assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main', '/temper:card KAN-2 base=main',
      '/temper:card APP-1 base=main']);
  });

test('an idle watcher signs in every few minutes to accept invites', async () => {
  const t = await setup({ appIn: 'ws2', other: [{ key: 'o', type: 'story' }], script: { '*': done } });
  for (const [resource, actions] of Object.entries(BOT_RIGHTS)) {
    for (const action of actions) fake.state.setRole('ws2', BOT_ROLE, `${resource}:${action}`);
  }
  assert.equal(await runCycle(t.opts), 'idle', 'a workspace the bot isn\'t in is not seen');
  inviteBot('ws2');
  assert.equal(await runCycle(t.opts), 'idle');
  writeFileSync(t.clockFile, String(6 * MIN));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^watch: joined workspace ws2 as ai-snr-dev$/m);
  assert.deepEqual(t.prompts(), ['/temper:card APP-1 base=main']);
});

test('a skipped board builds once its role is fixed, without a restart', async () => {
  const t = await setup({ appIn: 'ws2', other: [{ key: 'o', type: 'story' }], script: { '*': done } });
  t.giveBot('ws2', { ...BOT_RIGHTS, task: [...BOT_RIGHTS.task, 'delete'] });
  assert.equal(await runCycle(t.opts), 'idle');
  fake.state.roles = fake.state.roles.filter((r) => !(r.workspaceId === 'ws2' && r.permission === 'task:delete'));
  // A skipped board's rights are asked again a few minutes on, not every cycle.
  writeFileSync(t.clockFile, String(6 * MIN));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card APP-1 base=main']);
  assert.deepEqual(t.status().skipped, []);
});

test('a passed rights check is made again when the watcher key is swapped', async () => {
  const t = await setup({ appIn: 'ws2',
    other: [{ key: 'o', type: 'story' }, { key: 'p', type: 'story' }, { key: 'q', type: 'story' }],
    script: { '*': done } });
  t.giveBot('ws2');
  assert.equal(await runCycle(t.opts), 'ran');
  fake.state.setRole('ws2', BOT_ROLE, 'task:delete');
  assert.equal(await runCycle(t.opts), 'ran', 'before the swap the passed check stands');
  writeFileSync(t.clockFile, String(23 * 60 * MIN));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.ok(t.events().includes(skipLine('AI Snr Dev has extra right task:delete')), t.events());
});

test('a 403 from Kaneo on one board skips it for the cycle; the other board builds', async () => {
  const t = await setup({ appIn: 'ws2', cards: [{ key: 'k', type: 'story' }], other: [{ key: 'o', type: 'story' }],
    script: { '*': done } });
  t.giveBot('ws2');
  let refuse = true;
  const fetch = (url, init) => {
    if (refuse && String(url).includes(`/api/task/tasks/${t.app.project.id}`)) {
      refuse = false;
      return Promise.resolve(new Response(JSON.stringify({ message: 'no', code: 'MISSING_PERMISSION' }), { status: 403 }));
    }
    return globalThis.fetch(url, init);
  };
  const opts = { ...t.opts, fetch };
  assert.equal(await runCycle(opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main']);
  assert.match(t.events(), /^watch: skipped — APP \(o\/other\): Kaneo refused a request \(403\)/m);
  const asked = () => fake.requests.filter((r) => r.path === '/api/auth/organization/has-permission'
    && r.body.organizationId === 'ws2').length;
  const before = asked();
  assert.equal(await runCycle(opts), 'ran');
  assert.ok(asked() > before, 'the workspace\'s rights were checked again');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main', '/temper:card APP-1 base=main']);
});

const refusing = (when) => (url, init) => (when(String(url), init)
  ? Promise.resolve(new Response(JSON.stringify({ message: 'no', code: 'MISSING_PERMISSION' }), { status: 403 }))
  : globalThis.fetch(url, init));

test('a 403 during a card run skips that board for the cycle, re-checks its rights, and the other board builds',
  async () => {
  const t = await setup({ appIn: 'ws2', cards: [{ key: 'k', type: 'story' }], other: [{ key: 'o', type: 'story' }],
    script: { '*': done } });
  t.giveBot('ws2');
  // The watcher's end-of-session comment on KAN-1, made with the bot key after the session, is refused once.
  let refuse = true;
  const fetch = refusing((url, init) => {
    const hit = refuse && init?.method === 'POST' && url.includes(`/api/comment/${t.tasks.k.id}`)
      && String(init.body).includes('Session ');
    if (hit) refuse = false;
    return hit;
  });
  const opts = { ...t.opts, fetch };
  const asked = (ws) => fake.requests.filter((r) => r.path === '/api/auth/organization/has-permission'
    && r.body.organizationId === ws).length;
  await runCycle(opts);
  assert.equal(refuse, false, 'the comment was refused');
  assert.match(t.events(), /^watch: skipped — KAN \(o\/app\): Kaneo refused a request \(403\)/m);
  assert.doesNotMatch(t.events(), /Kaneo unreachable/);
  const before = asked('ws1');
  assert.equal(await runCycle(opts), 'ran');
  assert.ok(asked('ws1') > before, 'ws1\'s rights were checked again');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main', '/temper:card APP-1 base=main']);
  assert.deepEqual(t.status().skipped, []);
});

test('a 403 in a per-board step skips each refused board under its own name', async () => {
  const t = await setup({ cards: [{ key: 'kd', type: 'story', column: 'Done' }],
    other: [{ key: 'od', type: 'story', column: 'Done' }] });
  // The follow-up scan reads each Done card's comments: both are refused.
  const fetch = refusing((url, init) => (init?.method ?? 'GET') === 'GET'
    && [t.tasks.kd.id, t.tasks.od.id].some((id) => url.endsWith(`/api/comment/${id}`)));
  assert.equal(await runCycle({ ...t.opts, fetch }), 'idle');
  const reason = 'Kaneo refused a request (403); checking AI Snr Dev\'s rights again next cycle';
  assert.equal(count(t.events(), `watch: skipped — KAN (o/app): ${reason}\n`), 1, t.events());
  assert.equal(count(t.events(), `watch: skipped — APP (o/other): ${reason}\n`), 1, t.events());
  assert.deepEqual(t.status().skipped.map((x) => [x.name, x.passes]).sort(), [['APP (o/other)', true], ['KAN (o/app)', true]]);
});

test('the watcher key is deleted when runWatcher stops', async () => {
  const t = await setup();
  const controller = new AbortController();
  let during;
  await runWatcher({ ...t.opts, signal: controller.signal, pollMs: () => 1, sleep: async () => {
    during ??= watcherKeys().map((k) => k.id);
    controller.abort();
  } });
  assert.equal(during.length, 1);
  assert.deepEqual(watcherKeys(), []);
  assert.match(t.events(), new RegExp(`^watch: key — deleted ${TAG} watcher \\S+ \\(id ${during[0]}, starts \\S+\\)`, 'm'));
  assert.deepEqual(t.events().split('\n').slice(0, 3), [`watch: started — temper ${readVersion(ROOT)}`,
    UNSANDBOXED_WARNING, 'watch: acting as AI Snr Dev (ai-snr-dev@gatebolt.com)']);
});

test('the watcher swaps its own key after 22 hours of fake time', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Backlog' }], limits: { stallMs: 100 * 3_600_000 },
    script: { '*': [{ emit: 'build: task 1/1 — x' }, { advanceClock: 22 * 60 * MIN }, { sleep: 300 }, ...done] } });
  assert.equal(await runCycle(t.opts), 'idle');
  const [first] = watcherKeys();
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  const keys = watcherKeys();
  assert.equal(keys.length, 1);
  assert.notEqual(keys[0].id, first.id);
  assert.ok(!fake.state.keys.some((k) => k.id === first.id));
  assert.match(t.events(), new RegExp(`^watch: key — swapped ${keys[0].name} \\(id ${keys[0].id}, starts ${keys[0].start}\\), `
    + 'expires \\S+$', 'm'));
  assert.match(t.events(), new RegExp(`^watch: key — deleted ${first.name} \\(id ${first.id}, starts \\S+\\)`, 'm'));
  assert.equal(await t.column('s'), 'Done');
});

// Every key the fake makes, kept after it is deleted. `edit` changes each as it is made.
function keepKeys(edit = () => {}) {
  const all = [];
  const push = fake.state.keys.push;
  fake.state.keys.push = (...made) => {
    for (const k of made) edit(k);
    all.push(...made);
    return push.apply(fake.state.keys, made);
  };
  return all;
}

const sessionIdOf = (call) => call.argv[call.argv.indexOf('--session-id') + 1];

const bearerOf = (r) => /^Bearer (.+)$/.exec(r.headers.authorization ?? '')?.[1];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const sessionKeysLeft = () => fake.state.keysOf('u_bot')
  .filter((k) => new RegExp(`^${TAG} [A-Z]+-\\d+ `).test(k.name));

test('a card session\'s temper-board reads its session key file', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Testing' }, ...ready] } });
  rmSync(t.keyFile);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Testing');
});

test('each session gets its own key, named temper <ticket> <session id>, and its board moves are made with it',
  async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Testing' }, ...ready] } });
  const made = keepKeys();
  assert.equal(await runCycle(t.opts), 'ran');
  const id = sessionIdOf(t.calls()[0]);
  const key = made.find((k) => k.name === NAMES.session('KAN-1', id));
  assert.ok(key, made.map((k) => k.name).join(', '));
  const [watcher] = watcherKeys();
  assert.notEqual(key.id, watcher.id);
  const move = fake.requests.find((r) => r.method === 'PUT' && r.path === `/api/task/status/${t.tasks.s.id}`
    && r.body.status === 'testing');
  assert.ok(move, 'the session moved its card');
  assert.equal(move.userId, 'u_bot');
  assert.equal(bearerOf(move), key.key, 'the move was made with the session key');
  assert.match(t.events(), new RegExp(`^watch: key — created ${esc(NAMES.session('KAN-1', id))} \\(id ${key.id}, starts ${key.start}\\)`, 'm'));
  assert.match(t.events(), new RegExp(`^watch: key — deleted ${esc(NAMES.session('KAN-1', id))} \\(id ${key.id}, starts ${key.start}\\)`, 'm'));
  assert.ok(!t.events().includes(key.key));
});

test('the session\'s argv carries --session-id <uuid> and its env names the key file, never a key', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  const shLog = join(t.base, 'sh.log');
  const script = { '*': [{ sh: 'ls -l "$TEMPER_KANEO_KEY_FILE"; cat "$TEMPER_KANEO_KEY_FILE"' }, ...done] };
  writeFileSync(join(t.base, 'script.json'), JSON.stringify(script));
  const made = keepKeys();
  assert.equal(await runCycle({ ...t.opts, env: { ...t.env, FAKE_CLAUDE_SH_LOG: shLog } }), 'ran');
  const [call] = t.calls();
  const id = sessionIdOf(call);
  assert.match(id, UUID);
  assert.deepEqual(call.argv.slice(0, 4), ['-p', '/temper:card KAN-1 base=main', '--session-id', id]);
  assert.equal(call.env.TEMPER_SESSION_ID, id);
  assert.equal(call.env.TEMPER_KANEO_KEY_FILE, join(t.state, 'keys', id));
  assert.equal(call.env.TEMPER_KANEO_TOKEN, undefined);
  for (const k of made) assert.ok(!JSON.stringify(call).includes(k.key), `${k.name} reached the session's env`);
  const key = made.find((k) => k.name === NAMES.session('KAN-1', id));
  const shown = readFileSync(shLog, 'utf8');
  // macOS marks a file that has attributes with an @.
  assert.match(shown, /^-rw-------[ @]/m);
  assert.ok(shown.includes(`url=${fake.url}\nkey=${key.key}\n`), shown);
  assert.deepEqual(t.cardState('KAN-1').sessions, [id]);
});

test('the session key and its file are gone after the session, after a crash, and after a stall stop', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }, { key: 'c', type: 'story' }],
    script: { 'KAN-1': done, 'KAN-2': [{ exit: 2 }], 'KAN-3': [{ advanceClock: 11_000 }, { sleep: 30_000 }] },
  });
  const made = keepKeys();
  const keysDir = join(t.state, 'keys');
  for (const [i, ticket] of ['KAN-1', 'KAN-2', 'KAN-3'].entries()) {
    assert.equal(await runCycle(t.opts), 'ran');
    const call = t.calls()[i];
    assert.equal(call.argv[1].split(' ')[1], ticket);
    const id = sessionIdOf(call);
    assert.ok(made.some((k) => k.name === NAMES.session(ticket, id)), ticket);
    assert.deepEqual(sessionKeysLeft(), [], ticket);
    assert.deepEqual(readdirSync(keysDir), [], ticket);
  }
  assert.equal(await t.column('b'), 'Blocked');
  assert.equal(await t.column('c'), 'Blocked');
});

test('a stopped watcher deletes its session\'s key and file', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ sleep: 30_000 }] } });
  const controller = new AbortController();
  const running = runCycle({ ...t.opts, sleep: undefined, signal: controller.signal });
  await waitFor(() => t.calls().length, 'the card session');
  assert.equal(sessionKeysLeft().length, 1);
  controller.abort();
  await running;
  assert.deepEqual(sessionKeysLeft(), []);
  assert.deepEqual(readdirSync(join(t.state, 'keys')), []);
});

test('two sessions of one card use two different keys', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { 'KAN-1#1': [{ exit: 2 }], 'KAN-1#2': done } });
  const made = keepKeys();
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  const ids = t.calls().map(sessionIdOf);
  assert.equal(new Set(ids).size, 2);
  const keys = ids.map((id) => made.find((k) => k.name === NAMES.session('KAN-1', id)));
  assert.ok(keys.every(Boolean));
  assert.notEqual(keys[0].id, keys[1].id);
  assert.deepEqual(t.cardState('KAN-1').sessions, ids);
});

const SWAP_SCRIPT = [{ emit: 'build: task 1/1 — x' }, { advanceClock: 22 * 60 * MIN }, { sleep: 300 },
  { move: 'Testing' }, ...ready];

test('a session past 22 hours of fake time gets a new key in the same file without being stopped', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: 100 * 3_600_000 },
    script: { '*': SWAP_SCRIPT } });
  const made = keepKeys();
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.calls().length, 1);
  assert.equal(await t.column('s'), 'Testing');
  const id = sessionIdOf(t.calls()[0]);
  const [first, second, ...more] = made.filter((k) => k.name === NAMES.session('KAN-1', id));
  assert.ok(second, 'the session key was swapped');
  assert.deepEqual(more, []);
  const move = fake.requests.find((r) => r.method === 'PUT' && r.path === `/api/task/status/${t.tasks.s.id}`
    && r.body.status === 'testing');
  assert.equal(bearerOf(move), second.key, 'the move after the swap used the new key, read from the same file');
  const swapped = t.comments('s').find((c) => c.includes('Key swapped'));
  assert.equal(swapped, `🔧 temper: Key swapped — ${NAMES.session('KAN-1', id)} (${first.id}, starts ${first.start}) → `
    + `${second.id}, starts ${second.start}`);
  assert.ok(!fake.state.keys.some((k) => k.id === first.id), 'the old key is gone');
  assert.deepEqual(sessionKeysLeft(), []);
});

test('a key swap uses the watcher\'s clock', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: 100 * 3_600_000 },
    script: { '*': SWAP_SCRIPT } });
  const made = keepKeys((k) => { k.expiresAt = '2100-01-01T00:00:00.000Z'; });
  assert.equal(await runCycle(t.opts), 'ran');
  const id = sessionIdOf(t.calls()[0]);
  assert.equal(made.filter((k) => k.name === NAMES.session('KAN-1', id)).length, 2);
  assert.ok(t.comments('s').some((c) => c.includes('Key swapped')));
});
