import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import type { TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { statePaths } from '../lib/paths.ts';
import { runner, spawner } from '../lib/vm/context.ts';
import { main } from '../lib/vm/main.ts';
import { GONE, ROOT, STORED_TOKEN, fakeVm, installed } from './helpers/fake-vm.ts';
import { BOT, saveBot } from './helpers/fake-web.ts';
import { holdLock } from './helpers/temper-process.ts';
import { stopAfter } from './helpers/stop-after.ts';

const helper = (name: string) => import(pathToFileURL(join(ROOT, 'test', 'helpers', name)).href);
const { waitFor } = await helper('wait-for.mjs');
const { alive } = await helper('alive.mjs');

// Nine hours ahead of the logs, and a day ahead of them from 15:00 on.
process.env.TZ = 'Asia/Tokyo';

const EXITED = 'temper-watch.service: Main process exited, code=exited, status=1/FAILURE';
const JOURNALCTL = `
here="\${0%/*}"
echo "$$" >> "$here/pids"
case " $* " in
  *' -f '*) exec /usr/bin/tail -n +1 -f "$here/journal.live" ;;
  *' --grep '*) [ -s "$here/journal" ] || exit 1 ;;
esac
/bin/cat "$here/journal"`;
const TAIL = 'echo "$$" >> "${0%/*}/pids"; exec /usr/bin/tail "$@"';

let cursor = 0;
const entry = (at: string, message: unknown) =>
  `${JSON.stringify({
    __REALTIME_TIMESTAMP: String(Date.parse(at) * 1000),
    __CURSOR: `s=1;i=${(cursor += 1)}`,
    MESSAGE: message,
  })}\n`;
const event = (at: string, text: string) => `${at} ${text}\n`;
const at = (time: string, day = 17) => `2026-12-${day}T${time}Z`;
const session = (time: string, ticket: string, extra: object = {}) =>
  `${JSON.stringify({
    at: at(time),
    repo: 'o/links',
    ticket,
    type: 'Feature',
    session: 's1',
    temper: '1.0.0',
    minutes: 12,
    outcome: 'built',
    tokens: { 'claude-sonnet-5-5': { in: 12345, out: 678 } },
    costUsd: 0.6,
    ...extra,
  })}\n`;

type Options = Parameters<typeof fakeVm>[0] & { events?: string; journal?: string; sessions?: string };
function setUp({ events, journal = '', sessions, programs, ...options }: Options = {}) {
  const t = fakeVm({ ...options, programs: { journalctl: JOURNALCTL, tail: TAIL, ...programs } });
  installed(t.home);
  const bin = t.vm.env.PATH!;
  const log = statePaths(t.home).events;
  mkdirSync(dirname(log), { recursive: true });
  if (events !== undefined) writeFileSync(log, events);
  const sessionLog = statePaths(t.home).sessions;
  if (sessions !== undefined) writeFileSync(sessionLog, sessions);
  // Newest first, as journalctl -r prints it.
  writeFileSync(join(bin, 'journal'), journal.split('\n').filter(Boolean).toReversed().join('\n'));
  writeFileSync(join(bin, 'journal.live'), '');
  const pids = () => {
    try {
      return readFileSync(join(bin, 'pids'), 'utf8').trim().split('\n').map(Number);
    } catch {
      return [];
    }
  };
  return {
    ...t,
    log,
    sessionLog,
    pids,
    append: (text: string) => appendFileSync(log, text),
    live: (text: string) => appendFileSync(join(bin, 'journal.live'), text),
    print: (...args: string[]) => main(['logs', '--no-follow', ...args], t.vm),
    // The followers' pids: the journal's history has one too.
    followed: () => waitFor(() => pids().length === 3, 'both followers'),
    shows: (text: string) => waitFor(() => t.output().includes(text), `${text} in:\n${t.output()}`),
  };
}
type Running = ReturnType<typeof setUp>;

async function ends(t: Running, ended: Promise<number>, code = 0) {
  t.cancel();
  assert.equal(await ended, code);
  for (const pid of t.pids()) assert.equal(alive(pid), false, `${pid} still runs`);
}
const count = (text: string, part: string) => text.split(part).length - 1;

describe('temper logs --no-follow', { concurrency: 4 }, () => {
  test('prints events and service lines in time order, in local time', async () => {
    const t = setUp({
      events:
        event(at('10:38:00.000'), 'LINK-20 build: task 1/4 — passed review') +
        event(at('10:55:00.100'), 'watch: stopped — Kaneo rejected the token'),
      journal: entry(at('10:40:00.000'), 'between') + entry(at('10:55:00.200'), EXITED),
    });
    assert.equal(await t.print(), 0);
    assert.equal(
      t.output(),
      `19:38  LINK-20 build: task 1/4 — passed review
19:40  [service] between
19:55  watch: stopped — Kaneo rejected the token
19:55  [service] ${EXITED}`,
    );
    assert.deepEqual(t.calls('tail'), []);
  });

  test('prints the last 50 lines of both together', async () => {
    const minutes = Array.from({ length: 60 }, (_, n) => String(n).padStart(2, '0'));
    const t = setUp({
      events: minutes.map((m) => event(at(`10:${m}:00.000`), `event ${m}`)).join(''),
      journal: minutes
        .slice(10)
        .map((m) => entry(at(`10:${m}:30.000`), `entry ${m}`))
        .join(''),
    });
    assert.equal(await t.print(), 0);
    const lines = t.output().split('\n');
    assert.equal(lines.length, 50);
    assert.deepEqual([lines[0], lines.at(-1)], ['19:35  event 35', '19:59  [service] entry 59']);
  });

  test('a line with the date stands before the first one when that is not today, and where the day changes', async () => {
    const t = setUp({
      events:
        event(at('14:00:00.000', 15), 'one') +
        event(at('14:59:00.000', 16), 'two') +
        event(at('15:01:00.000', 16), 'three'),
    });
    assert.equal(await t.print(), 0);
    assert.equal(t.output(), '— 15 December —\n23:00  one\n— 16 December —\n23:59  two\n— 17 December —\n00:01  three');
  });

  test('with a ticket, shows the lines that name it as a whole word, in any letter case', async () => {
    const t = setUp({
      events: [
        'LINK-2 build: one',
        'LINK-20 build: no',
        'watch: card link-2 is two',
        'XLINK-2 no',
        'MY-LINK-2 no',
        'watch: feat/link-2-export three',
        'LINK-2',
      ]
        .map((text, n) => event(at(`10:0${n}:00.000`), text))
        .join(''),
      journal: entry(at('10:08:00.000'), 'about LINK-2.') + entry(at('10:09:00.000'), 'about LINK-21'),
    });
    assert.equal(await t.print('Link-2'), 0);
    assert.equal(
      t.output(),
      `19:00  LINK-2 build: one
19:02  watch: card link-2 is two
19:05  watch: feat/link-2-export three
19:06  LINK-2
19:08  [service] about LINK-2.`,
    );
  });

  test("with a ticket, shows the watcher's board, land and upkeep lines for it, and not another board's card of that number", async () => {
    const t = setUp({
      events: [
        'LINK-13 land: gates — npm ci: pass (1s)',
        'APP-13 board: column — In Review → Done',
        'LINK-13 board: column — In Review → Done',
        'LINK-13 upkeep: merged — https://github.com/o/links/pull/5',
        '#13 board: column — Ready → In Progress',
      ]
        .map((text, n) => event(at(`10:0${n}:00.000`), text))
        .join(''),
    });
    assert.equal(await t.print('LINK-13'), 0);
    assert.equal(
      t.output(),
      `19:00  LINK-13 land: gates — npm ci: pass (1s)
19:02  LINK-13 board: column — In Review → Done
19:03  LINK-13 upkeep: merged — https://github.com/o/links/pull/5`,
    );
  });

  test('looks for a ticket further back than the last lines, up to 50 of them', async () => {
    const other = Array.from({ length: 5000 }, () => event(at('10:30:00.000'), 'LINK-20 build: ünrelated')).join('');
    const own = (from: number) =>
      Array.from({ length: 30 }, (_, n) => event(at('10:00:00.000'), `LINK-2 build: ${from + n}`)).join('');
    const t = setUp({ events: own(0) + other + own(30) + other });
    assert.equal(await t.print('LINK-2'), 0);
    const numbers = t
      .output()
      .split('\n')
      .map((line) => Number(line.split(': ')[1]));
    assert.deepEqual(
      numbers,
      Array.from({ length: 50 }, (_, n) => n + 10),
    );
  });

  test('what is not a ticket is wrong usage, and the answer says what one looks like', async () => {
    for (const args of [['LINK'], ['20'], ['LINK-'], ['-20x', '--'], ['LINK-2x'], ['LINK-2', 'LINK-3'], ['--now']]) {
      const t = setUp();
      assert.equal(await main(['logs', ...args], t.vm), 2, args.join(' '));
      if (args.length === 1 && args[0] !== '--now') assert.match(t.output(), /a ticket, such as LINK-20/);
      assert.deepEqual(t.calls('journalctl'), []);
    }
  });

  test('a service line that repeats an event is left out', async () => {
    const t = setUp({
      events:
        event(at('10:00:00.889'), 'watch: warning — cards run unsandboxed') +
        event(at('10:10:00.000'), 'watch: stopped — Kaneo rejected the token'),
      journal:
        entry(at('10:00:00.888'), 'temper: warning — cards run unsandboxed') +
        entry(at('10:10:00.500'), 'temper-watch: Kaneo rejected the token') +
        entry(at('10:20:00.000'), 'temper: Kaneo rejected the token'),
    });
    assert.equal(await t.print(), 0);
    assert.equal(
      t.output(),
      `19:00  watch: warning — cards run unsandboxed
19:10  watch: stopped — Kaneo rejected the token
19:20  [service] temper: Kaneo rejected the token`,
    );
  });

  test('a service line that is bytes, or holds several lines, is one line of text', async () => {
    const t = setUp({
      journal:
        entry(at('10:00:00.000'), [...Buffer.from('caf\xc3\xa9 \x1b[31mred', 'latin1')]) +
        entry(at('10:01:00.000'), 'first\n10:55  second') +
        entry(at('10:02:00.000'), null) +
        'not json\n',
    });
    assert.equal(await t.print(), 0);
    assert.equal(t.output(), '19:00  [service] café [31mred\n19:01  [service] first 10:55  second');
  });

  test('asks the journal for the watcher and the watchdog, and for no more than it shows', async () => {
    const t = setUp();
    await t.print();
    await t.print('LINK-2');
    const [all, one] = t.calls('journalctl').map((c) => c.args.join(' '));
    for (const args of [all, one])
      assert.match(args, /^--user -u temper-watch -u temper-watchdog --no-pager .*-o json .*-n 50/);
    assert.match(one, /--grep \S*LINK-2/);
  });

  test('an unreadable journal is said once, and the events still come', async () => {
    for (const [journalctl, why] of [
      [`echo 'No journal files were opened due to insufficient permissions.' >&2`, /insufficient permissions/],
      [`echo 'Failed to open files: Bad message' >&2; exit 1`, /Bad message/],
      [GONE, /not found/],
    ] as [string, RegExp][]) {
      const t = setUp({ events: event(at('10:00:00.000'), 'one'), programs: { journalctl } });
      assert.equal(await t.print(), 0);
      assert.equal(t.stdout(), '19:00  one');
      assert.equal(t.stderr().split('\n').length, 1);
      assert.match(t.stderr(), why);
    }
  });

  test('says so when nothing is logged yet', async () => {
    const t = setUp();
    assert.equal(await t.print(), 0);
    assert.equal(t.output(), 'nothing logged yet');
    const one = setUp({ events: event(at('10:00:00.000'), 'LINK-20 build: x') });
    assert.equal(await one.print('LINK-2'), 0);
    assert.equal(one.output(), 'nothing logged yet about LINK-2');
  });

  test('works with no unit, while another command runs, and with the service stopped', async () => {
    const t = setUp({ events: event(at('10:00:00.000'), 'one') });
    rmSync(join(t.home, '.config'), { recursive: true });
    holdLock(t.home, 'update', process.pid);
    assert.equal(await t.print(), 0);
    assert.equal(t.output(), '19:00  one');
    assert.deepEqual(t.calls('journalctl'), []);
    assert.deepEqual(t.calls('systemctl'), []);
  });

  test('a stored secret in either source is hidden', async () => {
    const t = setUp({
      events: event(at('10:00:00.000'), `LINK-2 said ${BOT.password}, KANEO-KEY and ${STORED_TOKEN}`),
      journal: entry(at('10:01:00.000'), `said ${BOT.password}, KANEO-KEY and ${STORED_TOKEN}`),
    });
    saveBot(t.home);
    // The user's own, which the watcher used before it had a sign-in.
    writeFileSync(join(t.home, '.config', 'temper', 'kaneo'), 'url=https://kaneo.test\nkey=KANEO-KEY\n', {
      mode: 0o600,
    });
    assert.equal(await t.print(), 0);
    assert.equal(t.output(), '19:00  LINK-2 said ***, *** and ***\n19:01  [service] said ***, *** and ***');
  });
});

describe('temper logs', { concurrency: 4 }, () => {
  test('follows both, and ends with 0 on Ctrl-C with nothing left running', async () => {
    const t = setUp({ events: event(at('10:00:00.000'), 'one') });
    const ended = main(['logs'], t.vm);
    await t.followed();
    t.append(event(at('11:00:00.000'), 'two'));
    await t.shows('20:00  two');
    t.live(entry(at('11:01:00.000'), 'three'));
    await t.shows('20:01  [service] three');
    await ends(t, ended);
    assert.equal(t.output(), '19:00  one\n20:00  two\n20:01  [service] three');
  });

  test('with a ticket, follows only its lines', async () => {
    const t = setUp();
    const ended = main(['logs', 'LINK-2'], t.vm);
    await t.followed();
    t.append(event(at('11:00:00.000'), 'LINK-20 no') + event(at('11:00:00.000'), 'LINK-2 yes'));
    await t.shows('LINK-2 yes');
    t.live(entry(at('11:01:00.000'), 'LINK-20 no') + entry(at('11:01:00.000'), 'LINK-2 too'));
    await t.shows('LINK-2 too');
    await ends(t, ended);
    assert.equal(t.output(), 'nothing logged yet about LINK-2\n20:00  LINK-2 yes\n20:01  [service] LINK-2 too');
  });

  test('a line written between the reading and the following is shown once', async () => {
    const seen = entry(at('11:59:59.500'), 'seen');
    const t = setUp({
      events: event(at('10:00:00.000'), 'one'),
      journal: seen,
      programs: {
        // Starts late, with a line written just before.
        tail: `echo '${event(at('11:59:59.900'), 'late').trim()}' >> "$HOME/.local/state/temper-watch/events.log"; ${TAIL}`,
      },
    });
    t.live(seen + entry(at('11:59:59.950'), 'later'));
    const ended = main(['logs'], t.vm);
    await t.shows('  late');
    await t.shows('later');
    await ends(t, ended);
    for (const text of ['  one', 'seen', '  late', 'later']) assert.equal(count(t.output(), text), 1, t.output());
  });

  test('a line that was half written when the log was read is shown once, whole', async () => {
    const t = setUp({ events: `${event(at('10:00:00.000'), 'x'.repeat(200_000))}${at('10:01:00.000')} ha` });
    const ended = main(['logs'], t.vm);
    await t.followed();
    t.append('lf\n');
    await t.shows('19:01  half');
    await ends(t, ended);
    assert.equal(t.output(), `19:00  ${'x'.repeat(200_000)}\n19:01  half`);
  });

  test('picks up a log that is made later, and one that replaces it', async () => {
    const t = setUp();
    const ended = main(['logs'], t.vm);
    await t.followed();
    assert.equal(t.output(), 'nothing logged yet');
    t.append(event(at('11:00:00.000'), 'made'));
    await t.shows('made');
    renameSync(t.log, `${t.log}.old`);
    t.append(event(at('11:01:00.000'), 'replaced'));
    await t.shows('replaced');
    await ends(t, ended);
    assert.equal(count(t.output(), 'made'), 1);
  });

  test('a service line that comes just before the event it repeats is left out, and the order is kept', async () => {
    const t = setUp();
    const ended = main(['logs'], t.vm);
    await t.followed();
    t.live(entry(at('12:00:00.100'), 'temper: warning — unsandboxed') + entry(at('12:00:00.500'), 'next'));
    await t.vm.run('/bin/sleep', ['0.5']);
    t.append(event(at('12:00:00.300'), 'watch: warning — unsandboxed'));
    await t.shows('next');
    t.live(entry(at('12:00:01.000'), 'temper: warning — unsandboxed') + entry(at('12:00:05.000'), 'temper: alone'));
    await t.shows('alone');
    await ends(t, ended);
    assert.equal(
      t.output(),
      `nothing logged yet
21:00  watch: warning — unsandboxed
21:00  [service] next
21:00  [service] temper: alone`,
    );
  });

  test('when one follower ends it says so once and goes on with the other; when both end, so does it', async () => {
    const t = setUp();
    const ended = main(['logs'], t.vm);
    await t.followed();
    const [, first, second] = t.pids();
    process.kill(first, 'SIGKILL');
    await waitFor(() => t.stderr() !== '', 'the first to be told');
    assert.match(
      t.stderr(),
      /^temper: can't follow (the events log|the service's journal) any longer: \w+ ended with 137$/,
    );
    process.kill(second, 'SIGKILL');
    assert.equal(await ended, 1);
    assert.equal(t.stderr().split('\n').length, 2);
  });

  test('an unreadable journal is not followed, and is said once', async () => {
    const t = setUp({ programs: { journalctl: 'echo "$$" >> "${0%/*}/pids"; echo refused >&2; exit 1' } });
    const ended = main(['logs'], t.vm);
    await waitFor(() => t.pids().length === 2, 'tail');
    t.append(event(at('11:00:00.000'), 'two'));
    await t.shows('20:00  two');
    await ends(t, ended);
    assert.equal(count(t.output(), 'refused'), 1);
    assert.equal(t.calls('journalctl').length, 1);
  });

  test('Ctrl-C before the first line ends it with 0 too, and says nothing', async () => {
    const t = setUp({ programs: { journalctl: 'echo "$$" >> "${0%/*}/pids"; exec /bin/sleep 20' } });
    const ended = main(['logs'], t.vm);
    await waitFor(() => t.pids().length === 1, 'journalctl');
    await ends(t, ended);
    assert.equal(t.output(), '');
  });

  // The real command, in a process of its own that takes itself for Linux.
  function real(ctx: TestContext, t: Running) {
    const preload = join(t.home, 'preload.mjs');
    writeFileSync(
      preload,
      "Object.defineProperty(process, 'platform', { value: 'linux' }); process.getuid = () => 1000;",
    );
    const args = ['--import', pathToFileURL(preload).href, join(ROOT, 'bin', 'temper'), 'logs'];
    const child = spawn(process.execPath, args, { env: t.vm.env, stdio: ['ignore', 'pipe', 'pipe'] });
    stopAfter(ctx, child);
    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    return { child, closed: once(child, 'close').then(([code]) => [code, stderr]) };
  }
  const many = Array.from({ length: 30 }, (_, n) => event(at('10:00:00.000'), `line ${n}`)).join('');

  test('a reader that goes away after the first lines ends it quietly, with nothing left running', async (ctx) => {
    const t = setUp({ events: many });
    const { child, closed } = real(ctx, t);
    await once(child.stdout, 'data');
    child.stdout.destroy();
    assert.deepEqual(await closed, [0, '']);
    for (const pid of t.pids()) assert.equal(alive(pid), false);
  });

  test('a hang-up and Ctrl-C end the real command with 0 and nothing left running', async (ctx) => {
    for (const sig of ['SIGHUP', 'SIGINT'] as const) {
      const t = setUp({ events: many });
      const { child, closed } = real(ctx, t);
      child.stdout.resume();
      await t.followed();
      child.kill(sig);
      assert.deepEqual(await closed, [0, '']);
      for (const pid of t.pids()) assert.equal(alive(pid), false);
    }
  });
});

describe('temper logs --sessions', { concurrency: 4 }, () => {
  test('--no-follow shows one readable row per session', async () => {
    const t = setUp({
      sessions:
        session('10:38:00.000', 'ROW-45') +
        session('10:40:00.000', 'ROW-46', { type: null, tokens: {}, costUsd: null, outcome: 'deleted' }),
      events: event(at('10:39:00.000'), 'ROW-45 build: not shown'),
    });
    assert.equal(await t.print('--sessions'), 0);
    assert.equal(
      t.output(),
      `19:38  ROW-45  Feature  12 min  built  claude-sonnet-5-5 in 12,345 / out 678  $0.60
19:40  ROW-46  —  12 min  deleted  tokens unknown  cost unknown`,
    );
    assert.deepEqual(t.calls('journalctl'), []);
  });

  test('a day header comes where the day changes', async () => {
    const t = setUp({ sessions: session('14:00:00.000', 'ROW-1', {}).replace('2026-12-17', '2026-12-15') });
    assert.equal(await t.print('--sessions'), 0);
    assert.match(t.output(), /^— 15 December —\n/);
  });

  test('a ticket shows only that card, as a whole', async () => {
    const t = setUp({
      sessions:
        session('10:00:00.000', 'ROW-45') + session('10:01:00.000', 'ROW-450') + session('10:02:00.000', 'XROW-45'),
    });
    assert.equal(await t.print('--sessions', 'row-45'), 0);
    assert.equal(count(t.output(), '\n'), 0);
    assert.match(t.output(), /^19:00 {2}ROW-45 {2}/);
  });

  test("notes a line it can't read, such as a half-written one, once, and shows the rest", async () => {
    const t = setUp({
      sessions: `${session('10:00:00.000', 'ROW-1')}{"at":"x"\n${session('10:01:00.000', 'ROW-2')}{"at":`,
    });
    assert.equal(await t.print('--sessions'), 0);
    assert.equal(
      t
        .output()
        .split('\n')
        .filter((l) => l.includes(' min ')).length,
      2,
    );
    assert.equal(t.stderr(), "temper: skipped a line of sessions.jsonl it can't read");
  });

  test('a row of the wrong shape is noted once and skipped, and the rest show', async () => {
    const t = setUp({
      sessions:
        session('10:00:00.000', 'ROW-1') +
        session('10:01:00.000', 'ROW-2', { at: 'not a date' }) +
        session('10:02:00.000', 'ROW-3', { tokens: { m: null } }) +
        session('10:03:00.000', 'ROW-4', { minutes: 'x' }) +
        session('10:04:00.000', 'ROW-5'),
    });
    assert.equal(await t.print('--sessions'), 0);
    assert.deepEqual(
      t
        .stdout()
        .split('\n')
        .map((l) => l.split('  ')[1]),
      ['ROW-1', 'ROW-5'],
    );
    assert.equal(t.stderr(), "temper: skipped a line of sessions.jsonl it can't read");
  });

  test('a bad row that comes while following is noted once, and it goes on', async () => {
    const t = setUp();
    const ended = main(['logs', '--sessions'], t.vm);
    await waitFor(() => t.pids().length === 1, 'tail');
    appendFileSync(t.sessionLog, session('11:00:00.000', 'ROW-2', { tokens: { m: null } }));
    appendFileSync(t.sessionLog, session('11:01:00.000', 'ROW-3', { at: 'nope' }));
    appendFileSync(t.sessionLog, session('11:02:00.000', 'ROW-4'));
    await t.shows('20:02  ROW-4');
    await ends(t, ended);
    assert.equal(count(t.output(), 'ROW-2') + count(t.output(), 'ROW-3'), 0);
    assert.equal(t.stderr(), "temper: skipped a line of sessions.jsonl it can't read");
  });

  test('says so when nothing is logged yet', async () => {
    const t = setUp();
    assert.equal(await t.print('--sessions'), 0);
    assert.equal(t.output(), 'no sessions logged yet');
    const one = setUp({ sessions: session('10:00:00.000', 'ROW-1') });
    assert.equal(await one.print('--sessions', 'ROW-45'), 0);
    assert.equal(one.output(), 'no sessions logged yet about ROW-45');
  });

  test('follows new rows, without the journal, and ends with 0 on Ctrl-C with nothing left running', async () => {
    const t = setUp({ sessions: session('10:00:00.000', 'ROW-1') });
    const ended = main(['logs', '--sessions'], t.vm);
    await waitFor(() => t.pids().length === 1, 'tail');
    appendFileSync(t.sessionLog, session('11:00:00.000', 'ROW-2'));
    await t.shows('20:00  ROW-2');
    await ends(t, ended);
    assert.equal(count(t.output(), 'ROW-1'), 1);
    assert.deepEqual(t.calls('journalctl'), []);
    assert.equal(t.pids().length, 1);
  });
});

describe('Vm.spawn', { concurrency: 4 }, () => {
  const ENV = { PATH: '/usr/bin:/bin' };
  const never = new AbortController().signal;

  test('gives each whole line as it comes, and never half of one', async () => {
    const lines: string[] = [];
    const spawnLines = spawner(runner(ENV, never));
    const script = `printf 'a\\nb\\303'; sleep 0.3; printf '\\251\\n\\nhalf'; echo why >&2; exit 3`;
    const r = await spawnLines('sh', ['-c', script], (line) => lines.push(line));
    assert.deepEqual(lines, ['a', 'b\u00e9', '']);
    assert.deepEqual(r, { status: 3, stdout: '', stderr: 'why\n' });
    assert.equal((await spawnLines('no-such-program', [], () => {})).status, 127);
  });

  test('Ctrl-C ends the program and its children', async () => {
    const controller = new AbortController();
    const pids: number[] = [];
    const ended = spawner(runner(ENV, controller.signal))('sh', ['-c', 'sleep 30 & echo $!; echo $$; wait'], (line) =>
      pids.push(Number(line)),
    );
    await waitFor(() => pids.length === 2, 'both pids');
    controller.abort();
    assert.equal((await ended).status, 130);
    await waitFor(() => !pids.some(alive), 'both to end');
  });
});
