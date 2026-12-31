import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { proofProblem } from '../lib/team/core/check-proof.ts';
import type { Evidence, Run } from '../lib/team/core/evidence.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { readLoggedCommands, type LoggedExit } from '../lib/team/core/logged-commands.ts';
import { noteFileText } from '../lib/team/core/note.ts';
import { qaLines } from '../lib/team/core/qa-lines.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import { qaFailures } from '../lib/team/core/roles/qa.ts';
import { rulesBlock } from '../lib/team/core/rules.ts';
import { startMessage } from '../lib/team/core/start-message.ts';
import type { CardType, DoneHandoff, Handoff, Invocation, Refusal, RetryNote } from '../lib/team/core/types.ts';
import { follow, oneTask, testedAs } from './helpers/follow-card.ts';
import { startLines } from './helpers/handoff-text.ts';
import { reviewInput } from './helpers/review-input.ts';
import { followSplit } from './helpers/split-card.ts';

const SHOTS = '.scratch/export-csv/qa/';
const C1_SHOT = `${SHOTS}c1-output.txt`;
const EXPORTS = 'bin/export-csv rows.json';
const C1_PASSES = `C1 pass — ran \`${EXPORTS}\` — saw a header row`;

type Written = { result?: 'pass' | 'fail'; criteria: string[]; screenshots?: string[]; ids?: string[] };

function readReport(lines: readonly string[], ids = ['C1']): Handoff | Refusal {
  const facts = { ...STORY_FACTS, criteria: ids, changedFiles: [], committedFiles: [] };
  return readHandoff('card.qa.r1.s1.md', [...startLines('qa'), ...lines, 'done'].join('\n'), facts);
}

function report({ result = 'pass', criteria, screenshots, ids }: Written): Handoff | Refusal {
  const listed = (key: string, items: readonly string[]) => [`${key}:`, ...items.map((item) => `- ${item}`)];
  const shots = screenshots === undefined ? ['screenshots: none'] : listed('screenshots', screenshots);
  return readReport([`result: ${result}`, ...listed('criteria', criteria), 'docs: pass — they fit', ...shots], ids);
}

function readableReport(written: Written): DoneHandoff {
  const read = report(written);
  assert.ok('kind' in read && read.kind === 'done', JSON.stringify(read));
  return read;
}

function ran(command: string, exit: LoggedExit = 'passed', folder = '/w'): Run {
  return { command, exit, folder, duringRun: null, problem: 'the handoff does not list it' };
}

function judge(written: Written, runs: readonly Run[], found: Partial<Evidence> = {}): ReturnType<typeof proofProblem> {
  return proofProblem(readableReport(written), {
    runs,
    skills: [],
    testFiles: [],
    testFilesAtStart: [],
    cardType: 'story',
    mayHaveOldTests: false,
    worktree: '/w',
    screenshotsNotThere: [],
    screenshotsFromBefore: [],
    whyRunsWereLost: null,
    whySkillsWereLost: null,
    withoutSecrets: (text) => text,
    ...found,
  });
}

const RIGHT_LINE =
  '"- <id> pass|fail — ran `<command>`, `<command>` — saw <what>, or <id> pass|fail — looked at `<screenshot>` — saw <what>"';

for (const line of [
  'C1 pass — it exports',
  'C1 pass — ran bin/export-csv — saw a header row',
  `C1 pass — ran \`${EXPORTS}\``,
  `C1 pass — ran \`${EXPORTS}\` — saw `,
  `C1 pass — looked at \`${C1_SHOT}\``,
  'C1 not-run',
])
  test(`a line without what was run or looked at, and what was seen, is refused with the right line: ${line}`, () => {
    assert.deepEqual(report({ criteria: [line] }), {
      refused: `qa handoff: criteria: expected "criteria:" then ${RIGHT_LINE} lines: ${line.trimEnd()}`,
    });
  });

test('each line gives its commands or its screenshot, and what was seen, whatever signs a command has', () => {
  const joined = 'cut -d, -f1 rows.csv | sort; echo " — saw "';
  assert.deepEqual(
    qaLines([
      `C1 pass — ran \`${joined}\`, \`${EXPORTS}\` — saw \`a\`, \`b\` — in order`,
      `C2 fail – looked at \`${SHOTS}c2-list.png\` – saw an empty list`,
      'J1.3 not-run — J1.2',
    ]),
    [
      { id: 'C1', result: 'pass', ran: [joined, EXPORTS], screenshot: null, saw: '`a`, `b` — in order' },
      { id: 'C2', result: 'fail', ran: [], screenshot: `${SHOTS}c2-list.png`, saw: 'an empty list' },
      { id: 'J1.3', result: 'not-run', failedStep: 'J1.2' },
    ],
  );
});

test('a line that is not in the format is refused by the reader of lines, and named', () => {
  const read = qaLines([C1_PASSES, 'C2 pass — ok']);
  assert.ok('refused' in read);
  assert.match(read.refused, /^criteria: a line is "<id> pass\|fail — ran .*": C2 pass — ok$/);
});

test('a command that is in the log, and ended, proves a pass, whatever folder it ran in', () => {
  assert.equal(judge({ criteria: [C1_PASSES] }, [ran(EXPORTS)]), null);
  assert.equal(judge({ criteria: [C1_PASSES] }, [ran(`cd /w/a && ${EXPORTS} 2>&1`, 'passed', '/w/b')]), null);
  assert.equal(
    judge({ criteria: [C1_PASSES] }, [
      { command: EXPORTS, exit: 'passed', folder: null, duringRun: null, problem: 'none' },
    ]),
    null,
  );
});

test('a command that failed proves a pass, as an error case must fail', () => {
  assert.equal(judge({ criteria: [C1_PASSES] }, [ran(EXPORTS, 'failed')]), null);
});

test('a command that is not in the log is refused by name', () => {
  assert.deepEqual(judge({ criteria: ['C1 pass — ran `npm start` — saw the page'] }, [ran(EXPORTS)]), {
    refused:
      'criteria: C1 ran: `npm start` is not in the log: name the whole command exactly as you gave it to Bash, or run it now',
  });
});

test('a command that is only a part of what ran is refused with the whole call, without its secret', () => {
  const written = { criteria: ['C1 pass — ran `npm start` — saw the page'] };
  const withoutSecrets = (text: string) => text.replaceAll('hunter2', '[redacted]');
  assert.deepEqual(judge(written, [ran('KEY=hunter2 npm start | head')], { withoutSecrets }), {
    refused:
      'criteria: C1 ran: `npm start` is not in the log, but "KEY=[redacted] npm start | head" is: when you judged by that, name the whole call exactly as you gave it to Bash, or run `npm start` now in a call of its own',
  });
});

const STARTS = { criteria: ['C1 pass — ran `npm start` — saw the page'] };

for (const call of ['# check the page\nnpm start', 'PORT=`cat port` npm start'])
  test(`a command in a call that fits in no line is to be run alone, not to be named whole: ${call}`, () => {
    assert.deepEqual(judge(STARTS, [ran(call)]), {
      refused: `criteria: C1 ran: \`npm start\` is not in the log, but "${call}" is, which has a line break or a backtick, so it can't stand in a line: run \`npm start\` now in a call of its own`,
    });
  });

for (const session of ['s1', 'an-earlier-try'])
  test(`the call in which QA wrote its report (${session}) never counts as the longer call`, () => {
    const file = `.scratch/export-csv/handoffs/card.qa.r1.${session}.md`;
    const writesReport = ran(`cat > ${file} <<'EOF'\n- ${STARTS.criteria[0]}\nEOF`);
    assert.match(
      JSON.stringify(judge(STARTS, [ran('npm start | head'), writesReport])),
      /but \\"npm start \| head\\" is/,
    );
    assert.match(
      JSON.stringify(judge(STARTS, [writesReport])),
      /`npm start` is not in the log: name the whole command/,
    );
  });

for (const ending of ['&', ' &', ' > out.log 2>&1 & ', ' &\n'])
  test(`a pass by a command that was sent to the background is refused, and one that failed is not: ${JSON.stringify(ending)}`, () => {
    const command = `./long.sh${ending.trimEnd()}`;
    const criteria = (result: string) => [`C1 ${result} — ran \`${command}\` — saw it start`];
    const runs = [ran(`./long.sh${ending}`)];
    assert.match(
      JSON.stringify(judge({ criteria: criteria('pass') }, runs)),
      /C1 pass: nobody saw `\.\/long\.sh.*&` end/,
    );
    assert.equal(judge({ result: 'fail', criteria: criteria('fail'), screenshots: [C1_SHOT] }, runs), null);
  });

test('a & elsewhere in a command sends nothing to the background', () => {
  for (const command of [
    './long.sh && ./next.sh',
    './long.sh 2>&1',
    'echo a \\&',
    './server & sleep 1; curl -s localhost',
  ])
    assert.equal(judge({ criteria: [`C1 pass — ran \`${command}\` — saw it`] }, [ran(command)]), null, command);
});

test('QA is not told to name a longer call that would be refused too, as nobody saw it end', () => {
  const written = { criteria: ['C1 pass — ran `./long.sh` — saw it'] };
  const inBackground = ran('./long.sh > out.log 2>&1 &');
  assert.match(JSON.stringify(judge(written, [inBackground])), /C1 pass: nobody saw `\.\/long\.sh` end/);
  assert.match(
    JSON.stringify(judge(written, [ran('./long.sh | tail'), inBackground])),
    /but \\"\.\/long\.sh \| tail\\" is/,
  );
});

for (const exit of ['background', 'no-result', 'timed-out'] as const) {
  const written = (result: 'pass' | 'fail') => ({
    result,
    criteria: [`C1 ${result} — ran \`./long.sh\` — saw no end`],
    ...(result === 'fail' ? { screenshots: [C1_SHOT] } : {}),
  });

  test(`a pass by a command that nobody saw end (${exit}) is refused`, () => {
    assert.deepEqual(judge(written('pass'), [ran('./long.sh', exit)]), {
      refused:
        'criteria: C1 pass: nobody saw `./long.sh` end, as it was cut off, or it ran in the background and no end was recorded: run it in the foreground, with a timeout that fits it. When it never ends by itself, name the command that showed what it did. When it should have ended, C1 fails',
    });
  });

  test(`a failure may be shown by a command that nobody saw end (${exit}), as a product can hang`, () => {
    assert.equal(judge(written('fail'), [ran('./long.sh', exit)]), null);
  });
}

for (const [ending, isPass] of [
  ['completed (exit code 0)', true],
  ['failed with exit code 1', true],
  ['failed with exit code 124', false],
  ['failed with exit code 137', false],
  [null, false],
] as const)
  test(`a run in the background ${isPass ? 'proves a pass' : 'proves none'} when the log says: ${ending}`, () => {
    const call = { type: 'tool_use', id: 'a', name: 'Bash', input: { command: EXPORTS, run_in_background: true } };
    const started = { type: 'tool_result', tool_use_id: 'a', content: 'started' };
    const end = `<task-notification>\n<tool-use-id>a</tool-use-id>\n<status>done</status>\n<summary>Background command "Export" ${ending}</summary>\n</task-notification>`;
    const lines = [
      { type: 'assistant', message: { content: [call] } },
      { type: 'user', message: { content: [started] }, toolUseResult: { backgroundTaskId: 'b1' } },
      { type: 'queue-operation', operation: 'enqueue', content: end, timestamp: '2026-12-31T10:00:00Z' },
    ].slice(0, ending === null ? 2 : 3);
    const { commands } = readLoggedCommands({ session: lines.map((l) => JSON.stringify(l)).join('\n'), helpers: [] });
    const run: Run = { ...ran(EXPORTS, commands[0].exit), duringRun: { changed: ['a.txt'] } };
    const refusal = JSON.stringify(judge({ criteria: [C1_PASSES] }, [run]));
    assert.match(refusal, isPass ? /^null$/ : /nobody saw `bin\/export-csv rows\.json` end/);
  });

test('a pass counts once a command that was cut off has run to its end', () => {
  assert.equal(judge({ criteria: [C1_PASSES] }, [ran(EXPORTS, 'no-result'), ran(EXPORTS)]), null);
});

test('a failure by a command that never ran is refused too', () => {
  const written: Written = { result: 'fail', criteria: ['C1 fail — ran `npm start` — saw 1'], screenshots: [C1_SHOT] };
  assert.match(JSON.stringify(judge(written, [])), /C1 ran: `npm start` is not in the log/);
});

test('one refusal names every command and every screenshot that is wrong', () => {
  const written = {
    ids: ['C1', 'C2', 'C3'],
    criteria: [
      'C1 pass — ran `one`, `two` — saw 1',
      'C2 pass — ran `three` — saw 3',
      `C3 pass — looked at \`${SHOTS}c3.png\` — saw it`,
    ],
  };
  const problem = judge(written, [ran('two')], {
    screenshotsNotThere: [`${SHOTS}c3.png`],
    screenshotsFromBefore: [`${SHOTS}c4.png`],
  });
  assert.ok(problem !== null && 'refused' in problem);
  assert.deepEqual(
    problem.refused.split(' — and ').map((each) => each.split(':').slice(0, 3).join(':')),
    [
      'criteria: C1 ran: `one` is not in the log',
      'criteria: C2 ran: `three` is not in the log',
      `screenshots: ${SHOTS}c3.png is not there, or is empty: take it again, or leave it out`,
      `screenshots: ${SHOTS}c4.png is from an earlier round, so it does not show the product as it is now: take it again, or leave it out`,
    ],
  );
});

test('a command that may be in a lost log is the fault of temper, not of QA', () => {
  const whyRunsWereLost = 'earlier session s0 may hold the proof';
  assert.deepEqual(judge({ criteria: [C1_PASSES] }, [], { whyRunsWereLost }), { brokenTool: whyRunsWereLost });
});

test('a file that was looked at must be with the screenshots of the card, and shows a failure as they do', () => {
  const lookedAt = (file: string): Written => ({
    result: 'fail',
    criteria: [`C1 fail — looked at \`${file}\` — saw nothing`],
  });
  assert.match(JSON.stringify(report(lookedAt('/tmp/c1-list.png'))), /screenshots: \/tmp\/c1-list\.png is not in /);
  assert.ok('kind' in report(lookedAt(C1_SHOT)));
});

const stepPasses = (id: string) => `${id} pass — ran \`${EXPORTS}\` — saw it`;
const stepFails = (id: string) => `${id} fail — ran \`${EXPORTS}\` — saw nothing`;
const JOURNEYS = ['J1.1', 'J1.2', 'J1.3', 'J2.1'];

test('a step may be not-run after a failed step of the same test', () => {
  const criteria = [stepPasses('J1.1'), stepFails('J1.2'), 'J1.3 not-run — J1.2', stepPasses('J2.1')];
  const read = report({ result: 'fail', ids: JOURNEYS, criteria, screenshots: [`${SHOTS}j1-step-2.png`] });
  assert.ok('kind' in read, JSON.stringify(read));
});

for (const [what, ids, criteria, wrong] of [
  [
    'a step of another test failed',
    JOURNEYS,
    [stepPasses('J1.1'), stepFails('J1.2'), stepPasses('J1.3'), 'J2.1 not-run — J1.2'],
    'J2.1',
  ],
  [
    'only a later step failed',
    JOURNEYS,
    ['J1.1 not-run — J1.2', stepFails('J1.2'), stepPasses('J1.3'), stepPasses('J2.1')],
    'J1.1',
  ],
  [
    'the step it names passed',
    JOURNEYS,
    [stepPasses('J1.1'), stepFails('J1.2'), 'J1.3 not-run — J1.1', stepPasses('J2.1')],
    'J1.3',
  ],
  ['it is no step of a test', ['C1', 'C2'], [stepFails('C1'), 'C2 not-run — C1'], 'C2'],
] satisfies [string, string[], string[], string][])
  test(`a not-run line is refused when ${what}`, () => {
    assert.deepEqual(report({ result: 'fail', ids, criteria }), {
      refused: `qa handoff: criteria: ${wrong} is not-run, but only a step after a failed step of the same test may be: run it, or ask`,
    });
  });

for (const [ids, file, isShown] of [
  [['J1.1', 'J1.2', 'J1.3'], 'j1-step-3.png', true],
  [['J1.1', 'J1.2', 'J1.3'], 'j1-step-3-list.png', true],
  [['J1.1', 'J1.2', 'J1.3'], 'j1-step-30.png', false],
  [['J1.1', 'J1.2', 'J1.3'], 'j1.3-list.png', false],
  [['KAN-14.J1.1'], 'KAN-14.J1-step-1.png', true],
  [['KAN-14.J1.1'], 'j1-step-1.png', false],
  [['C1', 'C2'], 'c2-list.png', true],
  [['C1', 'C2'], 'c2.png', false],
] satisfies [string[], string, boolean][]) {
  const failed = ids[ids.length - 1];
  test(`${file} ${isShown ? 'shows' : 'does not show'} that ${failed} failed`, () => {
    const criteria = [...ids.slice(0, -1).map(stepPasses), stepFails(failed)];
    const read = report({ result: 'fail', ids, criteria, screenshots: [`${SHOTS}${file}`] });
    assert.equal('kind' in read, isShown, JSON.stringify(read));
  });
}

test('the refusal for a failed step names both forms that its screenshot may have', () => {
  const shots = [`${SHOTS}j1-step-20.png`];
  assert.deepEqual(report({ result: 'fail', ids: ['J1.2'], criteria: [stepFails('J1.2')], screenshots: shots }), {
    refused: 'qa handoff: screenshots: J1.2 failed and no file name starts j1-step-2- or j1-step-2.',
  });
});

test('only on a QA card is QA told of not-run, in the shape, the example and the rules', () => {
  const rulesOn = (cardType: CardType) =>
    rulesBlock({
      ...reviewInput('qa'),
      ...{ note: null, retryNotes: [], notePath: null, ticket: 'KAN-14', slug: 'kan-14-links', task: 'card' },
      ...{ round: 1, sessionId: 's1', base: 'main', cardType, docsOnly: false, projectDesign: null, gates: [] },
    } as Invocation);
  const onQaCard = rulesOn('e2e');
  assert.ok(onQaCard.includes('saw <what>, or <id> not-run — <id of the failed step>'), onQaCard);
  assert.ok(onQaCard.includes('- J1.3 not-run — J1.2\n'));
  assert.ok(onQaCard.includes('- .scratch/export-csv/qa/j1-step-2.png'));
  assert.match(onQaCard, /Its tests are in `\.scratch\/kan-14-links\/tests\.md`, as the cards had them/);
  assert.match(
    onQaCard,
    /A failed step needs a screenshot whose file name starts `j1-step-2-` or `j1-step-2\.`, when `J1\.2` failed\./,
  );
  assert.ok(onQaCard.includes('Naming the whole call is the safe way.'), onQaCard);
  assert.doesNotMatch(onQaCard, /starts with its id and a dash/);
  assert.doesNotMatch(rulesOn('story'), /not-run|tests\.md|end-to-end/);
});

const template = (name: string) => readFileSync(new URL(`../lib/team/briefs/${name}.md`, import.meta.url), 'utf8');
const REFUSED: RetryNote = {
  reason: 'handoff-refused',
  to: 'qa',
  about: { role: 'qa', task: 'card', round: 1 },
  why: 'docs is missing',
};

test('no text that QA gets has the word "level"', () => {
  const afterFix = follow(oneTask, { rounds: { 'qa card r1': testedAs('fail', 'fail') } }).roleSteps;
  const steps = [...afterFix, ...followSplit().roleSteps].filter(({ role }) => role === 'qa');
  assert.ok(steps.length > 2);
  for (const { task, round, note } of steps) {
    for (const retryNotes of [[], [REFUSED]] as const) {
      const text = noteFileText(note, retryNotes);
      const invocation = {
        ...reviewInput('qa'),
        ...{ note, retryNotes, notePath: text === null ? null : 'n.md' },
        ...{ ticket: 'KAN-12', slug: 'export-csv', task, round, sessionId: 's1', base: 'main' },
        ...{ cardType: 'story', docsOnly: false, projectDesign: null, gates: [] },
      } as Invocation;
      const told = `${startMessage({ shared: template('shared'), role: template('qa') }, invocation)}\n${text ?? ''}`;
      assert.doesNotMatch(told, /\blevels?\b/i);
    }
  }
});

test('a stuck report and a question that judge a criterion are refused, so neither is a pass or a fail', () => {
  const criteria = ['criteria:', `- ${C1_PASSES}`];
  const question = [...startLines('qa', { to: 'user' }), ...criteria, 'question: Which phone?', 'done'].join('\n');
  assert.match(
    JSON.stringify(readReport([...criteria, 'command: npm start', 'stuck: it hangs'])),
    /a stuck handoff has only command: and commit:, not criteria/,
  );
  assert.match(
    JSON.stringify(readHandoff('card.qa.r1.s1.md', question, { ...STORY_FACTS, committedFiles: [] })),
    /a handoff that asks a question has no other keys/,
  );
});

test('a failed line is a failure to fix, however the rest of it is worded', () => {
  const fields = { criteria: ['C1 pass — it did not fail', 'C2 fail — a comma', stepFails('C3')], docs: 'pass — ok' };
  const read = { ...readableReport({ criteria: [C1_PASSES] }), fields };
  assert.deepEqual(qaFailures(read, []), { product: ['C2 fail — a comma', stepFails('C3')], docs: [] });
});

test('a failed line goes to the Tech writer by its id alone, whatever the line says', () => {
  const ofTask = 'C1 fail — ran `cat C3.md` — saw nothing on C3';
  const ofTechWriter = 'C3 fail — looked at `.scratch/export-csv/qa/c3-readme.png` — saw no example';
  const passed = 'C4 pass — ran `cat README.md` — saw C4 fail';
  const fields = { criteria: [ofTask, ofTechWriter, passed], docs: 'fail — no flag' };
  const read = { ...readableReport({ criteria: [C1_PASSES] }), fields };
  assert.deepEqual(qaFailures(read, ['C3', 'C4']), {
    product: [ofTask],
    docs: [ofTechWriter, 'docs: fail — no flag'],
  });
});
