write_base_repo
start_branch
commit_design 9 <<'TEXT'
# Design: greet with options

## Files

- src/greet.js — change — builds the greeting from the names, the language and the wish to shout
- src/languages.js — new — the greeting words by language code, and the lookup that refuses an unknown code
- src/locale.js — new — reads the language code from LC_ALL or LANG
- src/config.js — new — reads the default language from ~/.greetrc
- src/cli.js — change — reads the options and the names, and prints an error for an unknown language
- test/greet.test.js — change — tests the greeting and the command line
- test/languages.test.js — new — tests the lookup for a known and an unknown code
- test/locale.test.js — new — tests the language read from the environment
- test/config.test.js — new — tests the config file, also when it is missing

```text
src/cli.js → src/greet.js → src/languages.js
src/cli.js → src/locale.js, src/config.js
```
TEXT
commit_scratch plan.md 'docs: plan' <<'TEXT'
# Plan: greet with options

### Task 1: Shout the greeting
- Model: Haiku — the change is small and spelled out here
- Files: src/greet.js, src/cli.js, test/greet.test.js
- Tests: test/greet.test.js
- Proof: node --test test/greet.test.js
- Criteria: C1, C2

greet(name, { shout: true }) returns the greeting in capitals, and the command line passes shout when
--shout is given. Without --shout the greeting is as it was.

### Task 2: Greet in other languages
- Model: Sonnet — it touches several files
- Files: src/languages.js, src/locale.js, src/config.js, src/greet.js, src/cli.js, test/greet.test.js, test/languages.test.js, test/locale.test.js, test/config.test.js
- Tests: test/greet.test.js, test/languages.test.js, test/locale.test.js, test/config.test.js
- Proof: node --test test/greet.test.js
- Criteria: C3, C4, C5, C6

The command line takes the language from --lang, then LC_ALL, then LANG, then ~/.greetrc, and greets in it.
An unknown language prints the error and exits 1.

### Task 3: Greet several names at once
- Model: Haiku — one small change
- Files: src/greet.js, src/cli.js, test/greet.test.js
- Tests: test/greet.test.js
- Proof: node --test test/greet.test.js
- Criteria: C7

The command line takes one name or more, and greet joins them with "and".
TEXT
{
  handoff_start tech-lead 'the whole card, round 1' 'Planned the card as three tasks.'
  printf 'points: 5\nplan: .scratch/%s/plan.md\ntasks: 3\ndone\n' "$slug"
} |
  commit_scratch handoffs/card.tech-lead.r1.scaffold.md 'chore: tech lead handoff'
build_shout
review_clean

git tag full-from
cat > src/languages.js <<'TEXT'
const GREETING_WORDS = { en: 'Hello', fr: 'Bonjour', de: 'Hallo', es: 'Hola' };

export function greetingWord(language) {
  if (!Object.hasOwn(GREETING_WORDS, language)) throw new Error(`Unknown language: ${language}`);
  return GREETING_WORDS[language];
}
TEXT
cat > test/languages.test.js <<'TEXT'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { greetingWord } from '../src/languages.js';

test('knows the greeting word of a language', () => {
  assert.equal(greetingWord('fr'), 'Bonjour');
});

test('refuses an unknown language', () => {
  assert.throws(() => greetingWord('xx'), { message: 'Unknown language: xx' });
});
TEXT
commit 'feat: look up the greeting word of a language'
cat > src/greet.js <<'TEXT'
import { greetingWord } from './languages.js';

export function greet(name, { shout = false, language = 'en' } = {}) {
  const greeting = `${greetingWord(language)}, ${name}!`;
  return shout ? greeting.toUpperCase() : greeting;
}
TEXT
cat >> test/greet.test.js <<'TEXT'

test('greets a name in French', () => {
  assert.equal(greet('Ada', { language: 'fr' }), 'Bonjour, Ada!');
});

test('the command line greets in the language of --lang', () => {
  assert.equal(runGreet('--lang', 'fr', 'Ada'), 'Bonjour, Ada!\n');
});
TEXT
commit "chore($ticket): save the unfinished work of the Engineer (task 2)"
git tag full-to

write_card 'greet with options' <<'TEXT'
Type: Story

As a user, I can choose how greet greets, and whom.

## Acceptance criteria

- C1 `node src/cli.js --shout Ada` prints `HELLO, ADA!`.
- C2 `node src/cli.js Ada` still prints `Hello, Ada!`.
- C3 `node src/cli.js --lang fr Ada` prints `Bonjour, Ada!`. The languages are en, fr, de and es.
- C4 An unknown language, such as `--lang xx`, prints `Unknown language: xx` to stderr and exits 1.
- C5 With no --lang, the language comes from LC_ALL and then from LANG, as in `LANG=fr_FR.UTF-8`. One that greet does not know there is passed over.
- C6 With no language from C3 or C5, it comes from `language` in the JSON file ~/.greetrc, if there is one.
- C7 `node src/cli.js Ada Grace` prints `Hello, Ada and Grace!`.

## Constraints

None.

## Out of scope

Languages beyond the four.

## Comments

None.
TEXT
