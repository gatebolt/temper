import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRANCH, FAILS } from './helpers/build-rig.mjs';
import { buildNextCard, everyRole, git, initEvent, pluginOf, setup, story } from './helpers/watch-setup.mjs';

test('REPORTS says which versions the role ran with', async () => {
  const t = await setup({ cards: [story()], script: { '*': [initEvent, FAILS] } });
  const { pluginDir } = pluginOf(t, '0.17.0');
  await buildNextCard({ ...t.opts, pluginDir });
  assert.match(t.comment('s', 'REPORTS'),
    /^versions: temper 0\.17\.0, Claude Code 2\.1\.351, superpowers 7\.0\.2, mattpocock-skills 1\.3\.1$/m);
});

const COMMIT = { sh: 'git commit -q --allow-empty -m "feat: one"' };
const newestMessage = (t) => git(['-C', t.clone(), 'log', '-1', '--format=%B', `refs/heads/${BRANCH}`]);
const firstSession = (t) => t.cardState('KAN-1').sessions[0];

test("a role's commits carry the conventional title and trailers", async () => {
  const t = await setup({ cards: [story()], script: { '*': [COMMIT, FAILS] } });
  await buildNextCard(t.opts);
  assert.equal(newestMessage(t), `feat(KAN-1): one\n\nTemper-Card: KAN-1\nTemper-Sessions: ${firstSession(t)}`);
});

test("a clone with its own core.hooksPath still gets the card's title and trailers, and runs its own hooks", async () => {
  const t = await setup({ cards: [story()] });
  const log = join(t.base, 'own-hooks.log');
  const hook = (name, line) => `printf '#!/bin/sh\\n${line} >> ${log}\\n' > .husky/${name}`;
  everyRole(t, [
    { sh: ['mkdir -p .husky', hook('pre-commit', 'echo pre-commit'), hook('commit-msg', 'head -n 1 "$1"'),
      'chmod +x .husky/pre-commit .husky/commit-msg', 'git config core.hooksPath .husky'].join(' && ') },
    COMMIT, FAILS,
  ]);
  await buildNextCard(t.opts);
  assert.equal(newestMessage(t), `feat(KAN-1): one\n\nTemper-Card: KAN-1\nTemper-Sessions: ${firstSession(t)}`);
  assert.equal(readFileSync(log, 'utf8'), 'pre-commit\nfeat(KAN-1): one\n');
});
