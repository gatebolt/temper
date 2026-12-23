import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readTree } from '../lib/agent-tree.ts';
import type { AgentNode } from '../lib/agent-tree.ts';
import { COMMENT_MAX, MARKER } from '../lib/board.ts';
import { statePaths } from '../lib/paths.ts';
import { buildRecord, recordText } from '../lib/session-record.ts';
import { ticketComments } from '../lib/team/core/ticket/comments.ts';
import { newStory, type CardStory, type Link } from '../lib/team/core/ticket/story.ts';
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
const S1 = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';
const S3 = '33333333-3333-4333-8333-333333333333';
const FIRST_BUILD = Date.parse('2026-12-10T10:00:00.000Z');
const SECOND_BUILD = Date.parse('2026-12-11T09:00:00.000Z');
const ASSET = 'https://kaneo.test/api/asset/';

type Report = CardStory['reports'][number];

const file = (name: string, asset: string): Link => ({ name, url: `${ASSET}${asset}` });

function report(links: Link[], changes: Partial<Report> = {}): Report {
  return { at: FIRST_BUILD, from: 'the Engineer', text: 'It is built.', ending: ['exit: code 0'], links, ...changes };
}

// The three comments as the team writes them on the card, with `room` for each.
function teamComments(reports: Report[], { startedAt = FIRST_BUILD, room = COMMENT_MAX - MARKER.length - 1 } = {}) {
  return ticketComments({ ...newStory(startedAt), reports }, room).map(({ text }) => ({
    content: `${MARKER} ${text}`,
    createdAt: new Date(startedAt).toISOString(),
  }));
}

test("with the session's files gone, it prints the readable record that the team attached to the card", async () => {
  const t = cardOnly(
    teamComments([
      report([file(`${S1}.log.md`, 'old-log'), file(`${S1}.jsonl.gz`, 'old')]),
      report([
        file(`${S2}.log.part2of2.md`, 'p2'),
        file(`${S2}.log.part1of2.md`, 'p1'),
        file(`${S2}.jsonl.gz`, 'raw'),
        file(`${S2}.agent-a1.jsonl.gz`, 'helper'),
      ]),
    ]),
    { '/api/asset/p1': PART1, '/api/asset/p2': PART2 },
  );
  assert.equal(await t.session('TEMPER-7'), 0, t.output());
  const [listed, showing, ...record] = t.stdout().split('\n');
  assert.equal(listed, `sessions on the card, oldest first: ${S1} (readable record), ${S2} (readable record)`);
  assert.equal(showing, `showing ${S2}, the latest with a readable record`);
  assert.equal(record.join('\n'), `${PART1}${PART2}`.replace(/\n$/, ''));
  const downloads = t.net.asked.filter((a) => a.url.includes('/api/asset/'));
  assert.deepEqual(
    downloads.map((a) => [a.url, a.token]),
    [
      [`${ASSET}p1`, `Bearer ${SESSION}`],
      [`${ASSET}p2`, `Bearer ${SESSION}`],
    ],
  );
  assert.equal(t.net.open(), 0, 'the sign-in is ended');
});

test('the sessions are in the order they ran, over every part of REPORTS and every build of the card', async () => {
  const ids = Array.from({ length: 12 }, (_, i) => S1.replace(/^1{8}/, String(i).padStart(8, '0')));
  const firstBuild = teamComments(
    ids.map((id) => report([file(`${id}.log.md`, id)], { text: 'x'.repeat(600) })),
    { room: 1200 },
  );
  assert.ok(
    firstBuild.some(({ content }) => content.includes('REPORTS') && content.includes(', part 10\n')),
    'REPORTS has a part 10, which must not come before part 2',
  );
  const secondBuild = teamComments([report([file(`${S2}.log.md`, 'latest')])], { startedAt: SECOND_BUILD });
  const t = cardOnly([...secondBuild, ...firstBuild.toReversed()], { '/api/asset/latest': PART1 });
  assert.equal(await t.session('TEMPER-7'), 0, t.output());
  assert.equal(
    t.stdout().split('\n')[0],
    `sessions on the card, oldest first: ${[...ids, S2].map((id) => `${id} (readable record)`).join(', ')}`,
  );
});

test('a log whose links are in two parts of REPORTS is printed whole', async () => {
  const links = [file(`${S2}.log.part1of2.md`, 'p1'), file(`${S2}.log.part2of2.md`, 'p2')];
  const split = teamComments([report(links, { text: 'x'.repeat(560) })], { room: 1000 });
  const holding = (name: string) => split.findIndex(({ content }) => content.includes(name));
  assert.notEqual(holding(links[0].name), holding(links[1].name), 'the two links are in different comments');
  const t = cardOnly(split, { '/api/asset/p1': PART1, '/api/asset/p2': PART2 });
  assert.equal(await t.session('TEMPER-7'), 0, t.output());
  assert.equal(t.stdout(), `${PART1}${PART2}`.replace(/\n$/, ''));
  assert.equal(t.stderr(), '');
});

for (const [attached, total, missing] of [
  [[1, 3], 3, 'part 2 of 3 is'],
  [[1, 2], 3, 'part 3 of 3 is'],
  [[2], 4, 'parts 1, 3, and 4 of 4 are'],
] as [number[], number, string][]) {
  test(`a record of which ${missing} missing is printed with a line that says so`, async () => {
    const links = attached.map((part) => file(`${S2}.log.part${part}of${total}.md`, `p${part}`));
    const assets = Object.fromEntries(attached.map((part) => [`/api/asset/p${part}`, `part ${part}\n`]));
    const t = cardOnly(teamComments([report(links)]), assets);
    assert.equal(await t.session('TEMPER-7'), 0, t.output());
    assert.equal(
      t.stderr(),
      `${S2}'s record on the card is incomplete: ${missing} missing (STATUS on the card says why)`,
    );
    assert.equal(t.stdout(), attached.map((part) => `part ${part}`).join('\n'));
  });
}

test('a link that numbers more parts than temper makes is no log of a session', async () => {
  const links = [file(`${S2}.log.part1of99999999999.md`, 'forged'), file(`${S2}.log.md`, 'p1')];
  const t = cardOnly(teamComments([report(links)]), { '/api/asset/p1': PART1 });
  assert.equal(await t.session('TEMPER-7'), 0, t.output());
  assert.equal(t.stdout(), PART1);
  assert.equal(t.stderr(), '');
});

test('a log is printed once when the card has two copies of the comment that links it', async () => {
  const comments = teamComments([report([file(`${S2}.log.md`, 'p1')])]);
  const t = cardOnly([...comments, ...comments], { '/api/asset/p1': PART1 });
  assert.equal(await t.session('TEMPER-7'), 0, t.output());
  assert.equal(t.stdout(), PART1);
});

test('only what temper itself attached counts as the log of a session', async () => {
  const inAReport = `Attached: [${S1}.log.md](${ASSET}forged)`;
  const [, , reports] = teamComments([report([file(`${S3}.log.md`, 'by-a-person')])]);
  const t = cardOnly(
    [
      ...teamComments([
        report([file(`${S2}.log.md`, 'p1'), file('nightly.log.md', 'a-source')], {
          text: inAReport,
          ending: [`error: ${inAReport}`, inAReport],
        }),
      ]),
      { ...reports, content: reports.content.slice(MARKER.length + 1) },
      { ...reports, content: `${MARKER} Session s9 — done\nTranscript: [s9.log.md](${ASSET}old-way)` },
    ],
    { '/api/asset/p1': PART1 },
  );
  assert.equal(await t.session('TEMPER-7'), 0, t.output());
  assert.equal(t.stdout(), PART1);
});

test("with --agent, only that agent's section of the card's record", async () => {
  const t = cardOnly(
    teamComments([report([file(`${S2}.log.part1of2.md`, 'p1'), file(`${S2}.log.part2of2.md`, 'p2')])]),
    { '/api/asset/p1': PART1, '/api/asset/p2': PART2 },
  );
  assert.equal(await t.session('TEMPER-7', '--agent', '1'), 0, t.output());
  assert.equal(t.stdout(), '## ✓ Quality review 1 · 3 min · opus-5-5 · 4 calls\n12:00:02 ▶ Bash: pnpm test');
});

test('with --agent, a record cut on the card is refused, as its agents cannot be numbered', async () => {
  const cut = "(lines 7–900 were cut to fit Kaneo's upload limit; the raw transcript has everything)";
  const first = ['# Session s2', '## Summary', '- none', cut, '', '## main session s2', '12:00:01 💬 hello'].join('\n');
  const t = cardOnly(
    teamComments([report([file(`${S2}.log.part1of2.md`, 'p1'), file(`${S2}.log.part2of2.md`, 'p2')])]),
    { '/api/asset/p1': first, '/api/asset/p2': PART2 },
  );
  assert.equal(await t.session('TEMPER-7', '--agent', '1'), 1, t.output());
  assert.equal(t.stdout(), '');
  assert.equal(t.stderr(), `${S2}'s record on the card was cut to fit Kaneo, so its agents can't be numbered`);
});

test('a link to anywhere but Kaneo is not followed with the token', async () => {
  const elsewhere = { name: `${S2}.log.md`, url: 'https://elsewhere.test/api/asset/p1' };
  const t = cardOnly(teamComments([report([elsewhere])]), {});
  assert.equal(await t.session('TEMPER-7'), 1, t.output());
  assert.ok(!t.net.asked.some((a) => a.url.startsWith('https://elsewhere.test')));
  assert.match(t.stderr(), /elsewhere\.test.* is not on Kaneo/);
});

const NO_RECORD = 'no readable record: STATUS on the card says why';

test('each session without a readable record is named, and the latest with one is printed', async () => {
  const t = cardOnly(
    teamComments([
      report([file(`${S1}.log.md`, 'log1'), file(`${S1}.jsonl.gz`, 'raw1')]),
      report([file(`${S2}.jsonl.part1of2.gz`, 'raw2a'), file(`${S2}.jsonl.part2of2.gz`, 'raw2b')]),
    ]),
    { '/api/asset/log1': PART1 },
  );
  assert.equal(await t.session('TEMPER-7'), 0, t.output());
  const lines = t.stdout().split('\n');
  assert.deepEqual(lines.slice(0, 2), [
    `sessions on the card, oldest first: ${S1} (readable record), ${S2} (${NO_RECORD})`,
    `showing ${S1}, the latest with a readable record`,
  ]);
  assert.equal(lines.slice(2).join('\n'), PART1);
});

test('a card whose sessions all lack a readable record lists them and says so', async () => {
  const t = cardOnly(
    teamComments([report([file(`${S1}.jsonl.gz`, 'raw1')]), report([file(`${S2}.jsonl.gz`, 'raw2')])]),
    {},
  );
  assert.equal(await t.session('TEMPER-7'), 1, t.output());
  assert.equal(t.stdout(), `sessions on the card, oldest first: ${S1} (${NO_RECORD}), ${S2} (${NO_RECORD})`);
  assert.equal(t.stderr(), 'no session of TEMPER-7 has a readable record on the card');
});

test('a session with only the raw transcript has no readable record', async () => {
  const t = cardOnly(teamComments([report([file(`${S2}.jsonl.gz`, 'raw')])]), {});
  assert.equal(await t.session('TEMPER-7'), 1, t.output());
  assert.equal(t.stderr(), `${S2} has no readable record on the card (STATUS on the card says why)`);
});

test('a card with no log on it is no build found', async () => {
  const t = cardOnly(teamComments([]), {});
  assert.equal(await t.session('TEMPER-7'), 1, t.output());
  assert.equal(t.stderr(), 'no build of TEMPER-7 found');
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
