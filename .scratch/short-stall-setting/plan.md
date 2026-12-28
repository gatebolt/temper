# Short stall setting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The stall setting may be any whole number of minutes from 1, and it sets both the wait before the first look at a quiet role and the wait before each next one.

**Architecture:** `quiet-role.ts` stays the one place that decides the quiet time and when to look. It loses its minimum and its fixed second wait. `limits-command.ts` loses everything about a time that is too short. A small helper words a number of minutes.

**Tech Stack:** TypeScript run by Node 26 without a build, `node:test`, ESLint, Prettier.

**Spec:** `.scratch/short-stall-setting/spec.md`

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

**The user's own rules, which win over the two paragraphs above:** the implementer
runs single tests by name, and each changed test file once in full before the
commit. The gates are CI's run on the draft pull request, opened after task 1's
commit. `claude plugin validate .` is not in CI, so the controller runs it here once.

## Code design

```
watch/options.ts ──quietMsFrom──┐
vm/limits-command.ts ──quietMsFrom──> team/core/decisions/quiet-role.ts
   ▲ said()                              ▲ isTimeToLook, nextLookAt
vm/status.ts, vm/tree-command.ts      team/quiet-look.ts

team/quiet-look.ts, team/core/note.ts,
team/core/ticket/{investigations,story-changes}.ts ──minutesInWords──> team/core/line-format.ts
```

- `quiet-role.ts`: decides the quiet time and when a look comes. Two constants go, one comes: `DEFAULT_STALL_MINUTES = 15`.
- `limits-command.ts`: shows and stores the setting. `stallInUse`, `isTooShort` and `SHORTEST_STALL` go; about 15 lines shorter.
- `quiet-look.ts`: gives the number of failed waits in a row to the back-off that roles already use (task 3).
- `line-format.ts`: gains `minutesInWords(minutes: number): string`, used by the four files that word a number of quiet minutes.
- No new file, and no new dependency between folders. About 40 lines of code change.
- Why so: the rule stays in one pure function, so the command, the status and the watcher can't disagree. The wording gets one function, not four copies of the same condition.

## Global Constraints

- The stall time is any whole number of minutes from 1; the default stays 15; `off` means 15; 0 is refused.
- The longest look (`LONGEST_LOOK_MS`), the upkeep limit (`UPKEEP_FAILING_MS`) and the four looks (`LOOKS_WITHOUT_PROGRESS`) do not change.
- No compatibility code, no eslint-disable, no new setting.
- Commits: subject line only, lowercase, at most 80 characters, `<type>(TEMPER-152): <what>`, no body and no trailer.
- Tests run with Node 26: `PATH="$(dirname "$(xcrun -f git)"):$PATH" fnm exec --using=26 node --test --test-name-pattern='<name>' test/<file>`. Each new or changed test is seen failing first.
- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task. Of those test files, run single tests by name while you work, and each test file you changed once in full before the commit; the rest is CI's.

## Review Focus

- Claude's usage limit is reached while the stall time is 1: no look comes before the limit resets (task 1, step 1).
- The setting is exactly 15, and `off` follows: the key goes away and the answer calls 15 the default (task 1, step 2).
- `watch.json` was edited by hand to a number below 15: the command, the status and the watcher all use it (task 1, steps 2 and 3).
- A role speaks between two looks at a stall time of 1: it gets a full quiet minute again (task 1, step 1).
- The second look at a stall time of 1: the card says "2 minutes", so the singular is only for 1 (task 2, step 2).

---

### Task 1: The stall time has no minimum and sets both waits

**Files:**
- Modify: `lib/team/core/decisions/quiet-role.ts`, `lib/vm/limits-command.ts`, `README.md` (Everyday commands, Budgets, the files table)
- Test: `test/team-quiet-role.test.ts`, `test/vm-limits-command.test.ts`, `test/vm-status.test.ts`, `test/watch-quiet-role.test.mjs`

**Interfaces:**
- Produces: `quietMsFrom(stallMinutes: number | null): number` and `nextLookAt(quiet, looks): number`, with the same signatures as today. `LOOK_AGAIN_MS` and `SHORTEST_QUIET_MS` no longer exist.

- [ ] **Step 1: Change the decision tests** in `test/team-quiet-role.test.ts`

  - The table of "how long a role is quiet before temper looks" becomes `[null, 15], [1, 1], [5, 5], [60, 60]`.
  - "again 15 minutes after the last look ended, also with a longer stall limit" is replaced by `the next look comes one stall time after the last one ended`:

    ```ts
    const { looks } = look(NEVER, 'working', { started: 60, ended: 70 });
    for (const [stall, next] of [[1, 71], [null, 85], [60, 130]] as const)
      assert.deepEqual(
        [next - 1, next].map((minutes) => isTimeAfter(minutes, { stall, looks })),
        [false, true],
        `stall ${stall}`,
      );
    ```
  - "a role that spoke after the last look has its full quiet time again" also runs with `stall: 1`: `[0, 1]` gives `[false, true]`.
  - "not before Claude takes requests again" also runs with `stall: 1`, with the same expected values.

- [ ] **Step 2: Change the command tests** in `test/vm-limits-command.test.ts`

  - "no argument shows…": `{"stallMinutes": 5}` says `Stall: 5 min. Cost per card: off.`
  - The two tests about less than 15 minutes are replaced by `stall 1 is stored as it is`: from `{}`, exit 0, the file is `{ stallMinutes: 1 }`, the output is `Stall set to 1 min. ${LATER}`, and the event is `limits: stall 1 min — set by temper limits stall 1`.
  - "stall off and cost off remove the key": the stall answer is `Stall set to 15 min, the default. ${LATER}`. Check the same answer from `{"stallMinutes": 15}`.
  - The help test expects `stall <minutes> How long a role is quiet before temper looks at it, and then between looks: a whole number from 1. Off means 15.` (after its own joining of lines).

- [ ] **Step 3: Change the status and watcher tests**

  - `test/vm-status.test.ts`, in "status shows the values when set" or beside it: `stallMinutes` 5 gives `Limits: stall 5 min, cost off — temper limits changes them`.
  - `test/watch-quiet-role.test.mjs`: the test "the stall time in watch.json is…" is renamed `the stall time in watch.json is how long a role is quiet before a look`, with `['{}', 15], ['{"stallMinutes": 1}', 1], ['{"stallMinutes": 60}', 60]`.

- [ ] **Step 4: Run the changed tests by name and see them fail** on the old minimum, the old second wait or the old text. Some rows are guards that pass before and after: `null` and `60` in the tables, `null → 85`, and `stall: 1` in "not before Claude takes requests again". Leave them as they are, and name them in the report.

- [ ] **Step 5: Change `quiet-role.ts`**

  `quietMsFrom` gives `stallMinutes`, or `DEFAULT_STALL_MINUTES` when it is null, in milliseconds. In `nextLookAt`, after a look at a role that has not spoken since, the time is the later of `lastLookAt + quietMs` and `notBefore`. (`lastActivityAt + quietMs` is always earlier there, so it goes.)

- [ ] **Step 6: Change `limits-command.ts`**

  `said('stall', value)` goes on using `quietMsFrom`. `setLimit` stores the number asked for. `off` answers as in step 2, and "already" answers end in a full stop only. The help line is the one in step 2, wrapped to fit the column if it is too long.

- [ ] **Step 7: Change the README**

  - Everyday commands: `temper limits stall 30` sets how long a role is quiet before temper looks at it, and how long it waits before each next look: any whole number of minutes from 1. `off` means the default, 15.
  - Budgets, Stall: 15 minutes is the default, and `temper limits stall 30` makes it 30; any whole number from 1 will do. The next look comes that same time after the last one ended. "A look takes at most 15 minutes" stays. Add: "Use very short times, such as 1, only for testing: four looks can then pass within minutes, so temper may stop a slow but healthy role. A look that can't work, as when Claude isn't signed in, is repeated just as often."
  - Files table: `stallMinutes` is described as how long a role is quiet before temper looks at it, and the wait before each next look: a whole number from 1; absent means 15.

- [ ] **Step 8: Run the changed tests by name, then each of the four changed test files once in full.** Expected: all pass.

- [ ] **Step 9: Commit** — `feat(TEMPER-152): let the stall time be any whole number of minutes from 1`

### Task 2: One minute is "1 minute"

**Files:**
- Modify: `lib/team/core/line-format.ts`, `lib/team/quiet-look.ts` (`runningInWords`), `lib/team/core/note.ts` (`quietSessionLines`), `lib/team/core/ticket/investigations.ts` (`blockOf`), `lib/team/core/ticket/story-changes.ts` (`lookEnded`)
- Test: `test/team-line-format.test.ts`, `test/team-note.test.ts`, `test/team-investigations.test.ts`, `test/team-story-changes.test.ts`, `test/team-quiet-look.test.mjs`

**Interfaces:**
- Consumes: `quietMsFrom(1)` is one minute (task 1).
- Produces: `minutesInWords(minutes: number): string` in `line-format.ts`.

- [ ] **Step 1: Write the failing tests of the texts**

  - `team-line-format.test.ts`: `minutesInWords` of 0, 1, 2 gives `0 minutes`, `1 minute`, `2 minutes`.
  - `team-note.test.ts`: a quiet-session note with `quietMinutes: 1` has the line `quiet for: 1 minute`.
  - `team-investigations.test.ts`: a look with `quietMinutes: 1` has the line `quiet for: 1 minute`.
  - `team-story-changes.test.ts`: the step of a look with `quietMinutes: 1` starts with `The Investigator looked at the Engineer (task 2), quiet for 1 minute: working`.

- [ ] **Step 2: Write the failing test of a card build** in `team-quiet-look.test.mjs`, beside the one with 60 minutes

  `with a stall time of 1 minute, a role gets a look after 1 minute and the next one a minute later`: `quietArchitect(SAYS_WORKING, { limits: { quietMs: quietMsFrom(1) } })`, `pass(t, 1)`, one look on the card, STATUS matches `/looked at the Architect, quiet for 1 minute: working/`; `pass(t, 1)`, a second look, STATUS matches `/quiet for 2 minutes: working/`. After the first look, `recorded(t, 'running')` equals `` [`${LONG_TEST}, for 1 minute`] `` (both from `helpers/quiet-role.mjs`). Use `untilLookOnCard`, not `nextLook`, which always moves the clock 15 minutes.

- [ ] **Step 3: Run them by name and see them fail** on "1 minutes" (and on the missing function).

- [ ] **Step 4: Add `minutesInWords` and use it** in the four places. `quietMinutes` stays a number everywhere else.

- [ ] **Step 5: Run them by name, then each of the five changed test files once in full.** Expected: all pass.

- [ ] **Step 6: Commit** — `feat(TEMPER-152): say 1 minute, not 1 minutes, for a quiet role`

### Task 3: Looks back off during an outage of Claude

Found by the design review. An outage has no reset time, and a look always asks for the first back-off, 1 minute. The fixed 15 minutes hid that. With a stall time of 1, looks that must fail would start every minute or two for as long as the outage lasts (user story 14).

**Files:**
- Modify: `lib/team/core/decisions/quiet-role.ts` (`Looks`, `looksSince`, `afterLook`), `lib/team/quiet-look.ts` (`NO_LOOK`, `startLook`, `settle`)
- Test: `test/team-quiet-role.test.ts`, `test/team-look-without-claude.test.mjs`

**Interfaces:**
- Consumes: `troubleWith(why, { now, triesSoFar, errorText, branch })`, unchanged: its waits are 1, 2, 4, 8, then 15 minutes.
- Produces: `Looks.waitsInARow: number`, the same name a waiting role has in `Build`.

- [ ] **Step 1: Write the failing decision tests** in `team-quiet-role.test.ts`: each look with a `notBefore` adds 1 to `waitsInARow`; a look without one, and a role that speaks during a look, set it to 0; `looksSince` sets it to 0 when the role has spoken since the last look.

- [ ] **Step 2: Write the failing card build test** in `team-look-without-claude.test.mjs`, beside the outage test

  `with a stall time of 1 minute, the looks during an outage come further and further apart`: `quietArchitect([OUTAGE, OUTAGE, OUTAGE], { limits: { quietMs: quietMsFrom(1) } })`. After looks 1, 2 and 3, `minutesLeft(t)` is 1, 2 and 4; the clock moves by exactly that before the next look.

- [ ] **Step 3: Run them by name and see them fail.**

- [ ] **Step 4: Count the waits.** `afterLook` counts from `looksSince(looks, lastActivityAt)`. `startLook` puts `looksSince(look.soFar, watched.lastActivityAt)` in the look it starts, so `settle` can pass `look.soFar.waitsInARow` as `triesSoFar`. The existing outage test at the default of 15 stays as it is and passes: no back-off is longer than 15 minutes.

- [ ] **Step 5: Run them by name, then both changed test files once in full.** Expected: all pass.

- [ ] **Step 6: Commit** — `feat(TEMPER-152): space out looks while claude has an outage`

## The rest of the session

1. Before task 1: one fresh reviewer attacks this design on paper, both tasks at once. The plan is corrected first.
2. After task 1's commit: push, and open the draft pull request. Each later commit is pushed too.
3. After each task: typecheck and lint by the controller, then the task's review.
4. After task 3: `claude plugin validate .`, and CI on the draft as the gates.
5. The whole-branch review, then `temper:check` and `temper:finish`. The evals and a live test are not run: no brief changes, and the user asked for no live test.
6. The testing record and the rulings go on TEMPER-152; the pull request text stays short.
