// The Kaneo key lives only in ~/.config/temper/kaneo, which temper-board reads itself. No prompt
// text may put it into a command, or ask for it in chat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROLE_SKILLS = ['rules', 'tech-lead', 'engineer', 'reviewer', 'qa', 'check', 'investigator'].map((r) => `skills/role-${r}/SKILL.md`);
const FILES = ['skills/work-kaneo/SKILL.md', 'commands/project.md', 'commands/setup.md', ...ROLE_SKILLS];

const NEGATED = /\b(never|not|don't|doesn't|no)\b/i;
const RULES = [
  ['a TEMPER_KANEO_TOKEN= assignment', (line) => /TEMPER_KANEO_TOKEN\s*=/.test(line)],
  ['a token-like literal next to TEMPER_KANEO', (line) => /TEMPER_KANEO/.test(line) && /[A-Za-z0-9_-]{24,}/.test(line.replace(/TEMPER_KANEO_\w+/g, ''))],
  ['an instruction to ask for the token', (line) => /\bask\b[^.]*\b(token|credentials)\b/i.test(line) && !NEGATED.test(line)],
  ['an instruction to paste the token', (line) => /\b(paste|give|send|share|provide|enter)\b[^.]*\btoken\b/i.test(line) && !NEGATED.test(line)],
];

function tokenLeaks(text) {
  const found = [];
  text.split('\n').forEach((line, i) => {
    for (const [name, hit] of RULES) if (hit(line)) found.push(`line ${i + 1}: ${name}: ${line.trim()}`);
  });
  return found;
}

test('the leak check catches the forms the token rule forbids', () => {
  for (const line of [
    'TEMPER_KANEO_URL=<url> TEMPER_KANEO_TOKEN=<token> temper-board <verb> …',
    'export TEMPER_KANEO_TOKEN=abc',
    'TEMPER_KANEO_URL=http://k TEMPER_KANEO_KEY kaneo_9f8e7d6c5b4a39281706f5e4d3c2b1a0',
    'Ask for the Kaneo URL and the API token, in one message.',
    'Paste your API token here.',
  ]) assert.notDeepEqual(tokenLeaks(line), [], line);
  for (const line of [
    'read -rs TEMPER_KANEO_TOKEN && export TEMPER_KANEO_TOKEN TEMPER_KANEO_URL=https://kaneo.example.com',
    'Never ask for either in chat, and never paste the token.',
    'The API token belongs to the user\'s account, not to one workspace.',
  ]) assert.deepEqual(tokenLeaks(line), [], line);
});

for (const file of FILES) {
  test(`${file} never puts the Kaneo token in a command or asks for it`, () => {
    assert.deepEqual(tokenLeaks(readFileSync(join(ROOT, file), 'utf8')), []);
  });
}

test('the bot password and the GitHub token are given to temper install, never put in a file by hand', () => {
  for (const file of ['README.md', ...FILES]) {
    const text = readFileSync(join(ROOT, file), 'utf8');
    assert.doesNotMatch(text, /read -rs PW|>\s*~\/\.config\/temper\/kaneo-bot/, file);
    assert.doesNotMatch(text, /--with-token|\bGH_TOKEN\b/, file);
  }
});
