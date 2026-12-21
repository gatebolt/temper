import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { main } from '../lib/vm/main.ts';
import { KNOWN_SETTINGS, readWatchSettings } from '../lib/watch/settings.ts';
import { enable, writeUnit } from '../lib/vm/service.ts';
import { fakeVm } from './helpers/fake-vm.ts';
import { refusal, saveBot, web } from './helpers/fake-web.ts';
import type { FakeCard, Route, Space } from './helpers/fake-web.ts';
import { tempDir } from './helpers/temp-dir.ts';

process.env.TZ = 'UTC';

const SPACES: Space[] = [
  {
    id: 'ws1',
    name: 'GateBolt',
    projects: [
      { id: 'p1', name: 'Temper', slug: 'TEMPER', description: 'GitHub: gatebolt/temper' },
      { id: 'p2', name: 'Links', slug: 'LINKS', description: 'GitHub: gatebolt/links' },
      { id: 'p3', name: 'Notes', slug: 'NOTES', description: null },
    ],
  },
  {
    id: 'ws2',
    name: 'temper-rig',
    projects: [{ id: 'p4', name: 'Rig', slug: 'RIG', description: 'GitHub: gatebolt/rig' }],
  },
  { id: 'ws3', name: 'Empty', projects: [{ id: 'p5', name: 'Draft', slug: 'DRAFT', description: null }] },
];

const QUESTION = 'Save the new list?';
const UNCHANGED = 'Nothing was changed.';

type Options = {
  settings?: string | null;
  cards?: Record<string, FakeCard[]>;
  kaneo?: Route;
  answers?: string[];
  tty?: boolean;
};

// A running watcher whose bot sees SPACES. `settings` is watch.json's text, null for none.
async function vm({ settings = '{}', cards = {}, kaneo, answers = [], tty = true }: Options = {}) {
  const net = web({ spaces: SPACES, cards, kaneo });
  const t = fakeVm({ fetch: net.fetch, answers, tty });
  saveBot(t.home);
  await writeUnit(t.vm, join(t.vm.env.PATH!, 'claude'));
  await enable(t.vm);
  const file = join(t.home, '.config', 'temper', 'watch.json');
  if (settings !== null) {
    mkdirSync(join(t.home, '.config', 'temper'), { recursive: true });
    writeFileSync(file, settings);
  }
  return {
    ...t,
    net,
    file,
    read: () => readFileSync(file, 'utf8'),
    boards: (...args: string[]) => main(['boards', ...args], t.vm),
    restarts: () => t.order().filter((call) => call.startsWith('systemctl --user restart')),
  };
}

const ALL_SHOWN = [
  'GateBolt:',
  '  * GateBolt/TEMPER',
  '  * GateBolt/LINKS',
  'temper-rig:',
  '  * temper-rig/RIG',
  'Empty:',
  '  (no linked boards)',
];

test('with no argument it lists what the bot can see and what is watched', async () => {
  const t = await vm({ settings: null });
  assert.equal(await t.boards(), 0, t.output());
  assert.equal(t.output(), ['Builds from: all boards', ...ALL_SHOWN].join('\n'));
  assert.equal(t.net.open(), 0);

  const one = await vm({ settings: '{"watch": ["GateBolt/TEMPER"]}' });
  assert.equal(await one.boards(), 0, one.output());
  assert.equal(
    one.output(),
    [
      'Builds from: GateBolt/TEMPER',
      'GateBolt:',
      '  * GateBolt/TEMPER',
      '    GateBolt/LINKS',
      'temper-rig:',
      '    temper-rig/RIG',
      'Empty:',
      '  (no linked boards)',
    ].join('\n'),
  );
});

test('with no argument, an entry that matches nothing is printed and the exit is 1', async () => {
  const t = await vm({ settings: '{"watch": ["GateBolt/TEMPER", "GateBolt/NOPE"]}' });
  assert.equal(await t.boards(), 1);
  assert.ok(
    t.output().startsWith('Builds from: GateBolt/TEMPER, GateBolt/NOPE\nGateBolt:\n  * GateBolt/TEMPER\n'),
    t.output(),
  );
  assert.ok(
    t
      .output()
      .endsWith('✗ GateBolt/NOPE: no board NOPE in GateBolt\n      Fix: correct the watch list with temper boards'),
    t.output(),
  );
});

test('with no argument, a watch.json that cannot be read is said', async () => {
  const t = await vm({ settings: '{"watch": []}' });
  assert.equal(await t.boards(), 1);
  assert.equal(t.stderr(), '~/.config/temper/watch.json: watch must list at least one entry');
});

test('it saves a list and keeps other settings', async () => {
  const t = await vm({ settings: '{"cardCostLimitUsd": 40}' });
  chmodSync(t.file, 0o640);
  assert.equal(await t.boards('GateBolt/TEMPER', 'temper-rig/*'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), {
    cardCostLimitUsd: 40,
    watch: ['GateBolt/TEMPER', 'temper-rig/*'],
  });
  assert.equal(statSync(t.file).mode & 0o777, 0o640);
  assert.deepEqual(t.restarts(), []);
  assert.equal(
    t.output(),
    "Saved: builds from GateBolt/TEMPER, temper-rig/*. A running watcher uses it after the card it's building.",
  );
  assert.equal(t.net.open(), 0);
});

test('a missing watch.json is made, for the watcher alone', async () => {
  const t = await vm({ settings: null });
  assert.equal(await t.boards('*/*'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { watch: ['*/*'] });
  assert.equal(statSync(t.file).mode & 0o777, 0o600);
});

test('a bad entry is refused and nothing is written', async () => {
  const before = '{"cardCostLimitUsd": 40}';
  const t = await vm({ settings: before });
  assert.equal(await t.boards('GateBolt/TEMPER', 'GateBolt/NOTES'), 1);
  assert.equal(
    t.output(),
    ["GateBolt/NOTES: board NOTES in GateBolt isn't linked (no GitHub: line)", UNCHANGED].join('\n'),
  );
  assert.equal(t.read(), before);
});

test('a malformed entry is refused', async () => {
  const before = '{"cardCostLimitUsd": 40}';
  const t = await vm({ settings: before });
  assert.equal(await t.boards('GateBolt'), 1);
  assert.equal(t.output(), ['entry "GateBolt" must be <workspace>/<board>', UNCHANGED].join('\n'));
  assert.equal(t.read(), before);
  assert.deepEqual(t.net.asked, []);
});

const WARNING =
  'GateBolt/LINKS has 2 unfinished cards (In Progress or In Review) that this watcher will stop looking after.';
const BUSY = {
  p2: [
    { n: 1, column: 'In Progress' },
    { n: 2, column: 'In Review' },
    { n: 3, column: 'Done' },
    { n: 4, column: 'Ready' },
  ],
};
const BOTH = '{"watch": ["GateBolt/*"]}';

test('dropping a board with unfinished cards warns and asks', async () => {
  const yes = await vm({ settings: BOTH, cards: BUSY, answers: ['y'] });
  assert.equal(await yes.boards('GateBolt/TEMPER'), 0, yes.output());
  const out = yes.output();
  assert.ok(out.startsWith(`${WARNING}\n${QUESTION}\nSaved: builds from GateBolt/TEMPER.`), out);
  assert.deepEqual(JSON.parse(yes.read()).watch, ['GateBolt/TEMPER']);
  assert.equal(yes.net.open(), 0);

  const no = await vm({ settings: BOTH, cards: BUSY, answers: ['n'] });
  assert.equal(await no.boards('GateBolt/TEMPER'), 1);
  assert.equal(no.output(), [WARNING, QUESTION, UNCHANGED].join('\n'));
  assert.equal(no.read(), BOTH);

  const away = await vm({ settings: BOTH, cards: BUSY, tty: false });
  assert.equal(await away.boards('GateBolt/TEMPER'), 1);
  assert.equal(
    away.output(),
    [WARNING, "There's no terminal to ask in: run it in a terminal, or pass --yes.", UNCHANGED].join('\n'),
  );
  assert.equal(away.read(), BOTH);

  const told = await vm({ settings: BOTH, cards: BUSY, tty: false });
  assert.equal(await told.boards('GateBolt/TEMPER', '--yes'), 0, told.output());
  assert.ok(!told.output().includes(QUESTION), told.output());
  assert.ok(told.output().startsWith(`${WARNING}\nSaved:`), told.output());
  assert.deepEqual(JSON.parse(told.read()).watch, ['GateBolt/TEMPER']);
});

test('dropping a board from all boards counts what each one has', async () => {
  const t = await vm({ settings: null, cards: { ...BUSY, p4: [{ n: 7, column: 'In Review' }] }, tty: false });
  assert.equal(await t.boards('GateBolt/TEMPER', '--yes'), 0, t.output());
  assert.ok(
    t
      .output()
      .startsWith(
        `${WARNING}\ntemper-rig/RIG has 1 unfinished card (In Progress or In Review) that this watcher will stop looking after.\n`,
      ),
    t.output(),
  );
});

test('dropping a board with no unfinished cards does not ask', async () => {
  const t = await vm({ settings: BOTH, cards: { p2: [{ n: 3, column: 'Done' }] } });
  assert.equal(await t.boards('GateBolt/TEMPER'), 0, t.output());
  assert.equal(
    t.output(),
    "Saved: builds from GateBolt/TEMPER. A running watcher uses it after the card it's building.",
  );
  assert.deepEqual(JSON.parse(t.read()).watch, ['GateBolt/TEMPER']);
});

test('a wrong watch key is replaced, with no boards counted as watched', async () => {
  const t = await vm({ settings: '{"cardCostLimitUsd": 40, "watch": "GateBolt"}', cards: BUSY });
  assert.equal(await t.boards('GateBolt/TEMPER'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { cardCostLimitUsd: 40, watch: ['GateBolt/TEMPER'] });
  assert.ok(!t.output().includes('unfinished'), t.output());
});

test('a card count that fails is said, and the save is still asked about', async () => {
  const kaneo: Route = (path) => (path.startsWith('/api/task/tasks/p2') ? refusal(403, 'FORBIDDEN') : undefined);
  const no = await vm({ settings: BOTH, kaneo, answers: ['n'] });
  assert.equal(await no.boards('GateBolt/TEMPER'), 1);
  const [first, ...rest] = no.output().split('\n');
  assert.match(first, /^couldn't count the cards on GateBolt\/LINKS: /);
  assert.deepEqual(rest, [QUESTION, UNCHANGED]);
  assert.equal(no.read(), BOTH);

  const yes = await vm({ settings: BOTH, kaneo, answers: ['y'] });
  assert.equal(await yes.boards('GateBolt/TEMPER'), 0, yes.output());
  assert.deepEqual(JSON.parse(yes.read()).watch, ['GateBolt/TEMPER']);
});

test('the same list again changes nothing', async () => {
  const before = '{"watch": ["GateBolt/*", "temper-rig/RIG"]}';
  const t = await vm({ settings: before });
  assert.equal(await t.boards('temper-rig/RIG', 'GateBolt/*'), 0, t.output());
  assert.equal(t.output(), 'The watch list is already that.');
  assert.equal(t.read(), before);
});

test('--all removes the key', async () => {
  const t = await vm({ settings: '{"cardCostLimitUsd": 40, "watch": ["GateBolt/TEMPER"]}' });
  assert.equal(await t.boards('--all'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { cardCostLimitUsd: 40 });
  assert.equal(t.output(), "Saved: builds from all boards. A running watcher uses it after the card it's building.");
  assert.deepEqual(t.net.asked, []);
  assert.deepEqual(t.restarts(), []);
});

test('--all when nothing is set says so', async () => {
  const t = await vm({ settings: '{"cardCostLimitUsd": 40}' });
  assert.equal(await t.boards('--all'), 0);
  assert.equal(t.output(), 'It already builds from all boards.');
  assert.equal(t.read(), '{"cardCostLimitUsd": 40}');
  const none = await vm({ settings: null });
  assert.equal(await none.boards('--all'), 0);
  assert.ok(!existsSync(none.file));
});

test('--all removes a watch key that is wrong', async () => {
  const t = await vm({ settings: '{"cardCostLimitUsd": 40, "watch": "GateBolt"}' });
  assert.equal(await t.boards('--all'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { cardCostLimitUsd: 40 });
  assert.equal(t.output(), "Saved: builds from all boards. A running watcher uses it after the card it's building.");
});

test('--all refuses a watch.json that is wrong elsewhere', async () => {
  for (const [settings, said] of [
    ['{"watch": ', /^~\/\.config\/temper\/watch\.json is not valid JSON: /],
    ['["watch"]', /^~\/\.config\/temper\/watch\.json must hold a JSON object$/],
    ['{"watch": ["GateBolt/*"], "cardCostLimitUsd": -1}', /cardCostLimitUsd must be a positive number/],
  ] as const) {
    const t = await vm({ settings });
    assert.equal(await t.boards('--all'), 1, settings);
    const [first, last] = t.stderr().split('\n');
    assert.match(first, said);
    assert.equal(last, UNCHANGED);
    assert.equal(t.read(), settings);
  }
});

test('--all refuses an unknown key even when watch is wrong too', async () => {
  const settings = '{"stallMinute":5,"watch":[]}';
  const t = await vm({ settings });
  assert.equal(await t.boards('--all'), 1, t.output());
  assert.match(t.stderr().split('\n')[0], /stallMinute isn't a setting temper knows/);
  assert.equal(t.read(), settings);
});

test('--all with entries is wrong usage', async () => {
  const t = await vm();
  assert.equal(await t.boards('--all', 'GateBolt/TEMPER'), 2);
  assert.ok(t.stderr().endsWith('temper boards --help says how to use it.'), t.stderr());
  assert.equal(t.read(), '{}');
});

test('a linked watch.json is refused', async () => {
  const t = await vm({ settings: null });
  const elsewhere = join(tempDir('temper-elsewhere-'), 'watch.json');
  writeFileSync(elsewhere, '{}');
  mkdirSync(join(t.home, '.config', 'temper'), { recursive: true });
  symlinkSync(elsewhere, t.file);
  for (const args of [['GateBolt/TEMPER'], ['--all']]) {
    assert.equal(await t.boards(...args), 1);
    assert.equal(t.stderr().split('\n').at(-1), '~/.config/temper/watch.json is a link; nothing was changed.');
  }
  assert.equal(readFileSync(elsewhere, 'utf8'), '{}');
  assert.deepEqual(t.net.asked, []);
});

test('a wrong watch key does not stop a new list, but a wrong file does', async () => {
  const wrong = await vm({ settings: '{"watch": "GateBolt/TEMPER"}' });
  assert.equal(await wrong.boards('GateBolt/TEMPER'), 0, wrong.output());
  assert.deepEqual(JSON.parse(wrong.read()), { watch: ['GateBolt/TEMPER'] });

  const before = '{"watch": ["GateBolt/TEMPER"], "cardCostLimitUsd": -1}';
  const t = await vm({ settings: before });
  assert.equal(await t.boards('GateBolt/TEMPER'), 1);
  assert.match(t.stderr(), /cardCostLimitUsd must be a positive number of US dollars\nNothing was changed\.$/);
  assert.equal(t.read(), before);
});

test('Kaneo unreadable is said and nothing is written', async () => {
  const down: Route = () => new TypeError('fetch failed');
  const shown = await vm({ kaneo: down });
  assert.equal(await shown.boards(), 1);
  assert.ok(shown.output().includes("can't reach Kaneo at https://kaneo.test"), shown.output());

  const before = '{"cardCostLimitUsd": 40}';
  const t = await vm({ settings: before, kaneo: down });
  assert.equal(await t.boards('GateBolt/TEMPER'), 1);
  assert.ok(t.output().includes("can't reach Kaneo at https://kaneo.test"), t.output());
  assert.ok(t.output().endsWith(UNCHANGED), t.output());
  assert.equal(t.read(), before);
});

test('the help says how entries are written', async () => {
  const t = await vm();
  assert.equal(await t.boards('--help'), 0);
  for (const said of ['<workspace>/<board>', '*', 'as Kaneo shows them on cards', '--all', '--yes', 'after the card']) {
    assert.ok(t.output().includes(said), said);
  }
});

test('every key boards writes to watch.json is one temper knows', async () => {
  const t = await vm();
  assert.equal(await t.boards('GateBolt/TEMPER', 'temper-rig/*'), 0, t.output());
  const keys = Object.keys(JSON.parse(t.read()));
  assert.deepEqual(
    keys.filter((key) => !KNOWN_SETTINGS.includes(key)),
    [],
  );
  assert.doesNotThrow(() => readWatchSettings({ home: t.home }));
});
