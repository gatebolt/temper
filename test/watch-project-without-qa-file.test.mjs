import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bash, commit, GATE, HANG, report, writeFile } from './helpers/build-rig.mjs';
import { session } from './helpers/fix-sessions.mjs';
import { pullRequests } from './helpers/team-watcher.mjs';
import { polls, pollUntil } from './helpers/typed-cards.mjs';
import { git, lastQaCard, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

const PROJECT = 'project/KAN-1-ship-it';
const FIRST = 'feat/KAN-2-say-how-to-try-the-app';
const QA_FILE = '.claude/skills/qa/SKILL.md';
const DOCS_EXAMPLE = 3;
const WRITES_QA_FILE = session(
  writeFile(QA_FILE, '---\nname: qa\ndescription: How to start this app and try it.\n---\n\n# Try the app'),
  commit(QA_FILE), report(DOCS_EXAMPLE, ['- README.md', `- ${QA_FILE}`]));
const CHECKS_CLEAN = session(bash(GATE), report(0,
  ['- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 42 pass', `- ${GATE} — it runs`]));

const projectWithoutQaFile = () => setup({
  mergesOnGithub: true,
  gates: GATE,
  files: { [QA_FILE]: undefined },
  cards: [
    { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it', labels: ['designed'] },
    story({ key: 'first', type: 'chore', labels: ['docs-only'], parent: 'init', title: 'Say how to try the app' }),
    story({ parent: 'init', blockedBy: ['first'] }),
    lastQaCard(['first', 's']),
  ],
  script: {
    'KAN-2 tech-writer card': [WRITES_QA_FILE],
    'KAN-2 check card': [CHECKS_CLEAN],
    'KAN-3 architect card': [HANG],
  },
});

const setFirstPr = (t, changes) => t.setGh({ prs: pullRequests(t).map((pr) => ({ ...pr, ...changes })) });

function mergeAsUser(t) {
  const { remote } = t.repos['o/app'];
  git(['--git-dir', remote, 'update-ref', `refs/heads/${PROJECT}`, `refs/heads/${FIRST}`]);
  setFirstPr(t, { state: 'MERGED' });
}

test('a project in a repo without a QA file: its first ticket writes it, the user merges that, and the next one starts', async () => {
  const t = await projectWithoutQaFile();
  await pollUntil(t, () => pullRequests(t)[0]?.draft === false, "the first ticket's pull request to be ready");
  setFirstPr(t, { checks: ['pass'] });
  await pollUntil(t, () => t.columnNow('first') === 'In Review', 'the first ticket to be in review');
  await polls(t, 5);
  assert.deepEqual(pullRequests(t).map(({ head, base, state }) => [head, base, state]), [[FIRST, PROJECT, 'OPEN']]);
  assert.deepEqual([t.columnNow('first'), t.columnNow('s')], ['In Review', 'Ready']);
  assert.ok(t.comments('first').join('\n').includes(`it changes ${QA_FILE}, which Claude Code loads and runs`));
  assert.deepEqual([...new Set(sessionTickets(t))], ['KAN-2']);

  mergeAsUser(t);
  await pollUntil(t, () => sessionTickets(t).includes('KAN-3'), 'the next ticket to start');
  assert.deepEqual([t.columnNow('first'), t.columnNow('s')], ['Done', 'In Progress']);
  assert.deepEqual([...t.needsYou('first'), ...t.needsYou('s')], []);
  assert.equal(t.onRemote(`refs/heads/main:${QA_FILE}`), null);
});
