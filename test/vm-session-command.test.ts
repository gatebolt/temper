import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readTree } from '../lib/agent-tree.ts';
import type { AgentNode } from '../lib/agent-tree.ts';
import { statePaths } from '../lib/paths.ts';
import { buildRecord, recordText } from '../lib/session-record.ts';
import { encodeFolder } from '../lib/vm/builds.ts';
import { main } from '../lib/vm/main.ts';
import { sessionCommand } from '../lib/vm/session-command.ts';
import {
  breakLineMidFile,
  FIXTURE_FACTS,
  installFixture,
  touchAll,
  type FixtureName,
} from './helpers/agent-tree-fixtures.ts';
import { fakeVm, GIT, knows } from './helpers/fake-vm.ts';
import { json, saveBot, SESSION, web } from './helpers/fake-web.ts';
import type { Route } from './helpers/fake-web.ts';
import { tempDir } from './helpers/temp-dir.ts';

process.env.TZ = 'UTC';

// Twelve minutes after the `running` fixture's session began, on the same day.
const NOW = Date.parse('2026-12-16T12:10:00.000Z');
const MIN = 60_000;
const USAGE =
  'say which build: temper session, temper session <ticket>, temper session --list or temper session <number>';
// The running fixture's Quality review agent, whose last call (`pnpm test`) has no result yet.
const QUALITY = 'a0ec12ae7cdee4f86';
const PNPM_TEST = 'toolu_01V9DKpdWhDbpcCgKsQtqhqq';
const KANEO_KEY = 'kaneo-own-key-9f8e7d';
// One that JSON escapes, so a log holds it in another form.
const PASSWORD = 'bot-pa"ss\\word-42';

const FIND_REPO = `d=$(pwd); while [ "$d" != / ] && [ ! -e "$d/.git" ]; do d=\${d%/*}; d=\${d:-/}; done
  [ -e "$d/.git" ] || { echo "fatal: not a git repository" >&2; exit 128; }`;
const MAC_GIT = knows({
  ...GIT,
  'rev-parse --path-format=absolute --git-common-dir': `${FIND_REPO}\n  echo "$d/.git"`,
  'rev-parse --show-toplevel': `${FIND_REPO}\n  echo "$d"`,
});

type Options = Parameters<typeof fakeVm>[0];

function vm(options: Options = {}) {
  const t = fakeVm({ now: NOW, ...options });
  const configDir = join(t.home, '.claude');
  const state = statePaths(t.home);
  return {
    ...t,
    configDir,
    state,
    session: (...args: string[]) => main(['session', ...args], t.vm),
    // A card build of each fixture, oldest first; `current` makes the card the one in hand.
    card(ticket: string, fixtures: FixtureName[], { current = false } = {}) {
      const installed = fixtures.map((fixture) => installFixture(fixture, { configDir }));
      mkdirSync(state.cards, { recursive: true });
      const sessions = fixtures.map((fixture) => FIXTURE_FACTS[fixture].session);
      writeFileSync(join(state.cards, `${ticket}.json`), JSON.stringify({ sessions }));
      if (current) {
        mkdirSync(state.state, { recursive: true });
        writeFileSync(state.status, JSON.stringify({ current: { ticket, phase: 'build', startedAt: 'x' } }));
      }
      return installed[installed.length - 1];
    },
    finish(ticket: string, fixture: FixtureName) {
      appendFileSync(
        state.sessions,
        `${JSON.stringify({ at: '2026-12-16T12:11:00.000Z', ticket, session: FIXTURE_FACTS[fixture].session, outcome: 'done', minutes: 12 })}\n`,
      );
    },
    // The watcher's stored secrets: the user's own Kaneo key and the bot's password.
    secrets() {
      saveBot(t.home, { password: PASSWORD });
      writeFileSync(join(t.home, '.config', 'temper', 'kaneo'), `url=https://kaneo.test\nkey=${KANEO_KEY}\n`, {
        mode: 0o600,
      });
    },
  };
}

function mac(options: Options = {}) {
  const repo = tempDir('session-mac-repo-');
  mkdirSync(join(repo, '.git'));
  return { repo, ...vm({ platform: 'darwin', cwd: repo, programs: { git: MAC_GIT }, ...options }) };
}

// A log line as Claude Code writes it for an agent.
function agentLine(at: string, content: object[], type: 'assistant' | 'user' = 'assistant') {
  return `${JSON.stringify({
    type,
    timestamp: at,
    version: '2.1.348',
    isSidechain: true,
    agentId: QUALITY,
    uuid: `u-${at}-${type}`,
    message: { role: type, content },
  })}\n`;
}
const sayLine = (at: string, text: string) => agentLine(at, [{ type: 'text', text }]);
const resultLine = (at: string, text: string) =>
  agentLine(at, [{ type: 'tool_result', tool_use_id: PNPM_TEST, content: text }], 'user');

const qualityLog = (dir: string) => join(dir, 'subagents', `agent-${QUALITY}.jsonl`);
const count = (text: string, part: string) => text.split(part).length - 1;

// The agents in `temper tree`'s order, depth first.
function agents(sessionFile: string): AgentNode[] {
  const walk = (n: AgentNode): AgentNode[] => [n, ...n.children.flatMap(walk)];
  return readTree(sessionFile).root.children.flatMap(walk);
}

test("a finished card build prints the file's layout once, summary first", async () => {
  const t = vm({ screen: true });
  const { sessionFile } = t.card('TEMPER-3', ['older']);
  assert.equal(await t.session('TEMPER-3'), 0, t.output());
  const want = recordText(buildRecord(sessionFile, { now: NOW }), { timeZone: 'UTC' });
  assert.equal(t.stdout(), want.join('\n'));
  const lines = t.stdout().split('\n');
  assert.match(lines[0], /^# Session /);
  assert.equal(lines[1], '## Summary');
  assert.ok(!t.stdout().includes('<clear>'));
});

test('--agent <n> prints only that agent of the tree, without a prefix', async () => {
  const t = vm();
  const { sessionFile } = t.card('TEMPER-3', ['older']);
  assert.equal(await t.session('TEMPER-3', '--agent', '2'), 0, t.output());
  const second = agents(sessionFile)[1];
  const want = recordText(buildRecord(sessionFile, { now: NOW }), { timeZone: 'UTC', agent: second.id });
  assert.ok(want.length > 0);
  assert.equal(t.stdout(), want.join('\n'));
});

test('a session over the size limit is refused, with --agent too, and never read', async () => {
  const t = vm();
  t.card('TEMPER-3', ['older']);
  const small = sessionCommand({ treeLimitBytes: 10 });
  for (const args of [['TEMPER-3'], ['TEMPER-3', '--agent', '1']]) {
    assert.equal(await small.run(args, t.vm), 1, args.join(' '));
    assert.match(t.stderr(), /^session too large to read \(0 MB\)/m);
    assert.equal(t.stdout(), '');
  }
});

test('--agent past the last agent says how to number them', async () => {
  const t = vm();
  t.card('TEMPER-3', ['older']);
  assert.equal(await t.session('TEMPER-3', '--agent', '99'), 1);
  assert.equal(t.stderr(), 'there is no agent 99: temper tree TEMPER-3 numbers them');
});

test('a running build is shown interleaved, each line named by its agent', async () => {
  const t = vm({ screen: false });
  const { sessionFile } = t.card('TEMPER-7', ['running'], { current: true });
  assert.equal(await t.session(), 0, t.output());
  const want = recordText(buildRecord(sessionFile, { now: NOW }), { timeZone: 'UTC', interleaved: true });
  assert.equal(t.stdout(), want.join('\n'));
  assert.ok(
    want.some((line) => /^\d\d:\d\d:\d\d Quality {6}▶ pnpm test$/.test(line)),
    want.join('\n'),
  );
  assert.equal(t.vm.now(), NOW, 'not a terminal: it never sleeps');
});

test('live, it prints only the lines written since, then stops on Ctrl-C', async () => {
  const t = vm({ screen: true });
  const { sessionFile, dir } = t.card('TEMPER-7', ['running'], { current: true });
  const before = recordText(buildRecord(sessionFile, { now: NOW }), { timeZone: 'UTC', interleaved: true });
  const sleep = t.vm.sleep;
  let sleeps = 0;
  t.vm.sleep = async (ms, opts) => {
    assert.equal(ms, 2000);
    sleeps += 1;
    if (sleeps === 1) appendFileSync(qualityLog(dir), resultLine('2026-12-16T12:09:30.000Z', 'all 40 tests pass'));
    if (sleeps === 2) appendFileSync(qualityLog(dir), sayLine('2026-12-16T12:09:40.000Z', 'quality looks fine'));
    if (sleeps === 3) t.cancel();
    await sleep(ms, opts);
  };
  assert.equal(await t.session('TEMPER-7'), 0, t.output());
  assert.equal(sleeps, 3);
  assert.deepEqual(t.stdout().split('\n'), [
    ...before,
    '12:09:30 Quality      ↳ all 40 tests pass',
    '12:09:40 Quality      💬 quality looks fine',
  ]);
  assert.equal(t.stderr(), '');
});

test('live, a half-written line waits until it is whole', async () => {
  const t = vm({ screen: true });
  const { dir } = t.card('TEMPER-7', ['running'], { current: true });
  const line = sayLine('2026-12-16T12:09:40.000Z', 'quality looks fine');
  const half = Math.floor(line.length / 2);
  const sleep = t.vm.sleep;
  let sleeps = 0;
  let before = '';
  t.vm.sleep = async (ms, opts) => {
    sleeps += 1;
    if (sleeps === 1) appendFileSync(qualityLog(dir), line.slice(0, half));
    if (sleeps === 2) {
      before = t.stdout();
      appendFileSync(qualityLog(dir), line.slice(half));
    }
    if (sleeps === 3) t.cancel();
    await sleep(ms, opts);
  };
  assert.equal(await t.session('TEMPER-7'), 0, t.output());
  assert.ok(!before.includes('quality looks fine'), before);
  assert.equal(count(t.stdout(), 'quality looks fine'), 1);
});

test("a broken line in Claude Code's files is a clear message naming the file, exit 1", async () => {
  const t = vm();
  const { sessionFile, dir } = t.card('TEMPER-3', ['older']);
  const log = join(dir, 'subagents', `agent-${agents(sessionFile)[0].id}.jsonl`);
  breakLineMidFile(log, 1);
  assert.equal(await t.session('TEMPER-3'), 1, t.output());
  assert.match(t.stderr(), /^can't read Claude Code's files: /);
  assert.ok(t.stderr().includes(`${log} line 2 isn't JSON`), t.stderr());
  assert.equal(t.stdout(), '');
});

test('live, it stops when the build ends', async () => {
  const t = vm({ screen: true });
  t.card('TEMPER-7', ['running'], { current: true });
  const sleep = t.vm.sleep;
  let sleeps = 0;
  t.vm.sleep = async (ms, opts) => {
    sleeps += 1;
    await sleep(ms, opts);
    t.finish('TEMPER-7', 'running');
  };
  assert.equal(await t.session(), 0, t.output());
  assert.equal(sleeps, 1);
});

test("the live view on the VM redacts the watcher's secrets in what it prints", async () => {
  const t = vm({ screen: true });
  t.secrets();
  const { dir } = t.card('TEMPER-7', ['running'], { current: true });
  // A log holds a secret JSON-escaped: the password's quote and backslash come escaped.
  const escaped = JSON.stringify(PASSWORD).slice(1, -1);
  writeFileSync(
    qualityLog(dir),
    readFileSync(qualityLog(dir), 'utf8') +
      resultLine('2026-12-16T12:09:30.000Z', `key ${KANEO_KEY} and the log says ${escaped}`),
  );
  const sleep = t.vm.sleep;
  t.vm.sleep = async (ms, opts) => {
    appendFileSync(qualityLog(dir), sayLine('2026-12-16T12:09:40.000Z', `password ${PASSWORD}`));
    t.finish('TEMPER-7', 'running');
    await sleep(ms, opts);
  };
  assert.equal(await t.session('TEMPER-7'), 0, t.output());
  const out = t.output();
  for (const secret of [KANEO_KEY, PASSWORD, escaped]) assert.ok(!out.includes(secret), secret);
  assert.ok(out.includes('12:09:30 Quality      ↳ key [redacted] and the log says [redacted]'), out);
  assert.ok(out.includes('12:09:40 Quality      💬 password [redacted]'), out);
});

test('on the Mac the same session prints unredacted', async () => {
  const t = mac();
  t.secrets();
  const { sessionFile, dir } = installFixture('running', { configDir: t.configDir, folder: encodeFolder(t.repo) });
  appendFileSync(qualityLog(dir), resultLine('2026-12-16T12:09:30.000Z', `key ${KANEO_KEY} pw ${PASSWORD}`));
  touchAll(sessionFile, dir, NOW - MIN);
  assert.equal(await t.session(), 0, t.output());
  assert.ok(t.stdout().includes(`↳ key ${KANEO_KEY} pw ${PASSWORD}`), t.stdout());
  assert.deepEqual(
    t.calls('gh').map((c) => c.args),
    [],
    'nothing is asked for secrets',
  );
});

test('a card with several sessions shows the latest and lists the others', async () => {
  const t = vm();
  t.card('TEMPER-7', ['older', 'running'], { current: true });
  assert.equal(await t.session('TEMPER-7'), 0, t.output());
  const lines = t.stdout().split('\n');
  assert.equal(lines[0], `other sessions: 2 ${FIXTURE_FACTS.older.session} 2026-09-24 15:32`);
  assert.equal(lines[1], 'temper session <number> opens one.');
  assert.equal(lines[2], `# Session ${FIXTURE_FACTS.running.session}`);

  assert.equal(await t.session('2'), 0, t.output());
  assert.ok(t.stdout().includes(`# Session ${FIXTURE_FACTS.older.session}`));
});

test('--list, a number and no argument choose as temper tree does', async () => {
  const empty = vm();
  assert.equal(await empty.session(), 0);
  assert.equal(empty.stdout(), 'no build is running. temper session --list lists recent ones.');
  assert.equal(await empty.session('--list'), 0);
  assert.equal(empty.stdout().split('\n').pop(), 'no builds yet');

  const t = vm();
  t.card('TEMPER-3', ['older']);
  assert.equal(await t.session('--list'), 0, t.output());
  assert.equal(t.stdout(), '1  TEMPER-3  2026-09-24 15:32  finished');
  assert.equal(await t.session('2'), 1);
  assert.equal(t.stderr(), 'there is no build 2: temper session --list lists them');
  assert.equal(await t.session('1'), 0);
  assert.ok(t.stdout().includes(`# Session ${FIXTURE_FACTS.older.session}`));
});

test('with several running builds it lists them to pick from', async () => {
  const t = mac();
  const folder = encodeFolder(t.repo);
  for (const name of ['running', 'failed'] as const) {
    const { sessionFile, dir } = installFixture(name, { configDir: t.configDir, folder });
    touchAll(sessionFile, dir, NOW - MIN);
  }
  assert.equal(await t.session(), 0, t.output());
  const lines = t.stdout().split('\n');
  assert.match(lines[0], /^1 {2}\S+ {2}11:58 {2}running$/);
  assert.equal(lines[1], '2  main  2026-10-19 19:42  running');
  assert.equal(lines[2], 'temper session <number> opens one.');
});

test('bad arguments are usage errors (exit 2)', async () => {
  for (const args of [['nope'], ['0'], ['--list', '2'], ['--agent'], ['--agent', '0'], ['--agent', 'x'], ['--all']]) {
    const t = vm();
    assert.equal(await t.session(...args), 2, args.join(' '));
    assert.ok(t.stderr().includes('temper session'), t.stderr());
  }
  const t = vm();
  assert.equal(await t.session('nope'), 2);
  assert.ok(t.stderr().includes(USAGE), t.stderr());
});

test('on the Mac a ticket says to run it on the VM', async () => {
  const t = mac();
  assert.equal(await t.session('TEMPER-1'), 1);
  assert.equal(t.stderr(), 'card builds run on the watcher VM: run temper session TEMPER-1 there');
});

// A watcher whose bot sees one board, TEMPER, with card 7 on it, and whose session files are all gone.
function cardOnly(comments: { content: string; createdAt: string }[], assets: Record<string, string>) {
  const route: Route = (path) => {
    if (path === '/api/comment/p1-7') return json(comments.map((c, i) => ({ id: `c${i}`, ...c })));
    if (path in assets) return new Response(assets[path]);
    return undefined;
  };
  const net = web({
    spaces: [
      {
        id: 'ws1',
        name: 'GateBolt',
        projects: [{ id: 'p1', name: 'Temper', slug: 'TEMPER', description: 'GitHub: gatebolt/temper' }],
      },
    ],
    cards: { p1: [{ n: 7, column: 'Done' }] },
    kaneo: route,
  });
  const t = vm({ fetch: net.fetch });
  saveBot(t.home);
  return { ...t, net };
}

const PART1 = ['# Session s2', '## Summary', '- none', '', '## main session s2', '12:00:01 💬 hello'].join('\n');
const PART2 = ['', '## ✓ Quality review 1 · 3 min · opus-5-5 · 4 calls', '12:00:02 ▶ Bash: pnpm test', ''].join('\n');
const sessionComment = (id: string, links: string) =>
  `🔧 temper: Session ${id} — done\nTime 3 min · fix round 0 of 3\nCommits: none\nTranscript: ${links}`;

test("with the session's files gone, it prints the card's readable record from Kaneo", async () => {
  const t = cardOnly(
    [
      {
        content: sessionComment(
          's1',
          '[s1.jsonl.gz](https://kaneo.test/api/asset/old), [s1.log.md](https://kaneo.test/api/asset/old-log)',
        ),
        createdAt: '2026-12-10T10:00:00.000Z',
      },
      { content: '🔧 temper: something else', createdAt: '2026-12-12T10:00:00.000Z' },
      {
        content: sessionComment(
          's2',
          '[s2.jsonl.gz](https://kaneo.test/api/asset/raw), [s2.log.part2of2.md](https://kaneo.test/api/asset/p2), [s2.log.part1of2.md](https://kaneo.test/api/asset/p1)',
        ),
        createdAt: '2026-12-11T10:00:00.000Z',
      },
    ],
    { '/api/asset/p1': PART1, '/api/asset/p2': PART2 },
  );
  assert.equal(await t.session('TEMPER-7'), 0, t.output());
  const [listed, showing, ...record] = t.stdout().split('\n');
  assert.equal(listed, 'sessions on the card, oldest first: s1 (readable record), s2 (readable record)');
  assert.equal(showing, 'showing s2, the latest with a readable record');
  assert.equal(record.join('\n'), `${PART1}${PART2}`.replace(/\n$/, ''));
  const downloads = t.net.asked.filter((a) => a.url.includes('/api/asset/'));
  assert.deepEqual(
    downloads.map((a) => [a.url, a.token]),
    [
      ['https://kaneo.test/api/asset/p1', `Bearer ${SESSION}`],
      ['https://kaneo.test/api/asset/p2', `Bearer ${SESSION}`],
    ],
  );
  assert.equal(t.net.open(), 0, 'the sign-in is ended');
});

test("with --agent, only that agent's section of the card's record", async () => {
  const t = cardOnly(
    [
      {
        content: sessionComment(
          's2',
          '[s2.log.part1of2.md](https://kaneo.test/api/asset/p1), [s2.log.part2of2.md](https://kaneo.test/api/asset/p2)',
        ),
        createdAt: '2026-12-11T10:00:00.000Z',
      },
    ],
    { '/api/asset/p1': PART1, '/api/asset/p2': PART2 },
  );
  assert.equal(await t.session('TEMPER-7', '--agent', '1'), 0, t.output());
  assert.equal(t.stdout(), '## ✓ Quality review 1 · 3 min · opus-5-5 · 4 calls\n12:00:02 ▶ Bash: pnpm test');
});

test('with --agent, a record cut on the card is refused, as its agents cannot be numbered', async () => {
  const cut = "(lines 7–900 were cut to fit Kaneo's upload limit; the raw transcript has everything)";
  const first = ['# Session s2', '## Summary', '- none', cut, '', '## main session s2', '12:00:01 💬 hello'].join('\n');
  const t = cardOnly(
    [
      {
        content: sessionComment(
          's2',
          '[s2.log.part1of2.md](https://kaneo.test/api/asset/p1), [s2.log.part2of2.md](https://kaneo.test/api/asset/p2)',
        ),
        createdAt: '2026-12-11T10:00:00.000Z',
      },
    ],
    { '/api/asset/p1': first, '/api/asset/p2': PART2 },
  );
  assert.equal(await t.session('TEMPER-7', '--agent', '1'), 1, t.output());
  assert.equal(t.stdout(), '');
  assert.equal(t.stderr(), "s2's record on the card was cut to fit Kaneo, so its agents can't be numbered");
});

test('a link to anywhere but Kaneo is not followed with the token', async () => {
  const t = cardOnly(
    [
      {
        content: sessionComment('s2', '[s2.log.md](https://elsewhere.test/api/asset/p1)'),
        createdAt: '2026-12-11T10:00:00.000Z',
      },
    ],
    {},
  );
  assert.equal(await t.session('TEMPER-7'), 1, t.output());
  assert.ok(!t.net.asked.some((a) => a.url.startsWith('https://elsewhere.test')));
  assert.match(t.stderr(), /elsewhere\.test.* is not on Kaneo/);
});

test('each session without a readable record is named, and the latest with one is printed', async () => {
  const t = cardOnly(
    [
      {
        content: sessionComment(
          's1',
          '[s1.jsonl.gz](https://kaneo.test/api/asset/raw1), [s1.log.md](https://kaneo.test/api/asset/log1)',
        ),
        createdAt: '2026-12-10T10:00:00.000Z',
      },
      {
        content: sessionComment(
          's2',
          '[s2.jsonl.gz](https://kaneo.test/api/asset/raw2); readable record not attached — session too large to read (300 MB)',
        ),
        createdAt: '2026-12-11T10:00:00.000Z',
      },
      {
        content: sessionComment('s3', '[s3.jsonl.gz](https://kaneo.test/api/asset/raw3)'),
        createdAt: '2026-12-12T10:00:00.000Z',
      },
    ],
    { '/api/asset/log1': PART1 },
  );
  assert.equal(await t.session('TEMPER-7'), 0, t.output());
  const lines = t.stdout().split('\n');
  assert.deepEqual(lines.slice(0, 2), [
    'sessions on the card, oldest first: s1 (readable record), ' +
      's2 (no readable record: session too large to read (300 MB)), ' +
      's3 (no readable record: it ended before temper attached readable records)',
    'showing s1, the latest with a readable record',
  ]);
  assert.equal(lines.slice(2).join('\n'), PART1);
});

test('a card whose sessions all lack a readable record lists them and says so', async () => {
  const t = cardOnly(
    [
      {
        content: sessionComment('s1', '[s1.jsonl.gz](https://kaneo.test/api/asset/raw1)'),
        createdAt: '2026-12-10T10:00:00.000Z',
      },
      {
        content: sessionComment('s2', '[s2.jsonl.gz](https://kaneo.test/api/asset/raw2)'),
        createdAt: '2026-12-11T10:00:00.000Z',
      },
    ],
    {},
  );
  assert.equal(await t.session('TEMPER-7'), 1, t.output());
  assert.match(
    t.stdout(),
    /^sessions on the card, oldest first: s1 \(no readable record: .+\), s2 \(no readable record: .+\)$/,
  );
  assert.equal(t.stderr(), 'no session of TEMPER-7 has a readable record on the card');
});

test('a session with only the raw transcript has no readable record', async () => {
  const t = cardOnly(
    [
      {
        content: sessionComment('s2', '[s2.jsonl.gz](https://kaneo.test/api/asset/raw)'),
        createdAt: '2026-12-11T10:00:00.000Z',
      },
    ],
    {},
  );
  assert.equal(await t.session('TEMPER-7'), 1, t.output());
  assert.equal(t.stderr(), 's2 has no readable record on the card (it ended before temper attached readable records)');
});

test('a ticket on no watched board is no build found', async () => {
  const t = cardOnly([], {});
  assert.equal(await t.session('LINKS-4'), 1, t.output());
  assert.equal(t.stderr(), 'no build of LINKS-4 found');
});

test('temper --help lists session, and its help says what it shows', async () => {
  const t = vm();
  assert.equal(await main(['--help'], t.vm), 0);
  assert.match(t.stdout(), /^ {2}tree .*\n {2}session {6}Show a build's readable record, live\.$/m);
  const h = vm({ platform: 'darwin' });
  assert.equal(await main(['session', '--help'], h.vm), 0);
  for (const part of [
    '--agent <n>',
    '--list',
    '<ticket>',
    '<number>',
    '2 s',
    'Ctrl-C',
    'Mac',
    'redact',
    'the watcher attached',
    'which have none',
    'size limit',
  ]) {
    assert.ok(h.stdout().includes(part), part);
  }
});
