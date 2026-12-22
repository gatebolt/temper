# TEMPER-120 format changes: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every handoff and note says who it is from, who it is to and what it is about, every handoff carries a summary, and the keys the later slices need exist.

**Architecture:** All of it is in the pure core, `lib/team/core`. One module owns the starting lines, one table says who may ask whom, and a key can be required only when another key has a given value. The start message is built from the same tables the parser checks.

**Tech Stack:** TypeScript run directly by Node 26, `node:test`, no new dependencies.

**Spec:** `.scratch/format-changes/spec.md`

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:work`'s `temper:work-feature` skill, at B6, which checks the branch
and opens the pull request. temper's finish takes the place of
`superpowers:finishing-a-development-branch` here.

Before writing code, every implementer loads `temper:stack-skills`' Writing section.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

While working, for each file you change, run only the test files that mention it
by path, file name, or the name it's known by — its file name without extension,
or its folder's name for an index file like `SKILL.md` or `index.*` (search the
repo's test folder for each); when none do, run no tests. A test that reaches it
only indirectly is left to the gate run. Don't run the full suite inside a task.
After the last task, and before the final whole-branch review, the controller runs
every gate command in `.claude/temper.md` once; not an implementer.

## Global Constraints

- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.
- Any breach of this blocks: code readable without comments; names that say what they do; the repo's conventions, nothing invented; no eslint-disable, no shims, no shortcuts.
- No backward compatibility: the old formats are refused, and their tests go when the new ones arrive.
- At most about 960 added lines of code in `lib/` and `scripts/` over the whole branch, not counting tests, briefs and eval cases.
- `lib/team/core` stays pure: no Node built-ins, no I/O. No import cycles.
- The archive `origin/archive/TEMPER-107-team-decisions` is a reference (`git show <commit>:<path>`). Take a line only after checking it against the spec. Do not take: `Decision needed:`, `Fault found:`, `Changes requested:`, `Retry:`, `Handoff refused:`, restarts, a whole-card `Review blocking`, a changed `Invocation`, or any check on what a split says.
- Each new test is seen failing before its code exists.
- After changing a brief, a rule, an example or an eval `invocation.json`, run `node scripts/eval-prompts.ts` and commit the regenerated files with the change.
- Commits: `<type>(TEMPER-120): <what>`, lowercase, at most 80 characters, no body, no trailer, no attribution. Stage files by name.

## Code design

```
             types.ts                    the words: parties, notes, keys, handoffs
                │
     ┌──────────┼───────────┬───────────────┐
 parties.ts  may-ask.ts   split.ts     conditional-keys.ts
     │          │           │               │
     ├──► handoff-lines.ts ─┼───────────────┤
     │          │           │               │
     ├──► note.ts           └─► roles/*.ts ◄┘◄── roles/answer.ts
     │          │                   │
     └──► handoff-header.ts     done-handoff.ts
                └────────┬──────────┘
                    handoff.ts   (reads)      rules.ts, rules-beyond-keys.ts   (tell the role)
```

Arrows point one way. The reading side and the telling side share the tables and never call each other's checks.

| File | Its one job | Added lines, about |
|---|---|---|
| `core/parties.ts` (new) | the text of `from`, `to` and `about`, and what each should be | 45 |
| `core/handoff-header.ts` (new) | refuse a handoff whose starting lines are wrong | 30 |
| `core/may-ask.ts` (new) | who each role may ask | 13 |
| `core/split.ts` (new) | read a `split:` item into points, name and criteria | 20 |
| `core/roles/answer.ts` (new) | the `answer` key, and when it is needed | 15 |
| `core/types.ts` | parties, `about`, the note header, a key's condition and meaning | 45 |
| `core/note.ts` | notes with a header and named values | 45 |
| `core/handoff-lines.ts`, `handoff.ts` | split off the starting lines and return the summary | 45 |
| `core/done-handoff.ts`, `conditional-keys.ts`, `line-format.ts` | keys required only when another key has a value | 40 |
| `core/rules.ts`, `rules-beyond-keys.ts` | tell the role its starting lines, whom it may ask and when a key applies | 60 |
| `core/roles/*.ts` | the nine key tables and their examples | 250 |
| `scripts/eval-shapes.ts`, `eval-case.ts` | accept the new note fields in an eval case | 40 |

About 650 lines in all, below the 960 agreed.

**Names agreed by the user at the start line:** `conditional-keys.ts` (was `key-shape.ts`), `parties.ts` (planned as `header.ts`), and `line-format.ts` (was `line-parts.ts`), which holds the format lines share: the dash, a file and line, and lists.

**Contracts**
- `readHandoff(fileName, text, facts)` keeps its signature. All three results gain `summary`; a question also gains `to`.
- `noteText(note)` and `startMessage(templates, invocation)` keep their signatures.
- A starting line is right only when it equals the text `parties.ts` writes for that session, so what a role is told and what is checked are the same string.

**Why this split, against the user's standard**
- *Readable:* each file name says its one question. No function needs a comment to be followed.
- *One job:* writing a starting line and refusing one are separate files; no file passes 180 lines.
- *Testable:* text in, result out. No fakes are needed.
- *Predictable:* a key's condition is data in the role's table, not an `if` in a role's check.
- *Coupling:* the later slices read parsed values and never the text.
- *Right-sized:* no new library, class or layer. `positiveCountProblem` goes, replaced by the format check that already exists.

## Review Focus

- Windows line endings or trailing spaces on the starting lines: the handoff is read as normal (Task 2).
- A summary that itself contains a colon, such as `R1: fixed`: it is kept whole (Task 2).
- A role that is asked a question and gets stuck: its handoff goes to `watcher`, and `about:` is still the asker's work (Task 2).
- A Spike's Researcher started again with a note: its finished handoff still goes to `user` (Task 2).
- A note with several questions: the answer's note repeats every one of them (Task 1).

---

### Task 1: Notes say who, to whom and about what

**Files:**
- Create: `lib/team/core/parties.ts`, `test/team-parties.test.ts`
- Modify: `lib/team/core/types.ts`, `lib/team/core/note.ts`, `lib/team/core/line-format.ts`, `lib/team/core/rules.ts` (use `taskText`), the example notes in `lib/team/core/roles/{check,engineer,investigator,qa,reviewer,tech-writer}.ts`, `scripts/eval-shapes.ts`, `scripts/eval-case.ts`, the nine `evals/*/invocation.json` with a note
- Test: `test/team-note.test.ts`, `test/team-line-format.test.ts`, `test/eval-scripts.test.ts`, and the notes built in `test/team-{briefs,handoff,start-message,roles-build,roles-verify}.test.ts`

**Interfaces:**
- Produces, in `types.ts`:
  - `PARTIES = [...ROLES, 'watcher', 'user'] as const`, `Party`
  - `About = { role: Role | null; task: TaskRef; round: number }`
  - `NoteHeader = { from: Party; to: Role; about: About }`
  - `Note = NoteHeader & (…)`: the reasons as today, except `investigate: { problem: string }`, `question: { questions: Questions }` and `answer: { questions: Questions; answer: string }`, with `Questions = [string, ...string[]]`
- Produces, in `parties.ts`: `HEADER_KEYS = ['from', 'to', 'about'] as const`, `HeaderKey`, `headerLine(key: HeaderKey, value: string): string`, `headerLines(header: { from: Party; to: Party; about: About }): string[]`, `aboutText(about: About): string`, `taskText(task: TaskRef): string`
- Produces, in `line-format.ts`: `listLines(key: string, items: readonly string[]): string[]`, `valueOrListLines(key: string, values: readonly string[]): string[]`

- [ ] **Step 0: Rename two files, on their own**

With `git mv`: `lib/team/core/key-shape.ts` becomes `conditional-keys.ts`; `lib/team/core/line-parts.ts` becomes `line-format.ts` and `test/team-line-parts.test.ts` becomes `team-line-format.test.ts`. Only the imports change. Run `node --test test/team-*.test.ts` (PASS), then commit `refactor(TEMPER-120): name two team files for what they do`.

- [ ] **Step 1: Write the failing tests**

```ts
const about = { role: null, task: 2, round: 1 } as const;
assert.equal(aboutText(about), 'task 2, round 1');
assert.equal(aboutText({ role: null, task: 'card', round: 2 }), 'the whole card, round 2');
assert.equal(aboutText({ role: 'engineer', task: 2, round: 1 }), 'engineer, task 2, round 1');
assert.deepEqual(headerLines({ from: 'user', to: 'qa', about }), ['from: user', 'to: qa', 'about: task 2, round 1']);
```

In `team-note.test.ts`, every reason's text has the header after its first line and named values:

```ts
const header = { from: 'engineer', to: 'architect', about } as const;
const lines = 'from: engineer\nto: architect\nabout: task 2, round 1';
```

| Note | Text after the first line and `lines` |
|---|---|
| review, docs, check blocking | `findings:` then one `- ` line each |
| qa failed | `failures:` then `- ` lines |
| conflict | `files:` then `- ` lines |
| land failed | `detail: the branch is behind main` |
| ci failed | `log: not ok 1\n  expected: 2\ndone` |
| wip saved | `commit: 4f1c2ab` |
| investigate | `problem: the typecheck gate fails on every card` |
| question, one | `question: which port?` |
| question, two | `question:\n- which port?\n- which host?` |
| answer, one | `question: which port?\nanswer: 8080` |
| answer, two questions | `question:\n- which port?\n- which host?\nanswer: 8080 on localhost` |
| qa level, root cause | nothing |

In `eval-scripts.test.ts`: a note with no `about` is refused with `invocation.note is not null or a note with its header and its reason's fields`; so are `from: 'manager'`, `to: 'user'` and `about: { role: null, task: 0, round: 1 }`.

- [ ] **Step 2: Run them and see them fail**

Run: `node --test test/team-parties.test.ts test/team-note.test.ts test/eval-scripts.test.ts`
Expected: FAIL, `parties.ts` is not found and the note texts differ.

- [ ] **Step 3: Implement**

`rules.ts` drops its own `workOn` and uses `taskText`. In the eval invocations use these headers, then run `node scripts/eval-prompts.ts`:

| Case | from → to | about |
|---|---|---|
| engineer-fix-round | reviewer → engineer | task 1, round 2 |
| reviewer-round-two | reviewer → reviewer | task 1, round 2 |
| investigator-root-cause | watcher → investigator | the card, round 1 |
| investigator-broken-tool | watcher → investigator | engineer, task 1, round 1 |
| investigator-product-fails | watcher → investigator | qa, the card, round 1 |
| qa-broken-docs, qa-fail, qa-pass | watcher → qa | the card, round 1 |
| researcher-question-of-fact | architect → researcher | the card, round 1 |

- [ ] **Step 4: Run the tests that mention the changed files and see them pass**

Run: `node --test test/team-*.test.ts test/eval-scripts.test.ts test/evals-layout.test.ts`
Expected: PASS

- [ ] **Step 5: Commit** `feat(TEMPER-120): say who each note is from, to and about`

---

### Task 2: Handoffs start with from, to, about and summary

**Files:**
- Create: `lib/team/core/handoff-header.ts`, `lib/team/core/may-ask.ts`, `test/helpers/handoff-text.ts`, `test/team-handoff-header.test.ts`
- Modify: `lib/team/core/{types,parties,handoff-lines,handoff,done-handoff,rules}.ts`, every example in `lib/team/core/roles/*.ts`, `lib/team/briefs/{shared,researcher}.md`, `evals/shared/scaffold-base.sh`, the `scaffold-case.sh` files that write a handoff
- Test: `test/team-{handoff,handoff-lines,start-message,briefs,note,roles-build,roles-planning,roles-verify}.test.ts`, `test/eval-scripts.test.ts`, `test/evals-layout.test.ts`

**Interfaces:**
- Consumes: Task 1's `parties.ts` and types
- Produces:
  - `types.ts`: `HandoffStart = HandoffName & { summary: string }`, the base of all three handoff kinds; `QuestionHandoff` gains `to: Party`; `RoleSpec['examples']` items gain `task: TaskRef; round: number`
  - `may-ask.ts`: `MAY_ASK: Record<Role, readonly Party[]>`, exactly the spec's table
  - `parties.ts`: `expectedAbout(session: Pick<HandoffName, 'task' | 'round'>, note: Note | null): About`; `replyTo(role: Role, context: RoleContext): Party`; `STUCK_READER: Party = 'watcher'`
  - `handoff-lines.ts`: `HandoffLines` gains `header: Record<HeaderKey, string>` and `summary: string`; exports `SUMMARY` and `SUMMARY_LINE`
  - `handoff-header.ts`: `readHeader(name: HandoffName, lines: HandoffLines, facts: HandoffFacts): { to: Party } | Refusal`
  - `test/helpers/handoff-text.ts`: `startLines(role: Role, start?: { to?: Party; about?: string; summary?: string }): string[]`, defaulting to `watcher`, `the whole card, round 1` and `Did the job.`

Rules:
- `replyTo`: a `question` note gives `note.from`; otherwise a Researcher on a Spike gives `user`; otherwise `watcher`.
- `expectedAbout`: a `question` or `investigate` note gives `note.about`; otherwise the session's own task and round with `role: null`. It holds for all three endings.
- A starting line written as a list is joined with `, `, so two names in `to:` are refused as one unknown name.

- [ ] **Step 1: Write the failing tests**

Each refusal is prefixed `engineer handoff: `. The session is `2.engineer.r1.s1.md`:

| Input | Refusal |
|---|---|
| no `from:`, or the lines in another order, or no `summary:` | `a handoff starts with from, to, about, summary` |
| `from: reviewer` | `from: expected "from: engineer"` |
| `about: task 3, round 1`, or `round 2` | `about: expected "about: task 2, round 1"` |
| finished, `to: user` | `to: expected "to: watcher"` |
| stuck, `to: user` | `to: expected "to: watcher"` |
| asking `qa` | `to: engineer may ask one of architect, tech-lead, researcher, user, not "qa"` |
| asking `architect` and `user`, as a list | the same, ending `not "architect, user"` |
| asking with an empty `to:` | the same, ending `not ""` |
| an empty `summary:`, or the placeholder copied | `` summary: expected "${SUMMARY_LINE}" `` |
| `from:` a second time, after the summary | `from is given twice` |

Accepted, with the exact result checked:
- a finished, a stuck and an asking handoff each return `summary`, and the asking one returns `to: 'architect'`
- an Architect with a `question` note from `engineer` about `task 2, round 1`, answering with `to: engineer` and that `about:`
- the same Architect stuck: `to: watcher`, the note's `about:`
- a Spike's Researcher, with no note and with a `wip-saved` note: `to: user`
- `\r\n` line endings and trailing spaces on the starting lines
- `summary: R1: fixed, and the tests pass` read back whole

For every role, `MAY_ASK` is checked against the spec's table, and each allowed name parses.

The start message, for the engineer session above:
- has a fenced block with `from: engineer`, `to: watcher`, `about: task 2, round 1` and `SUMMARY_LINE`
- lists `` `to: architect`, `to: tech-lead`, `to: researcher`, `to: user` `` as whom it may ask
- for every role and every example's situation, the shown starting lines plus the example's own keys parse (the contract test)

In `evals-layout.test.ts`: run every case's `scaffold.sh` in its own temporary folder, at the same time, and check that `readLines` refuses none of the handoffs it wrote.

- [ ] **Step 2: Run them and see them fail**

Run: `node --test test/team-handoff-header.test.ts test/team-handoff.test.ts test/team-start-message.test.ts test/evals-layout.test.ts`
Expected: FAIL, no starting lines are read or shown.

- [ ] **Step 3: Implement**

- `SUMMARY_LINE` is `summary: <one plain sentence: what you did and how it came out, then each ruling on the same line>`.
- The start message gives the lines to copy, says only the summary is the role's own words, then lists the keys. The stuck and asking endings show their own starting lines. "Say anything else in your summary line" points at the `summary` key.
- The example is introduced as another session's, so the role keeps its own starting lines.
- `shared.md`: a question puts the one person who should answer on its `to` line; a ruling goes in the handoff's summary; the paragraph about the last printed line becomes "The team lead posts your handoff's summary on the card, so write it for someone who has not seen your work."
- `researcher.md`: drop "The role that asked keeps working while you look." A question ends the asker's session.
- Each example gets a real summary in plain words, and its own `task` and `round`.

- [ ] **Step 4: Run the tests that mention the changed files and see them pass**

Run: `node --test test/team-*.test.ts test/eval-scripts.test.ts test/evals-layout.test.ts`
Expected: PASS

- [ ] **Step 5: Commit** `feat(TEMPER-120): start every handoff with from, to, about and summary`

---

### Task 3: The test keys say what they mean

**Files:**
- Modify: `lib/team/core/types.ts`, `lib/team/core/rules.ts`, `lib/team/core/rules-beyond-keys.ts`, `lib/team/core/roles/engineer.ts`, `evals/shared/scaffold-base.sh`, any brief or eval case that uses the old names
- Test: `test/team-{roles-build,start-message,briefs}.test.ts`, `test/eval-scripts.test.ts`

**Interfaces:**
- Produces: `KeyRule.meaning?: string`; in `engineer.ts`, `TEST_FAILED: KeyRule` and `CHANGED_TEST_FILE_WORDING` replace `RED` and `RED_TEST_FILE_PHRASE`

- [ ] **Step 1: Write the failing tests**

- An Engineer's handoff with the new keys parses, and its proof is `mustExit: 'fail'` for the first and `'pass'` for the second.
- With `red:` and `tests:` it is refused: `unknown keys red, tests; the keys are commit, test-failed-before-code, test-passed-after-code`.
- A Chore with `test-failed-before-code:` is refused as an unknown key.
- The start message has `- test-failed-before-code (this test was run before the code was written, and it failed), required:` and `- test-passed-after-code (this test was run after the code was written, and it passed), required:`.
- A command naming no changed test file is refused: `test-failed-before-code: the command names no test file this task changes: …`.

- [ ] **Step 2: Run and see them fail**

Run: `node --test test/team-roles-build.test.ts test/team-start-message.test.ts`
Expected: FAIL, the new keys are unknown.

- [ ] **Step 3: Implement, then find what is left**

Run: `grep -rnE "^(red|tests):|'(red|tests)'|\\\\n(red|tests):" lib/team scripts evals test/team-* test/eval*`
Expected: only the test that refuses the old names.

- [ ] **Step 4: Run and see them pass**

Run: `node --test test/team-*.test.ts test/eval-scripts.test.ts test/evals-layout.test.ts`
Expected: PASS

- [ ] **Step 5: Commit** `feat(TEMPER-120): name the engineer's test keys for what they mean`

---

### Task 4: A key can depend on another, and ask names who decides

**Files:**
- Modify: `lib/team/core/{types,conditional-keys,line-format,done-handoff,rules}.ts`, `lib/team/core/roles/{field-checks,check,investigator}.ts`, `lib/team/briefs/{check,investigator}.md`
- Test: `test/team-{handoff,line-format,roles-verify,start-message,briefs}.test.ts`

**Interfaces:**
- Produces:
  - `types.ts`: `KeyCondition = { key: string; values: readonly string[] }`; `KeyRule.required: boolean | KeyCondition`; `KeyRule.proofWhen?: KeyCondition & { proof: CommandProof['mustExit'] }`
  - `conditional-keys.ts`: `whenText(condition: KeyCondition): string`, such as `when verdict is blocking`
  - `line-format.ts`: `eitherOf(values: readonly string[]): string`, such as `1, 2, 3 or 5`
  - `field-checks.ts`: `askWhen(key: string, value: string): KeyRule`, with the choices `architect` and `tech-lead`

- [ ] **Step 1: Write the failing tests**

| Input | Result |
|---|---|
| Check, `verdict: blocking`, `ask: architect` | parsed |
| Check, `verdict: blocking`, no `ask` | `ask is missing, expected "ask: <value>", one of architect\|tech-lead, when verdict is blocking` |
| Check, `verdict: clean`, `ask: architect` | `ask is given only when verdict is blocking` |
| Check, `ask: user` | `ask: user is not one of architect\|tech-lead` |
| Investigator, `path: C`, `ask: tech-lead` | parsed |
| Investigator, `path: C`, no `ask` | the missing refusal, ending `when path is C` |
| Investigator, `path: A` or `B`, with `ask` | `ask is given only when path is C` |

- The start message of both says `- ask, required when … and left out otherwise: "ask: <value>", one of architect, tech-lead`.
- `eitherOf(['C'])` is `C`; `eitherOf(['1', '2', '3', '5'])` is `1, 2, 3 or 5`.
- The existing test that a blocking Check may carry a failing gate still passes.

- [ ] **Step 2: Run and see them fail**

Run: `node --test test/team-roles-verify.test.ts test/team-line-format.test.ts`
Expected: FAIL, `ask` is an unknown key.

- [ ] **Step 3: Implement**

One function decides whether a condition is met, for `required` and `proofWhen` alike. In the briefs, in plain words: choose the Architect when the trouble is in the structure, the Tech lead when it is in the plan or its tasks. The Check is told its choice is used if the next Check fails too.

- [ ] **Step 4: Run and see them pass**

Run: `node --test test/team-*.test.ts test/evals-layout.test.ts`
Expected: PASS

- [ ] **Step 5: Commit** `feat(TEMPER-120): name who decides when a check or investigation needs it`

---

### Task 5: A quiet role is looked at

**Files:**
- Modify: `lib/team/core/{types,note,parties}.ts`, `lib/team/core/roles/investigator.ts`, `lib/team/briefs/investigator.md`, `scripts/eval-shapes.ts`
- Test: `test/team-{note,parties,roles-verify,start-message,briefs}.test.ts`, `test/eval-scripts.test.ts`

**Interfaces:**
- Consumes: Task 4's `KeyCondition`; Task 2's `expectedAbout`
- Produces: the note reason `'quiet-session'` with `{ quietMinutes: number; runningNow: string | null; log: string; lastLook: string | null }` and the prefix `Quiet session:`

- [ ] **Step 1: Write the failing tests**

The note's text after its header:

```
quiet for: 15 minutes
running now: node --test test/import.test.ts, for 14 minutes
log: ~/.claude/projects/x/3f2a.jsonl
last look: none
```

`runningNow: null` gives `running now: none`.

With that note, about `engineer, task 2, round 1`:

| Investigator writes | Result |
|---|---|
| `look: working`, `progress: yes`, `cause:`, `evidence:` | parsed |
| `look: stuck`, `cause:`, `evidence:` | parsed |
| `look: working`, no `progress` | refused, ending `when look is working` |
| `look: stuck`, `progress: no` | `progress is given only when look is working` |
| `look: idle` | `look: idle is not one of working\|stuck` |
| no `evidence` | refused as missing |
| `about: the whole card, round 1` | `about: expected "about: engineer, task 2, round 1"` |
| `path: A` | refused as an unknown key |

An eval case accepts the note, and refuses `quietMinutes: 0`.

- [ ] **Step 2: Run and see them fail**

Run: `node --test test/team-note.test.ts test/team-roles-verify.test.ts`
Expected: FAIL, the reason has no prefix and `look` is an unknown key.

- [ ] **Step 3: Implement**

`expectedAbout` also covers `quiet-session`. The brief gains "When a session is quiet": leave it running; it is stuck only when it cannot finish however long it waits; read the log, then the machine, because a command's output reaches the log only when it ends; compare with the last look; with no proof of progress, say there is none. The brief stays within 500 words by trimming, not by dropping a rule.

- [ ] **Step 4: Run and see them pass**

Run: `node --test test/team-*.test.ts test/eval-scripts.test.ts test/evals-layout.test.ts`
Expected: PASS

- [ ] **Step 5: Commit** `feat(TEMPER-120): let the investigator look at a quiet session`

---

### Task 6: The Tech lead can split a card

**Files:**
- Create: `lib/team/core/split.ts`, `test/team-split.test.ts`
- Modify: `lib/team/core/roles/{field-checks,architect,tech-lead}.ts`, `lib/team/briefs/tech-lead.md`
- Test: `test/team-{roles-planning,start-message,briefs}.test.ts`, `evals/tech-lead-oversize` (its graders expect a split, not a question)

**Interfaces:**
- Consumes: Task 4's `KeyCondition`
- Produces:
  - `split.ts`: `SplitPiece = { points: number; name: string; criteria: string[] }`, `SPLIT_PIECE: TextFormat`, `readSplit(items: readonly string[]): SplitPiece[] | Refusal`
  - `field-checks.ts`: `COUNT: TextFormat`, which replaces `positiveCountProblem` in the Architect and the Tech lead

- [ ] **Step 1: Write the failing tests**

```ts
assert.deepEqual(readSplit(['3 points — Export to CSV — C1, C2', '1 point — Fix the docs — C3']), [
  { points: 3, name: 'Export to CSV', criteria: ['C1', 'C2'] },
  { points: 1, name: 'Fix the docs', criteria: ['C3'] },
]);
```

- Refused, showing `<points> points — <name> — C1, C2`: no points, no name, no criteria, `0 points`, words for points.
- Read, not judged, because slice 4.8 (TEMPER-127) checks these: a piece of 8 points, one piece alone, a criterion in two pieces, a criterion that is not on the card.
- `points: 8` with `split:` and no `plan` or `tasks`: parsed. The same for 13.
- `points: 8` with no `split`: refused as missing, ending `when points is 8 or 13`.
- `points: 5` with `split`: `split is given only when points is 8 or 13`.
- `points: 8` with `plan`: `plan is given only when points is 1, 2, 3 or 5`.
- `tasks: 0`, and the Architect's `files: none`: refused, showing `<a whole number above 0>`.

- [ ] **Step 2: Run and see them fail**

Run: `node --test test/team-split.test.ts test/team-roles-planning.test.ts`
Expected: FAIL, `split.ts` is not found.

- [ ] **Step 3: Implement**

The brief replaces "ask the user whether to split" with splitting the card in place of a plan: each piece five points or less and working on its own, every unfinished criterion in one piece, none added, the piece to build first at the top. The Tech lead asks the user only when no such split exists.

- [ ] **Step 4: Run and see them pass**

Run: `node --test test/team-*.test.ts test/evals-layout.test.ts`
Expected: PASS

- [ ] **Step 5: Commit** `feat(TEMPER-120): let the tech lead split a card that is too big`

---

### Task 7: An answer goes back with its question

**Files:**
- Create: `lib/team/core/roles/answer.ts`, `test/team-question-and-answer.test.ts`
- Modify: `lib/team/core/roles/{architect,tech-lead}.ts`, `lib/team/core/rules-beyond-keys.ts`, `lib/team/briefs/{architect,tech-lead}.md`
- Test: `test/team-{roles-planning,start-message,briefs}.test.ts`

**Interfaces:**
- Consumes: Task 1's `question` and `answer` notes; Task 2's `replyTo`; Task 6's Tech lead keys
- Produces: `answer.ts`: `ANSWER: KeyRule`, `isQuestion(note: Note | null): boolean`, `withAnswer(workKeys: readonly KeyRule[], note: Note | null): readonly KeyRule[]`

- [ ] **Step 1: Write the failing tests**

With a `question` note, for the Architect and the Tech lead:
- `answer:` alone: parsed
- `answer:` with all the normal keys: parsed
- no `answer`: refused, `answer is missing, expected "answer: <value>"`
- the Architect's `design` with no `files`: `files is missing: give design and files together, or neither`
- the Tech lead's `plan` with no `points`: `plan is given only when points is 1, 2, 3 or 5`

With no note, `answer:` is an unknown key. A Researcher with a `question` note is not asked for `answer:`.

The join, end to end, in `team-question-and-answer.test.ts`:
1. Read an Engineer's handoff that asks the Architect two questions.
2. Build the `question` note from what was read, and the Architect's start message from the note.
3. Read the Architect's reply, using the starting lines from that message.
4. Build the `answer` note from the reply. Its text has `from: architect`, `to: engineer`, both questions and the answer.

- [ ] **Step 2: Run and see them fail**

Run: `node --test test/team-question-and-answer.test.ts test/team-roles-planning.test.ts`
Expected: FAIL, `answer` is an unknown key.

- [ ] **Step 3: Implement**

`withAnswer` makes always-required keys optional and leaves conditional ones as they are. With a question, the start message adds: give `answer` alone when nothing else changes, or beside the normal keys when the design or plan changes too. Each brief says to answer in one line the asker can act on, naming the file or interface, because the asker starts with no memory.

- [ ] **Step 4: Run and see them pass**

Run: `node --test test/team-*.test.ts test/evals-layout.test.ts`
Expected: PASS

- [ ] **Step 5: Commit** `feat(TEMPER-120): send an answer back with its question`

---

## The live test (the controller, after the gates and the final review, before the pull request)

On snrdev-temper-01, through `ssh incus1@incus1 "incus exec snrdev-temper-01 -- su - dev -c '…'"`. Nothing is written on incus1. No `--yes`, and no prompt is answered for the user: a prompt stops the test and goes to them.

1. `pnpm build && pnpm pack`, stream the tarball over ssh, compare its sha256 on both ends, install it.
2. `temper stop`. Put a small Story, a Bug, a Spike and an oversized Story on the rig board.
3. Run each role on temper-rig-ts with the new start message and the watcher's own flags and guard settings, each with a fresh session id: the nine roles, then the Architect answering a question, the Investigator looking at a quiet session, and the Tech lead splitting the oversized Story.
4. Read every handoff with this branch's `readHandoff` on the VM. All must parse.
5. `temper start`, put one small Story in Ready, and see the watcher build it to a pull request on the rig repo. Do not merge it.
6. Write the result and cost on TEMPER-120, and what slice 4.2 needs on TEMPER-121.

A handoff that is refused is fixed in the code or the brief, test first, and that role is run again. After two fix rounds that still fail, stop and tell the user.
