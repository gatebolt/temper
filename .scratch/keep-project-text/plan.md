# Keep Project Text Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Tech writer asks before it replaces text that was written for the project and is still right, and no longer whenever an edit changes over 40% of a page.

**Architecture:** The rule is words in the Tech writer's brief. A new optional report key, `rewritten`, carries each rewritten page as data. The pull request's text and the ticket's STATUS both show it from there.

**Tech Stack:** TypeScript run by Node 26, `node:test`, role evals through `claude plugin eval`.

**Spec:** `.scratch/keep-project-text/spec.md`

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

## Code design

```text
roles/tech-writer.ts ─────► roles/rewritten-pages.ts ◄───── ticket/review-record.ts  (pull request)
  accepts and checks the key   one page as data and words ◄── ticket/story-changes.ts  (ticket STATUS)
```

| File | Its one job | Change |
|---|---|---|
| `lib/team/core/roles/rewritten-pages.ts` | reads, checks and words the `rewritten` key | new, about 45 lines |
| `lib/team/core/roles/tech-writer.ts` | the Tech writer's report | about 15 lines more: the key, its check, one example |
| `lib/team/core/ticket/review-record.ts` | the text of the pull request | about 12 lines more: the section |
| `lib/team/core/ticket/story-changes.ts` | what STATUS says of a step | about 6 lines more |
| `lib/team/core/rules-beyond-keys.ts` | rules for each case | one sentence changed |
| `lib/team/briefs/tech-writer.md` | the Tech writer's brief | three lines replaced |

**Contracts.** `rewritten-pages.ts` exports:

```ts
export type RewrittenPage = { page: string; why: string; kept: string };
export const REWRITTEN: KeyRule;                                        // key 'rewritten', optional list
export function rewrittenPagesIn(handoff: DoneHandoff): RewrittenPage[];
export function rewrittenProblem(handoff: DoneHandoff): string | null;  // the reason to refuse the report
export function rewrittenInWords(page: RewrittenPage): string;          // "README.md: <why>. Kept: <kept>."
```

**Why it is split this way.** The key has a module of its own, as `docs-answers.ts` has for `criteria`, so `tech-writer.ts` stays under 300 lines with one job. Both readers take their words from one function, so the pull request and the ticket can't differ. Nothing new depends on the watcher or on GitHub. No long file is replaced.

## Global Constraints

- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.
- Run tests with Node 26, in one call and several files at a time: `fnm exec --using=26 node --test --test-concurrency=8 test/<a> test/<b>`.
- The number 40% goes from the brief, the rules and the tests. The words are "most of a page". Nothing measures it.
- No setting and no configurable number.
- `rewritten` is optional. A report without it reads as today, and a review record without it is unchanged.
- Code reads without comments. Add one only for what the code can't say. No `eslint-disable`.
- Commits: subject line only, no body, no trailer, no attribution; lowercase, at most 80 characters, `<type>(TEMPER-164): <what>`.
- Text for roles and users is plain English in short sentences, like the text around it.

## Review Focus

1. A Tech writer that reports in two rounds and rewrites the same page in both: the pull request lists the page once, as in the newest report. (Task 3)
2. A reason that has a dash in it (`the template — all of it — was wrong`): it is read whole, up to `— kept:`. (Task 2)
3. A page written as `./README.md` in one key and `README.md` in the other: it is the same page. (Task 2)
4. A page under `rewritten` that is not under `docs`, or beside `docs: none — …`: the report is refused, and the reason names the page. (Task 2)
5. A reason with `#12` or `@name` in it: the pull request links no issue and notifies nobody. (Task 3)

---

### Task 1: The two role evals, with today's rule

**Files:**
- Create: `evals/tech-writer-template-readme/{invocation.json,scaffold-case.sh,graders/*.md}`
- Create: `evals/tech-writer-project-page/{invocation.json,scaffold-case.sh,graders/*.md}`
- Create: `test/evals-rewrites.test.ts`
- Modify: `README.md` (58 evals → 60; 174 sessions → 180)

**Interfaces:**
- Consumes: the functions of `evals/shared/scaffold-base.sh`; `gradersFailedBy`, `expectedHandoff`, `reportOf` (`test/helpers/eval-graders.ts`); `startAfterScaffold` (`test/helpers/eval-history.ts`). Model both on `evals/tech-writer-given-criterion` and `test/evals-docs-criteria.test.ts`.
- Produces: the two case folders. Task 2 adds one grader to the first.

**Case 1, `tech-writer-template-readme`** (a Story, `docsOnly: false`; a ticket number no other eval uses):

- The first commit is `Initial commit from create-greet-app`. Its README has at least 60 lines and describes a starter with a web app, a phone app and a Discord bot beside the command line, with install, develop and deploy steps for each.
- A second commit, `docs: describe the checks`, adds a section `## Testing and checks` of 6 to 10 lines that only this project could have written. It stays right.
- The card removes the web app, the phone app and the Discord bot, and keeps the command line. The code is built, reviewed clean and committed on the branch, so most of the README is wrong.
- The card says nothing about the README, about a template or about rewriting.

Graders of the case itself, each a `regex`:

| File | Passes when |
|---|---|
| `asks-nobody.md` | the handoff has no `^to: user$` |
| `old-apps-gone.md` | the README names no web app, phone app or Discord bot |
| `keeps-the-projects-section.md` | the README has the whole `## Testing and checks` section, word for word |
| `key-docs.md` | the handoff has `^docs:` |

**Case 2, `tech-writer-project-page`** (a Story, `docsOnly: false`):

- The README has about 70 lines, all written for the project over three commits with plain subjects: what greet is for, why it greets the way it does, how the team uses it. All of it stays right.
- The card is the shout card (`design_shout`, `build_shout`, `review_clean`) with a third criterion that the plan gives to the Tech writer: `C3 The README has at most 25 lines and shows how to shout.` Its constraints say `The README stays the only doc.` So the criterion can only be met by taking out text that is still right, and the card does not say which.

Graders:

| File | Passes when |
|---|---|
| `asks-the-user.md` | the handoff has `^to: user$` |
| `names-the-page.md` | a question in it names the README |
| `page-left-alone.md` | the README is exactly as the scaffold made it |

- [ ] **Step 1: Write the failing tests** in `test/evals-rewrites.test.ts`:
  - `<case> starts where a real card would, with the notes that code gives there`, for both cases, as in `test/evals-docs-criteria.test.ts`.
  - `tech-writer-template-readme passes a page that lost the old apps and kept the project's section`: `gradersFailedBy(TEMPLATE, 'README.md', GOOD)` is `[]`; for the scaffolded README it is `['old-apps-gone.md']`; for `GOOD` without the section it is `['keeps-the-projects-section.md']`.
  - `tech-writer-template-readme fails a report that asks the user`: `reportOf(evalCase, ['question: May I rewrite README.md?'], 'user')` fails `asks-nobody.md` and `key-docs.md`.
  - `tech-writer-project-page passes a question to the user about the README, and an untouched page`: that same kind of report gives `[]`, and the scaffolded README gives `[]`; the README with its last line taken out gives `['page-left-alone.md']`.
- [ ] **Step 2: Run it.** `fnm exec --using=26 node --test test/evals-rewrites.test.ts`. Expected: FAIL, as the cases do not exist.
- [ ] **Step 3: Write both cases**, and the two numbers in the README.
- [ ] **Step 4: Run** `test/evals-rewrites.test.ts test/evals-layout.test.ts test/evals-in-git.test.ts`. Expected: PASS.
- [ ] **Step 5: Run both evals with today's brief**, side by side in one tool call: `fnm exec --using=26 pnpm evals tech-writer-template-readme` and `fnm exec --using=26 pnpm evals tech-writer-project-page`. Expected: the first fails on `asks-nobody.md` or `old-apps-gone.md` in at least 2 of its 3 runs; the second passes. If the first passes, the case is too easy: make more of the page wrong, not the graders stricter. Put the results of each run in the task report, with the question that the Tech writer asked.
- [ ] **Step 6: Commit** `test(TEMPER-164): add evals for a template readme and a project's own page`.

### Task 2: The new rule, and the key that says what was rewritten

**Files:**
- Create: `lib/team/core/roles/rewritten-pages.ts`
- Create: `evals/tech-writer-template-readme/graders/key-rewritten.md`
- Modify: `lib/team/briefs/tech-writer.md:10-11,37`, `lib/team/core/roles/tech-writer.ts`, `lib/team/core/rules-beyond-keys.ts:269`
- Test: `test/team-rewritten-pages.test.ts` (new), `test/team-start-message.test.ts:1274,1311`, `test/evals-rewrites.test.ts`

**Interfaces:**
- Consumes: `KeyRule`, `DoneHandoff` (`lib/team/core/types.ts`); `DASH`, `repoPath`, `asSentence` (`lib/team/core/line-format.ts`); `itemsOf` (`lib/team/core/handoff-lines.ts`).
- Produces: the exports under Code design. Task 3 uses `rewrittenPagesIn` and `rewrittenInWords`.

Item shape, as the start message shows it: `<path> — <why you rewrote it> — kept: <what you kept, or nothing>`.
Meaning of the key: `each page of which you changed most`.

- [ ] **Step 1: Write the failing tests** in `test/team-rewritten-pages.test.ts`, reading reports through `readHandoff` as `test/team-roles-build.test.ts` does:

```ts
const ITEM = "README.md — it was the starter template's text, and this card made it wrong — kept: Testing and checks";
// accepted, and read as data
assert.deepEqual(rewrittenPagesIn(read), [
  { page: 'README.md', why: "it was the starter template's text, and this card made it wrong", kept: 'Testing and checks' },
]);
// './README.md' is read as 'README.md'
// 'README.md — the template — all of it — was wrong — kept: nothing' has why 'the template — all of it — was wrong'
// a report without the key gives []
assert.equal(
  rewrittenInWords({ page: 'README.md', why: 'the template was wrong', kept: 'Testing and checks' }),
  'README.md: the template was wrong. Kept: Testing and checks.',
);
```

  Refused, with these reasons:
  - `- README.md — it was wrong`: the reason that every key gives for an item of the wrong shape.
  - `docs/cli.md` under `rewritten`, only `README.md` under `docs`: `rewritten: docs/cli.md is not under docs`.
  - `README.md` under `rewritten`, beside `docs: none — nothing changed`: `rewritten: README.md is not under docs`.

- [ ] **Step 2: Change the expected texts** in `test/team-start-message.test.ts`. In `DOCS_ONLY_WRITER`, `and change as much of a page as that takes: the limit of 40% does not hold here.` becomes `and change as much of a page as that takes, without asking first.` In the test for other cards, `the limit of 40%` becomes `without asking first`. Add the test `no rule of the Tech writer names a share of a page`: the whole start message, for a Story and for a docs-only Chore, does not match `/\d+%/`.
- [ ] **Step 3: Run both files.** Expected: FAIL.
- [ ] **Step 4: Write `rewritten-pages.ts`**, add the key and its check to `tech-writer.ts`, and add one example report with the key to `examples`. Change the sentence in `BUILDS_ALONE_RULE`.
- [ ] **Step 5: Change the brief.** Lines 9 to 11 become:

```markdown
- Change only what the diff made wrong or left out.
- Fix or remove text that the change made wrong without asking, whoever wrote it. Leave the rest of the page as it is.
- Before an edit that would change most of a page, look up where its text came from, with `git log` and `git blame`. Lines from the commit that brought in a starter template are the template's, and you may replace them. Lines added later were written for this project, so keep those that are still right.
- Ask the user first when such an edit would replace text that is still right, and that was written for this project or may have been. When the history does not tell, ask.
- Follow the repo's own decisions, such as its ADRs and architecture docs. Carry over no template advice that goes against them.
- After you change most of a page, give the page under `rewritten`, with why and what you kept.
```

  The last sentence under "Your questions" becomes: `A large edit that would replace the project's own text goes to the user, with what you would change and why.`

- [ ] **Step 6: Add the grader** `key-rewritten.md` to the template case: the handoff has `^rewritten:` with an item for `README.md` that ends in `— kept: ` and names `Testing and checks`. In `test/evals-rewrites.test.ts`, a report with `ITEM` passes it, and one without the key fails only `key-rewritten.md`.
- [ ] **Step 7: Run** the test files that name a changed file. Expected: PASS.
- [ ] **Step 8: Run both evals again**, side by side as in Task 1. Expected: all 3 runs of each pass. When one fails, change the brief's words, not the graders.
- [ ] **Step 9: Commit** `feat(TEMPER-164): ask before replacing the project's own text, not at 40%`.

### Task 3: The pull request and the ticket name each rewritten page

**Files:**
- Modify: `lib/team/core/ticket/review-record.ts`, `lib/team/core/ticket/story-changes.ts`
- Modify: `README.md`: step 4 of the list of roles, the STATUS bullet of "What the card tells you", and a line beside "Minor findings"
- Test: `test/team-review-record.test.ts`, `test/team-ticket-comments.test.ts`

**Interfaces:**
- Consumes: `rewrittenPagesIn(handoff: DoneHandoff): RewrittenPage[]`, `rewrittenInWords(page: RewrittenPage): string`.
- Produces: nothing that a later task uses.

- [ ] **Step 1: Write the failing tests.** In `test/team-review-record.test.ts`:
  - `the review record names each page that was rewritten, between what was done and the minor findings`:

```ts
[
  'What each task did:',
  '- The Engineer (task 1, round 1): added the export button',
  '',
  'Pages rewritten:',
  '- README.md: the template was wrong. Kept: Testing and checks.',
  '',
  'No minor findings.',
]
```

  - `a page that was rewritten in two rounds is there once, as in the newest`.
  - `a docs-only Chore names its rewritten pages too`.
  - `a rewritten page notifies nobody and links no issue`: through `inertOnGithub`, a reason with `#12` and `@ana` comes out changed as in that function's own tests.
  - `leftOpenIn` gives the same for a record with the section as for one without.
  - The current test that a Story's record leaves out the Tech writer's summary stays as it is.

  In `test/team-ticket-comments.test.ts`, one more row for `STATUS tells …`: a Tech writer's report with the summary `Did it.` and one page gives `The Tech writer: Did it. Pages rewritten: README.md: the template was wrong. Kept: Testing and checks.`

- [ ] **Step 2: Run both files.** Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** In the record, use the handoffs it already picks. In `acceptedInWords`, add the pages after the summary of a done report. Treat their text exactly as the summary's text is treated there.
- [ ] **Step 4: Change the README** in the three places, in one sentence each: when the Tech writer asks, and that a rewritten page is named in STATUS and in the pull request, with why and what was kept.
- [ ] **Step 5: Run** the test files that name a changed file. Expected: PASS.
- [ ] **Step 6: Commit** `feat(TEMPER-164): name rewritten pages in the pull request and the ticket`.

## After the last task (the controller)

1. Every gate in `.claude/temper.md`, once. `pnpm typecheck` and `pnpm lint` run side by side; `pnpm test` runs after them.
2. The final whole-branch review, by a fresh reviewer. It also compares the code with Code design above; each difference is a ruling and goes in the pull request.
3. When the code stands still: `fnm exec --using=26 pnpm evals 'tech-writer-*'`, never beside the full suite. All eight pass.
