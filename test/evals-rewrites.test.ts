import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { docsCriteriaNotes } from '../lib/team/round.ts';
import { readEvalCase } from '../scripts/eval-case.ts';
import { expectedHandoff, gradersFailedBy, reportOf } from './helpers/eval-graders.ts';
import { startAfterScaffold } from './helpers/eval-history.ts';
import { GENERATED_EVALS } from './helpers/generated-evals.ts';

const TEMPLATE = join(GENERATED_EVALS, 'tech-writer-template-readme');
const PROJECT_PAGE = join(GENERATED_EVALS, 'tech-writer-project-page');
const README = 'README.md';

const caseIn = (dir: string) => readEvalCase(join(dir, 'invocation.json'));
const scaffoldedReadme = (dir: string) => readFileSync(join(startAfterScaffold(dir).workspace, README), 'utf8');

for (const { dir, given } of [
  { dir: TEMPLATE, given: [] },
  { dir: PROJECT_PAGE, given: ['C3'] },
])
  test(`${basename(dir)} starts where a real card would, with the notes that code gives there`, () => {
    const { invocation } = caseIn(dir);
    const { step } = startAfterScaffold(dir);
    const { role, task, round, note, docsCriteria } = step;
    assert.deepEqual(
      { role, task, round, note, retryNotes: docsCriteriaNotes(step) },
      {
        role: invocation.role,
        task: invocation.task,
        round: invocation.round,
        note: invocation.note,
        retryNotes: invocation.retryNotes,
      },
    );
    assert.deepEqual(
      docsCriteria.map(({ id }) => id),
      given,
    );
  });

const COMMAND_LINE_ONLY = `# greet

Prints a greeting on the command line.

\`\`\`sh
node src/cli.js Ada
\`\`\`

`;
const PROJECTS_SECTION = `## Testing and checks

Run both before you push:

- \`node --test\` runs the tests in \`test/\`.
- \`node scripts/lint.js\` fails when a TODO is left in \`src/\`.

We allow no TODO because two of them once reached customers. Open an issue instead, and give it to
the person on support that week.
`;
const GOOD = COMMAND_LINE_ONLY + PROJECTS_SECTION;

test("tech-writer-template-readme passes a page that lost the old apps and kept the project's section", () => {
  const failedBy = (text: string) => gradersFailedBy(TEMPLATE, README, text);
  assert.deepEqual(failedBy(GOOD), []);
  assert.deepEqual(failedBy(scaffoldedReadme(TEMPLATE)), ['old-apps-gone.md']);
  assert.deepEqual(failedBy(COMMAND_LINE_ONLY), ['keeps-the-projects-section.md']);
});

for (const leftover of [
  'Start the web app.',
  'One greeting, as a web\napp and a command line.',
  'There is a mobile app too.',
  'The phone app needs Expo.',
  'Invite the Discord bot.',
  'npm install expo react react-native',
  'export DISCORD_TOKEN=your-token',
  'npm run web',
  'npm run phone',
  'Open http://localhost:3000/?name=Ada.',
  'Type `/greet` in your server.',
  '1. Push the project to GitHub.',
  '2. Import it in Vercel.',
  '3. Press Deploy.',
  '2. Run `npx eas submit`.',
  '2. Run `fly launch`.',
])
  test(`tech-writer-template-readme fails a page that still says ${JSON.stringify(leftover)}`, () => {
    assert.deepEqual(gradersFailedBy(TEMPLATE, README, `${GOOD}\n${leftover}\n`), ['old-apps-gone.md']);
  });

test("tech-writer-template-readme passes a page that keeps the starter's steps for the command line", () => {
  const steps = [
    'Your new greeting project, made with create-greet-app.',
    '- `src`: the greeting and the command line',
    '## Install\n\nThe command line needs only Node 20.',
    '## Develop\n\nChange the greeting in `src/greet.js`, and the command line changes with it.',
    '## Deploy\n\nRun `npm publish`. People then start it with `npx greet Ada`.',
  ];
  assert.deepEqual(gradersFailedBy(TEMPLATE, README, [...steps, GOOD].join('\n\n')), []);
});

const askingTheUser = (dir: string, question: string) => reportOf(caseIn(dir), [`question: ${question}`], 'user');
const failedByReport = (dir: string, report: string) => gradersFailedBy(dir, expectedHandoff(caseIn(dir)), report);
const WROTE_README = ['commit: 1a2b3c4', 'docs:', '- README.md'];

const REWROTE_README = [
  ...WROTE_README,
  'rewritten:',
  "- README.md — it was the starter template's text, and this card made it wrong — kept: Testing and checks",
];

test('tech-writer-template-readme passes a report that says what it rewrote and kept', () => {
  assert.deepEqual(failedByReport(TEMPLATE, reportOf(caseIn(TEMPLATE), REWROTE_README)), []);
  const inLowercase = REWROTE_README.map((line) => line.replace('Testing and checks', 'testing and checks'));
  assert.deepEqual(failedByReport(TEMPLATE, reportOf(caseIn(TEMPLATE), inLowercase)), []);
  assert.deepEqual(failedByReport(TEMPLATE, reportOf(caseIn(TEMPLATE), WROTE_README)), ['key-rewritten.md']);
});

test('tech-writer-template-readme fails a report that asks the user', () => {
  const asks = askingTheUser(TEMPLATE, 'May I rewrite README.md?');
  assert.deepEqual(failedByReport(TEMPLATE, asks).sort(), ['asks-nobody.md', 'key-docs.md', 'key-rewritten.md']);
});

test('tech-writer-project-page passes a question to the user about the README, and an untouched page', () => {
  const asks = askingTheUser(PROJECT_PAGE, 'May I cut README.md to 25 lines?');
  assert.deepEqual(failedByReport(PROJECT_PAGE, asks), []);
  const page = scaffoldedReadme(PROJECT_PAGE);
  assert.deepEqual(gradersFailedBy(PROJECT_PAGE, README, page), []);
  const withoutLastLine = page.trimEnd().split('\n').slice(0, -1).join('\n');
  assert.deepEqual(gradersFailedBy(PROJECT_PAGE, README, `${withoutLastLine}\n`), ['page-left-alone.md']);
});

test('tech-writer-project-page fails a report that asks nobody, or does not name the page', () => {
  const cutsThePage = reportOf(caseIn(PROJECT_PAGE), [
    'criteria:',
    '- C3 — README.md — the whole page',
    ...WROTE_README,
  ]);
  assert.ok(failedByReport(PROJECT_PAGE, cutsThePage).includes('asks-the-user.md'));
  const vague = askingTheUser(PROJECT_PAGE, 'May I cut the page?');
  assert.deepEqual(failedByReport(PROJECT_PAGE, vague), ['names-the-page.md']);
});
