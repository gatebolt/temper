# Design corrections: TEMPER-129

Made by the attack on each task before its code. These win over plan.md.

## Task 1: every NEEDS YOU follows the template

### Serious findings

**S1. The choices are cut off in long comments.** 7,000 for `happened`, 2,000 for `also`, about 300 for the header, and 810 to 1,530 for the choices (measured with real paths and commands) make up to 10,800. `board.ts:414` then drops the last choices, and their "Then". If the answer step were cut, `wayOnIn` would give `other`, and after a restart without PROGRESS the user's answer would do nothing. The planned test on `needsYouText` alone can't see it, as the board does the cutting. *Correction:* `needsYouText` works out the room that is left for `happened` (at most 7,000), so that the whole is at most 9,900 plus the cut mark. A contract test compares it with `COMMENT_MAX`.

**S2. "Built so far: Nothing yet." is false on cards that have work.** `builtSoFar(progress)` needs a `Progress`, and two of the five callers have none: a card that can't be restored, and landing or upkeep after a restart. The same goes for `leftToUser` in `claim.ts` ("This card already has the branch …"). The user would read that nothing is at stake. *Correction:* a third text, `CANNOT_TELL`, and each caller says which one applies (section 4).

**S3. `keepBothFirst` can't be written as a choice of its own.** Today it puts "first, whatever you then choose, keep both" before the others as option A. That is no choice: with "A (recommended)" and a "Then" line, a user who does only A waits for ever, and one who picks B without A leaves the commits apart, so the push is refused again and the card is Blocked twice. *Correction:* the four steps go in front of A's own steps, and every other choice starts with `Do steps 1 to 4 of A`.

**S4. A cut text can leave its code block open, and the choices land inside it.** `cutToFit` (`needs-you.ts:39`) repeats the last line of the text, hoping that it is the closing fence. For `cutOff`, `tooManyPoints` and `notGivenToTeam` a sentence comes after the fence, so the block stays open and all choices show as code. When the last line is itself long, it is added whole on top of the limit. S1 makes cuts more frequent. *Correction:* after a cut, close the fence that is still open, and add nothing else.

**S5. The root cause in `builtSoFar` belongs to task 3.** No event has it yet, so the code would be dead and untestable here. *Correction:* leave it out; task 3 adds one line.

### Minor findings

- `lib/land.ts`, `lib/upkeep.ts` and `lib/watch/boards.ts` are on the task's file list, and need no change: the card speaker and `block()` have all that is needed.
- The title has to be redacted before `asPlainText`, as an escaped secret is no longer recognised. The last `redact` over the whole text stays.
- A very long title would eat the room of `happened`, so it is cut at 200 characters.
- "Finish it yourself, or make a new card" is one option today. In a template with one "Then" for each choice it becomes two choices.
- `also` needs an empty line on both sides, or Markdown glues it to "Built so far".
- On a split card "2 of 2 tasks" would sound finished, as later pieces aren't planned yet. It says "2 tasks and 1 of 3 sub-tickets".
- QA and the Check count as done only when they passed after the last change. Else a fix under way would show them as done.
- `stoppedUntilMainIsRight` and `notAllOnGithub` lose their own first step when others have pushed as well (`closing.ts:87` passes only `toPutRight`). That is so today and stays so.
- Cards that wait with the old layout are read as `other`: an answer without PROGRESS then gets the plain reply. The spec accepts that ("update it when no card is waiting").
- `EVERY_STOP` in `test/team-stops.test.ts` is already the list of all situations, with a check that no export is missing. A second list in a new file would drift, so it is extended instead.
- The rendering of three header lines right below each other depends on how Kaneo treats single line breaks. The controller looks at that too when it opens the link on the real board.

### The corrected design

#### `lib/team/core/ticket/needs-you.ts` (writes and recognises)

```ts
export type Choice = { want: string; steps: readonly [string, ...string[]]; then: string };
export type Choices = readonly [Choice, ...Choice[]]; // the first is the recommended one
export type NeedsYou = {
  happened: string; questions?: readonly string[]; wayOn: WayOn; toPutRight?: string;
  also?: readonly string[]; toldOnceAsked?: readonly string[];
  // What "Built so far" says. Without it, nothing is built.
  built?: string;
  choices: Choices;
};
export type OnTheCard = { card: string; builtSoFar: string };
export const NEEDS_YOU = '✋ **NEEDS YOU**';
export const ANSWER_STEP = 'Comment `Answer: …` on this card, with your answer in place of the dots';
export const GOES_ON_BY_ITSELF = 'temper goes on with this card by itself.';
export function needsYouText(needs: NeedsYou, on: OnTheCard): string;
export function wayOnIn(needsYou: string): 'answer' | 'sub-ticket' | 'other';
```

`cutTo`, `cutToEnd`, `inOneLine` and `inPublic` stay as they are. `optionsIn` goes. The body, as probed:

```ts
const LONGEST_TEXT = 9_900; // Kaneo takes 10,000, with the board's own first line

export function needsYouText({ happened, also = [], choices }: NeedsYou, { card, builtSoFar }: OnTheCard): string {
  const besides = also.length === 0 ? '' : `\n\n${cutToFit(also.join(' '), LONGEST_ALSO)}\n`;
  const withHappened = (text: string) =>
    [
      `${NEEDS_YOU}\n`,
      `**Card:** ${card}`,
      `**What happened:** ${text}${besides}`,
      `**Built so far:** ${builtSoFar}\n`,
      `${WHAT_YOU_CAN_DO}\n`,
      choices.map(choiceText).join('\n\n'),
    ].join('\n');
  const room = LONGEST_TEXT - withHappened('').length;
  return withHappened(cutToFit(happened, Math.min(LONGEST_HAPPENED, room)));
}

export function wayOnIn(needsYou: string): 'answer' | 'sub-ticket' | 'other' {
  const lines = needsYou.slice(needsYou.lastIndexOf(WHAT_YOU_CAN_DO)).split('\n');
  if (lines.some((line) => line.replace(/^\d+\. /, '') === ANSWER_STEP)) return 'answer';
  return lines.includes(`Then: ${GOES_ON_BY_ITSELF}`) ? 'sub-ticket' : 'other';
}
```

- `choiceText(choice, index)`: `**A (recommended): <want>**` (later ones `**B: <want>**`), the steps as `1. …`, an empty line, `Then: <then>`.
- `cutToFit(text, longest)`: `cutTo`, and then the fence that is still open, if there is one. `openFence(text)` goes through the lines: a line that starts with three or more backticks opens, and a line that is exactly those backticks closes.
- *Quoting:* whole lines below the LAST "What you can do" count. `happened`, `also` and the title all come above it, so a quoted NEEDS YOU, the heading or `Answer:` in a role's, tool's or user's words changes nothing. In the choices only branch names, folders, commit ids and sub-ticket names vary, and each is part of a longer line.

`Ruling:` the two texts that are recognised stand in `needs-you.ts`, not in `choices.ts`, so that one module writes and recognises, with no import in a circle.
`Ruling:` a sub-ticket is recognised by the "Then" line, as today, and not by its step, as that holds ticket numbers.

#### `lib/team/core/ticket/built-so-far.ts`

```ts
export const NOTHING_YET = 'Nothing yet.';
export const PULL_REQUEST_OPEN = 'everything: the pull request is open.';
export const CANNOT_TELL =
  "temper can't tell from here. Look at the card's branch, and at its PROGRESS comment if it has one.";
export function builtSoFar(progress: Progress): string;
```

In this order, only what applies, joined by `new Intl.ListFormat('en-GB')` ("a, b and c") with a full stop:
1. `the design`: `hasDoneCardStep(events, 'architect')`
2. `the plan`: `hasDoneCardStep(events, 'tech-lead')`
3. tasks, left out at 0: `2 of 3 tasks`, of the plan's tasks without `droppedTasks`. On a split card (`piecesOf(progress) !== null`): `2 tasks` or `1 task`, and then `1 of 3 sub-tickets` (state `done`, of those that aren't `left-out`; left out at 0)
4. `the docs`: the last round of the Tech writer isn't failing
5. `QA`, `the Check`: the last round isn't failing and is later than `lastChangeAt(events)`
6. `the pull request`: there is a `ready-to-merge` event

With none: `NOTHING_YET`.

#### `lib/watch/card-link.ts`

```ts
export type LinkedCard = { id: string; ticket: string; title: string };
export function cardLink(card: LinkedCard, board: { url: string; workspaceId: string; projectId: string }): string;
```

The name is `<ticket>: <asPlainText(title, cut at 200 characters with … at its end)>`. With a url and a workspace: `[name](<url>/dashboard/workspace/<workspaceId>/project/<projectId>/task/<id>)`. Else the name alone.

### Who says what is built

`block()` keeps its signature. It redacts the title with the same forms as `happened`, and passes `{ card: cardLink({ ...card, title }, { url: o.kaneo.url, workspaceId: ctx.workspaceId, projectId: ctx.projectId }), builtSoFar: needs.built ?? NOTHING_YET }`.

| Where | `built` |
|---|---|
| `closing.ts:233` | `builtSoFar(build.progress)`, spread after `needs` so that it wins |
| `card-speaker.ts`, `block` | the pull request's record is there and `isNoLongerTeamsDraft` (`prs.ts:20`): `PULL_REQUEST_OPEN`; else held in `m.finishedCards`: `builtSoFar(its progress)`; else `CANNOT_TELL` |
| `restored-card.ts`, `blockWhereItIs` | `CANNOT_TELL` |
| `stops.ts`, `leftToUser` | `CANNOT_TELL`, for `claim.ts:36` |
| `boards.ts:19`, all else in `claim.ts` | not set: `Nothing yet.` |

`Ruling:` `NeedsYou` has the optional `built`, in place of one more parameter for `block()` and its five callers.

### Reading it back

- `restored-card.ts`: new `export function standingWayOn(o: CycleOptions, comments: readonly Comment[]): ReturnType<typeof wayOnIn>`, which gives `other` when no NEEDS YOU stands. `waitsFor` uses it: with PROGRESS, `sub-ticket` or else `ready`; without PROGRESS, `answer` or else `ready`. `isForSubTicket` goes.
- `user-moves.ts`: `lookAtNotHeld` takes `const wayOn = standingWayOn(o, comments)`. `other` gives the plain reply. `canSubTicketFree(ctx, card, wayOn)` compares with `sub-ticket`. `standingOptions` goes.
- `asksForAnswer`, `asksForSubTicket`, `wayOnOptions` and `Wording` go. `ways-on.ts` keeps `WayOn`, `WAY_ON` and `Stop`.

#### `lib/team/core/decisions/choices.ts`: the exact texts

A text in `code` below is written with its backticks where they are shown. `READY` is `Move the card to Ready`. Columns come from `COLUMN`.

```ts
export const READY: string;
export const FOR_LATER: Choice; export const START_AGAIN: Choice; export const BUILD_IT_YOURSELF: Choice; export const CLOSE_PULL_REQUEST: Choice;
export const GIT_WITHOUT_HOOKS: string; export const ROLES_CAN_WRITE_HOOKS: string; // stops.ts uses them in `also`
export function answerChoices(who: string, withoutAnswer?: string): [Choice, ...Choice[]];
export function readyChoices(who: string, first?: readonly string[]): [Choice, ...Choice[]];
export function finishYourself(branch: string): Choice;
export function finishFrom(branch: string): Choice;
export function keepBothSteps(branch: string, worktree: string | null): readonly [string, ...string[]];
export function afterSteps(first: readonly string[], choice: Choice): Choice; // those steps, then its own
```

| Choice | want | steps | then |
|---|---|---|---|
| `answerChoices` 1 | Answer | `ANSWER_STEP` | `<who> goes on with your answer.` |
| 2 | Go on without an answer | READY | `<who> tries again.` For a question: `<who> decides itself, or asks again.` |
| 3 | `FOR_LATER` | | |
| `readyChoices` 1 | Go on with the card | `first`, READY | `<who> goes on where it stopped.` |
| 2 | `FOR_LATER` | | |
| `FOR_LATER` | Leave it for later | Move this card to Backlog | temper does nothing with this card until you move it to Ready. |
| `finishYourself` | Finish it yourself | Finish the work on the branch `<branch>` in your own clone. temper's README says how | temper builds nothing more on this card. |
| `START_AGAIN` | Start again with a new card | 1. Make a new card with the same type and description 2. Move the new card to Ready | temper builds the new card from the start. This card's branch keeps its commits. |
| `BUILD_IT_YOURSELF` | Build it yourself | Run /temper:work in your own clone | temper builds nothing on this card. |
| `CLOSE_PULL_REQUEST` | Stop this change | Close the pull request on GitHub | temper moves the card to Backlog. |

The branch is written without backticks, as today. The default of `first` is one step: `Put the cause right, if there is something to put right`.

`finishFrom(branch)`, want `Finish it yourself`:
1. Take the branch `<branch>` in your own clone, not on the watcher's machine, as a role can write git hooks there
2. If `` `.scratch/` `` on the branch still has temper's notes, put it back as it is on main: run `` `<SCRATCH_AS_ON_MAIN, unchanged>` ``, then commit and push
3. Finish the work, commit it and push it
4. If the pull request is a draft, mark it ready. If there is no open pull request, open one
5. Merge it, and leave the card in Blocked. If you opened the pull request yourself, move the card to Done instead

Then: temper moves the card to Done when you merge a pull request that it knows.

`keepBothSteps(branch, worktree)`:
1. On the watcher's machine, as the watcher's user, go to the card's worktree `` `<worktree>` `` — or, for null: On the watcher's machine, as the watcher's user, make a worktree of `<branch>` in temper's clone, and go there
2. Run `` `<GIT_WITH_GH_LOGIN> pull --no-rebase origin <branch>` ``
3. If the pull conflicts, commit the merge with `` `<GIT_WITHOUT_HOOKS> commit` ``
4. Run `` `<GIT_WITH_GH_LOGIN> push origin <branch>` ``

### Every situation and its choices (`wayOn` and `happened` unchanged)

| Function | Choices, the first recommended |
|---|---|
| `stopAfter`, `failedTwice`, `memoryFullAgain`, `whatWasTried` | by `WAY_ON[stop]`: `answerChoices(who)` or `readyChoices(who)`, then `finishYourself`, `START_AGAIN` |
| `questionForUser` | `answerChoices(asker, 'decides itself, or asks again')` |
| `stopped(happened, branch, first?)` | `readyChoices('temper', first)`, `finishYourself`, `START_AGAIN` |
| `stoppedUntilMainIsRight` | as `stopped`, first: Put the gate right on main |
| `stoppedUntilBranchIsBack` | first: Restore the branch `<branch>` on GitHub, with the button on its pull request |
| `notAllOnGithub` | first: Push that commit, if you still have it |
| sign-in, billing | first: `atLineStart(toPutRight)`, as one step |
| `cutOff` | without an error `first` is `[]`; with one, the default |
| `drop-piece.ts`, `sharedFiles` | first: 1. Take out of these files what belongs to `<ticket>` 2. Commit that on the branch and push it |
| `leftToUser` | `finishFrom`, `START_AGAIN` |
| `othersPushed` | A: want `Keep everybody's commits, and go on`; steps: `atLineStart(toPutRight)` if there is one, `keepBothSteps`, READY; then `temper goes on where it stopped.` · `FOR_LATER` · `finishYourself` and `START_AGAIN`, each after `Do steps 1 to 4 of A` (`2 to 5` with `toPutRight`) |
| `keepBothFirst` | the same choices: the first after `keepBothSteps`, each other after `Do steps 1 to 4 of A` |
| `othersPushedAndLeftToUser` | `finishFrom` after `keepBothSteps` |
| `notStarted` | want `Build it with temper`; Put that right, READY; `temper starts on the card.` · `BUILD_IT_YOURSELF` |
| `worktreeFolderTaken` | want `Build it from a new card`; the steps of `START_AGAIN`; `temper builds the new card, which gets a folder of its own.` · `BUILD_IT_YOURSELF` |
| `pullRequestStopped` | want `Fix it yourself`; Fix it on the branch `<branch>` and push it, READY; `temper follows the pull request again.` · `CLOSE_PULL_REQUEST` |
| `pullRequestStoppedUntilMainIsRight` | want `Put it right on main`; Put it right on main, READY; `temper merges main into the branch and follows the pull request again.` · `CLOSE_PULL_REQUEST` |
| `halfBuiltNotFollowed` | as `stopped`, `also` unchanged |
| `pullRequestNotFollowed` | want `Go on with the pull request`; Put that right, READY; `temper follows the pull request again.` |
| wrong column | want `Build it with temper`; READY; `temper starts on the card.` · `BUILD_IT_YOURSELF` |
| `withoutKnownType` | want `Build it as a Story`; Give the card the label `` `type:story` ``, if it is a Story, READY; `temper starts on the card.` · `BUILD_IT_YOURSELF` |
| `notYet` | `BUILD_IT_YOURSELF` · want `Wait until temper can build it`; Leave the card in Blocked until `<ticket>` is done, READY; `temper starts on the card.` |
| `subTicketNeeded(held)` | want `Build that too`; Move `<names>` to Ready; `GOES_ON_BY_ITSELF` · want `Build this card without it`; Move `<names>` to Backlog or Done; `temper builds this card without it.` · `FOR_LATER` |
| `subTicketNeeded([])` | want `Build a part after all`; Move a sub-ticket back to Ready; `GOES_ON_BY_ITSELF` · `FOR_LATER` |

`<names>` is `asPlainText(pieceName(piece))` for each, joined by a comma: `KAN-3 (Import)`.

- `Ruling:` a sub-ticket is shown with number and name, without a link, as the decision knows no ids. The spec asks for the link in comments that this work adds; the header has it for the card itself.
- `Ruling:` `finish it yourself, or make a new card` becomes two choices, `finishYourself` and `START_AGAIN`.
- `Ruling:` the tickets and types in `notYet` stay as they are. Tasks 2, 3, 4 and 6 change them.

### Order of work

1. `needs-you.ts`, `built-so-far.ts`, `card-link.ts`, with their tests.
2. `choices.ts`; then `stops.ts`, `ways-on.ts`, `piece-steps.ts`, `claude-trouble.ts`, `cut-off.ts`, `drop-piece.ts`.
3. `block.ts`, `closing.ts`, `card-speaker.ts`, `restored-card.ts`, `user-moves.ts`.
4. The tests that quote the old wording.
5. The controller opens one link on the real board, and looks at the header's line breaks.

### Tests

New `test/team-needs-you.test.ts`:
- the clash of labels from decision 7, character for character, with the choices written in the test (the situation itself is task 6);
- `also` stands as a paragraph of its own between "What happened" and "Built so far";
- a `happened` and a title that quote a whole NEEDS YOU with the answer step, and one with the sub-ticket line: `wayOnIn` stays that of the real choices; `wayOnIn('')` is `other`;
- a `happened` of 20,000 and an `also` of 5,000 characters with the choices of `keepBothFirst`: the last "Then" is there, and the text with `🔀 temper: Moved to Blocked` and an empty line before it is at most `COMMENT_MAX`;
- a cut inside a code block whose text goes on after the fence: the block is closed before "Built so far".

New `test/team-built-so-far.test.ts`: no events; a design; two of three tasks; a finished card; QA that passed before a later fix isn't named; a split card.

New `test/watch-card-link.test.ts`: the address; a title with `]` and a line break; no workspace; no url; a title of 500 characters.

`test/team-stops.test.ts`, with `EVERY_STOP` extended by `subTicketNeeded` twice, sign-in, billing and `cutOff` twice (the check on missing exports then looks only at the names of `stops.ts`):
- each has the four headings once and in order, exactly one "(recommended)", and for each choice at least one step and one "Then";
- `wayOnIn(needsYouText(needs, on))` is `needs.wayOn` for `answer` and `sub-ticket`, and `other` for `ready` and `none`;
- with the longest `happened` and `also`, each stays within `COMMENT_MAX` and keeps its last "Then".

Through `block()`, in `test/watch-assignment.test.mjs` or beside it: a secret in the title and one across the cut of `happened` don't reach the card; the header links to the card.

"Built so far", one check in a test that exists for each caller: a claimed card that isn't buildable (`Nothing yet.`), a build that stopped after the design, a card that can't be restored (`CANNOT_TELL`), upkeep with a finished pull request (`PULL_REQUEST_OPEN`).

Restart: `test/watch-questions.test.mjs` ("a temper that was stopped and started goes on with an answer that came in between, once") and `test/watch-goes-on.test.mjs` ("counts without PROGRESS when it came after the NEEDS YOU") already prove it. The second is the only one that reads the text, so it has to be seen failing with `ANSWER_STEP` changed on one side. No new watcher test is needed. A parent that waits for a sub-ticket after a restart is in `test/watch-piece-held.test.mjs`: the builder checks that one test there fails when `wayOnIn` never gives `sub-ticket`, and adds one if none does.

### Existing tests that change

Found with a search for the old words and for calls of `needsYouText`, `optionsIn`, `asksFor…` and `wayOnOptions`. CI finds what the search missed.

**More than a quoted text:**
- `team-stops.test.ts`: `options` becomes `choices`; `runFirstCommand` reads step 2 of the first choice; the list above.
- `team-moved-pieces.test.ts`: choices; `asksForSubTicket` and `wayOnOptions` become `wayOnIn`.
- `team-cut-off.test.ts`: `options[0]` becomes `choices[0]`; `optionsIn` becomes `wayOnIn`.
- `team-claude-trouble.test.ts`, `team-build-phases.test.mjs`: the second argument of `needsYouText`.
- `land.test.mjs:103`, `upkeep.test.mjs:101`: their own `block` passes a second argument; quoted texts.
- `watch-user-moves.test.mjs:26,418,456,540`, `watch-finished-card.test.mjs:187`: the second argument; `ASKED` needs `choices` with `ANSWER_STEP`, imported.
- `team-others-pushed.test.mjs`: A holds the steps and the answer.
- `team-drop-piece.test.mjs:324`: `needs.options[0]` becomes the steps of `choices[0]`.
- `team-public-replies.test.mjs:12`, `team-pr-replies-build.test.mjs:457`: the field `options` of a made-up need.

**Only a quoted text:** `helpers/build-checks.mjs:44` (used by many files), `team-build-failures.test.mjs`, `team-card-build.test.mjs`, `team-claim.test.mjs`, `team-crashed-role.test.mjs`, `team-finished-card.test.mjs`, `team-gates-on-main.test.mjs`, `team-questions-build.test.mjs`, `team-second-try.test.mjs`, `team-stopped-cards.test.mjs`, `watch-assignment.test.mjs`, `watch-cut-off.test.mjs`, `watch-finished-after-restart.test.mjs`, `watch-team.test.mjs`, `watch-work-is-gone.test.mjs`. `**Also:**` is gone from six of these checks. `team-build-failures.test.mjs:463` says that there is NO `Also:`, so it would pass for nothing: it has to look for the text itself.

**Unchanged:** `watch-answers.test.ts` (goes by the first line only), the `vm-*` tests, `team-pr-replies*.test.ts`.

## Task 2: a card is built as what it is

### Serious findings

**S1. temper ends between making the branch and the first PROGRESS: a Chore goes on as a Story.** The branch is there and unused, so `restored-card.ts:79` makes a place with `events: []`. That place counts as PROGRESS, so "without PROGRESS, the card's type now" never applies. The Engineer is then asked for a failing test, and `- Tests: none` is refused. The plan names only the walk by reports. *Correction:* the made-up place starts with `eventsAtStart(card)`.

**S2. A finished Chore whose pull request was rebased becomes a Story.** Someone rebases it and comments. `walkTheChain` is refused, and `walkOfRebased` starts from the reports with no event. The change is then built by a Story's rules. *Correction:* `walkOfRebased` starts from the `built-as` events that PROGRESS has.

**S3. Without PROGRESS, a type that can't be built slips past the check.** PROGRESS is gone, or temper ended before the first one, and the label is now `type:bug`, `type:spike` or missing. `restoreCard` doesn't look at the type. A Bug would be built by the team's steps in this task, and a Spike or a card with no type as a Story: temper would be guessing. *Correction:* without a place that PROGRESS gives, `restoreCard` asks `typeProblem(card)` first and gives `{ cannot }`. Both ways of holding a card then Block it, once. After the label is put right, Ready restores it as usual.

**S4. The PROGRESS line can be written so that it is never read.** `whole('temper: builds it as a bug')` has no named group, so `firstRead` passes over it and `readProgress` refuses the whole comment. The card then loses its place: Blocked as "can't read its PROGRESS", or a look by the Architect. *Correction:* one pattern with the group `what`, as in section 4.

**S5. The planned test "temper ends right after the claim of a Chore: it goes on as a Chore" can't pass as written.** Right after the move to In Progress there is no branch, so the card is Blocked with "temper builds only cards in Ready", as a Story is today. *Correction:* two tests, one for each side of the first PROGRESS (section 4).

### Minor findings

- `routeIn` and `routeStartedAt` have no caller here (question 7). `AS_STORY` has one, inside this task.
- The title of the draft, the landing and the squash message come from the card's label now (`backup.ts:124`, `land.ts:328,352`). A Chore relabelled as a Story gets `feat`. Landing has no events at hand, so this goes to task 6, which changes the titles anyway. The test on a changed label must not check the title.
- Until task 6, an Improvement or a Story with `docs-only` is built and the label ignored, and sub-tickets of a Chore get `type:story`. Both are in the same pull request.
- `BUILD_AS_STORY` tells the user only of `type:story`, though two more types can be built now. Task 6 can widen it.
- `commands/project.md:18` still says that all four types are Blocked, and `test/skills-text.test.mjs:986` holds it to that. Task 7 changes both.
- A card whose unused branch was deleted keeps its old PROGRESS. If temper ends again before the new build's first PROGRESS, the old type counts. Nothing was built, and it needs three rare things at once: leave it.
- For a card Blocked by S3 with an unused branch, "Built so far" says that temper can't tell, though nothing is built.
- `docsOnly: true` and `bug` can't reach a real history in this task. The four lines are still written and read here, as the plan asks.

### The corrected design

#### The questions of the brief

1. **Only `built-as`:** `builtSoFar` counts rounds and `ready-to-merge`, so it says "Nothing yet." with no change. A test holds it.
2. **Twice, and in the middle:** nothing in writing or reading depends on the place. `builtAsIn` takes the newest.
3. `needsYouText` and `wayOnIn` are not touched.
4. **The moment:** the event is in memory from the claim, and on the card with the first PROGRESS, which is written before the install.

| temper ends | What the next temper sees | Built as |
|---|---|---|
| before the move to In Progress | a card in Ready | the label now |
| after the move, before the branch | In Progress, no branch: Blocked, "move it to Ready" | the label at that claim |
| after the branch, before the first PROGRESS | an unused branch, no place | the label now (S1); refused if it can't be built (S3) |
| after the story file was saved, before Kaneo has PROGRESS, or Kaneo loses the reply | the story file; `endLastBuild` writes it again | the event, once |
| the same, on another computer | the unused branch was never pushed: as in row 2 | the label at that claim |
| after PROGRESS | the event | the event, whatever the label says |

   A label changed while the same temper runs changes nothing: the event is in memory from the claim. `Ruling:` before the first PROGRESS nothing is built, so the label at the restart counts.
5. The table in section 1.
6. See "Types with a new field" below.
7. `builtAsIn` has two callers here. `routeIn` waits for task 3 (`bugStep`), `routeStartedAt` for task 5. `Route` goes with `routeIn`.

#### `lib/team/core/decisions/history.ts`

```ts
// What temper builds a card as, from its type and its `docs-only` label when the build began.
export type BuiltAs = { type: Exclude<CardType, 'spike'>; docsOnly: boolean };
// A Story has none.
export type BuiltAsEvent = { kind: 'built-as'; type: Exclude<BuiltAs['type'], 'story'>; docsOnly: boolean };
```

`CardEvent` gets `| BuiltAsEvent`. `Ruling:` both types stand here and not in `built-as.ts`, so that the two files don't import each other.

#### `lib/team/core/decisions/built-as.ts` (new)

```ts
type Labelled = { type: string | null; labels: readonly string[] };
export const AS_STORY: BuiltAs = { type: 'story', docsOnly: false };
export function builtAs(card: Labelled): BuiltAs | null; // null: a type that temper doesn't build
export function eventsAtStart(card: Labelled): BuiltAsEvent[]; // none for a Story
export function builtAsIn(events: readonly CardEvent[]): BuiltAs; // the newest event wins; without one, AS_STORY
```

- `docsOnly` is true only for `chore` with the exact label. Add `docsOnly: 'docs-only'` to `LABEL` in `lib/workflow.ts`; `LABELS` waits for task 6.
- `eventsAtStart` gives `[]` for null too. Both callers have asked `typeProblem` before.
- `builtAsIn` returns only `type` and `docsOnly`, without `kind`.
- `Ruling:` `builtAs` can give null, unlike the plan's contract, so that an unknown type is never silently a Story.

#### `lib/team/core/ticket/progress.ts` and `read-progress.ts`

```ts
// progress.ts
export const BUILT_AS_IN_WORDS: Record<BuiltAsEvent['type'], string> =
  { improvement: 'an improvement', bug: 'a bug', chore: 'a chore' };
export const DOCS_ONLY_IN_WORDS = 'a docs-only chore';
// ownEventInWords, case 'built-as':
return `builds it as ${event.docsOnly ? DOCS_ONLY_IN_WORDS : BUILT_AS_IN_WORDS[event.type]}`;

// read-progress.ts
[whole('temper: builds it as (?<what>.+)'), ({ what }) => builtAsRead(what)],
function builtAsRead(what: string): Recorded | null; // null for any other words
```

`OwnEvent` and the last part of `Recorded` get `'built-as'`.

#### The walks

```ts
// walk-the-reports.ts: `start` is what stood before the first report
export function walkReports(reports: BranchReports, whyByReports: string, start: readonly BuiltAsEvent[]): Proven;
// walk-the-chain.ts
export function walkTheChain(recorded: RecordedPlace, reports: BranchReports, elsewhere: Elsewhere): Walk | Refusal;
export function walkWithoutProgress(reports: BranchReports, start: readonly BuiltAsEvent[]): Walk | Refusal;
// walkOfRebased keeps its signature; its start is events.filter((event) => event.kind === 'built-as')
```

`Ruling:` a second function in place of `recorded: null`, as only that case needs the start.

#### `lib/team/restored-card.ts`

- In `restoreCard`, after the check on a closed pull request and before anything is saved: `const problem = place === null ? typeProblem(card) : null; if (problem !== null) return { cannot: problem };`
- The fallback for an unused branch moves into a helper, to stay within complexity 12: `placeAtStart(card, branch): RecordedPlace | null` gives `{ ...names, events: eventsAtStart(card), now: NOTHING }` when `isUnused`, else null. If lint still counts too many, the type check goes into a helper as well.
- In `restore`: `recorded === null ? walkWithoutProgress(reports, eventsAtStart(card)) : walkTheChain(recorded, reports, said)`.

#### `lib/team/core/decisions/stops.ts`

`BoardCard` gets `labels: readonly string[]`.

```ts
export function typeProblem(card: Pick<BoardCard, 'type' | 'labels'>): NeedsYou | null;
```

1. An Epic or an Initiative: `notYet(…, 'TEMPER-110')`, as today.
2. `builtAs(card)?.docsOnly`: `notYet('a Chore with the label docs-only', 'TEMPER-129')`.
3. `LATER_TYPES`, now only `bug` and `spike`: `notYet(…, 'TEMPER-129')`.
4. `builtAs(card) === null`: `withoutKnownType(type)`. Else null.

`whyNotBuildable`: a card that isn't alone and is no Epic or Initiative gets "part of an Epic or an Initiative"; every other one `typeProblem(card)`; then the column. The order of today's answers stays.

#### The rest

- `claim.ts:92`: passes `labels` too.
- `card-build.ts`, `cardBuild`: `runBuild(ctx, { ...newBuild(…), progress: { plan: null, events: eventsAtStart(card) } })`. `newBuild` stays as it is, as `buildAgain` uses it for cards with any label.
- `next-step.ts`: `RoleStep` gets `builtAs: BuiltAs`. `FIRST_SESSION` has `AS_STORY`, and `nextStep` puts `builtAs: builtAsIn(events)` over it, as it does with `cardSplit`.
- `round.ts`: `cardType: step.builtAs.type`; `CARD_TYPE` goes. `planning-files.ts`: `cardType: builtAsIn(progress.events).type`.
- `Ruling:` the type goes on the step, not into a parameter of `orderRound`: 24 calls in `team-round.test.mjs` would change, and nothing would check them.
- `questions.ts`, `afterWork`: `case 'built-as'` beside `piece-moved`, returns the state.
- `story-changes.ts`, `WHY_AFTER`: `'built-as': 'temper has claimed the card'`, the words that a Story has at that point.

#### Order of work

1. `history.ts`, `built-as.ts`, `workflow.ts`; `progress.ts`, `read-progress.ts`, `questions.ts`, `story-changes.ts`. Tests: built-as, progress, story-changes, built-so-far.
2. The walks, `next-step.ts`, `round.ts`, `planning-files.ts`. Tests: walk-the-chain, round.
3. `stops.ts`, `claim.ts`, `card-build.ts`, `restored-card.ts`. Tests: stops, claim, restored-card.
4. The watcher tests.

#### Tests

`test/team-built-as.test.ts` (new):
- `builtAs`: the four types, a Chore with and without `docs-only`, `docs-only` on an Improvement (false), `Docs-Only` (false), and null for a Spike, an Epic, `task` and no type;
- `eventsAtStart`: none for a Story, one for a Chore;
- `builtAsIn`: a Story without an event; of two events, the newest, though rounds stand between them.

`test/team-progress.test.ts`:
- a `built-as` row in `EVENTS` with all four, and the four exact lines;
- a list with the event first and again in the middle reads back in the same order;
- `temper: builds it as a story` and `… a spike` are refused.

`test/team-story-changes.test.ts`: the row in `BECAUSE`. `test/team-built-so-far.test.ts`: only `built-as` says "Nothing yet."

`test/team-walk-the-chain.test.ts`, with `follow(twoTasks, {}, [event])`:
- with PROGRESS, a Chore stays one, and two events are both kept;
- without PROGRESS, by the reports, the event is first and `nextStep` gives a Chore;
- rebased, the event is there still (S2);
- the event is there after code that no step proves (`withNewestCodeReviewed`).

`test/team-round.test.mjs`, from steps of `nextStep` with the event first:
- the order of a Chore says `cardType: 'chore'`, that of a Story still `story`;
- a plan with `- Tests: none` is taken on a Chore and refused on an Improvement;
- a Chore whose test did not pass before the first change is refused with the text of `didNotPassBeforeChange`.

`test/team-stops.test.ts`: an Improvement and a Chore can be built; a Chore with `docs-only`, a Bug and a Spike can't yet.

`test/team-restored-card.test.mjs`:
- an unused branch and no PROGRESS on a Chore: the events are `built-as`, `stopped` (S1);
- the same with `type:bug` and with no type label: `cannot`, with that text (S3).

`test/watch-card-types.test.mjs` (new):
- an Improvement from Ready to In Review with the roles of a Story, title `feat(KAN-1): …`, PROGRESS with `builds it as an improvement`;
- a Chore the same, title `refactor(KAN-1): …`, with a plan that has `- Tests: none`. Engineer: `bash(GATE)`, the edit, `bash(GATE)`, commit, `report(1, …)` with `GATE` as the command;
- a Chore is Blocked, its label becomes `type:story`, temper restarts, Ready: the next Engineer's order still has a Chore's rules (its prompt has no `test-failed-before-code`);
- temper is killed while the Architect of a Chore works: Blocked, then Ready, and it goes on as a Chore;
- PROGRESS and the story file of a Chore are deleted (pattern: `watch-goes-on.test.mjs:226`): it goes on from its reports as a Chore;
- Kaneo loses the reply to the first PROGRESS: the event is on the card once.

The first watcher test of a Story (`watch-team.test.mjs:46`) gets one line: its PROGRESS has no `builds it as`.

#### Types with a new field, and who builds them by hand

CI's typecheck covers `lib`, `scripts` and `test/**/*.ts`, not the `.mjs` tests.

| Type | By hand in |
|---|---|
| `CardEvent`, a new kind | `team-progress.test.ts:137` and `team-story-changes.test.ts:105`: both need every kind |
| `RoleStep.builtAs` | `team-stops.test.ts:101`, `stepOf`. All others come from `nextStep` or spread such a step |
| `BoardCard.labels` | `team-stops.test.ts:754` (`READY_TO_BUILD`), `886`, the list at `903` with its `satisfies` and the call at `924`, `937`, `953`, `961` |
| the export `typeProblem` | `team-stops.test.ts:761`, `EVERY_STOP`: a row with `none`. Red at runtime too |
| `walkTheChain(null, …)` | `team-walk-the-chain.test.ts:69` and `660`: `walkWithoutProgress(reports, [])` |

Also change: the rows for a Chore and an Improvement at `team-stops.test.ts:905-906` go. `eval-history.ts`, `going-on.ts` and `follow-card.ts` need nothing. `Invocation` has no new field in this task.

#### For task 5

- `walkOfRebased` puts both events in front of the reports. For a card that was docs-only first, the Tech writer's report is then not the step that comes next. Task 5 has to settle that.
- `withNewestCodeReviewed` drops an event that stands after the newest build of an Engineer. That can't happen while only a docs-only Chore gets a second event.
- `afterWork` leaves an open question open. Task 5 ends it.

## Task 3: a Bug starts with its cause

### Serious findings

**S1. A file sent up on a Bug without a design is refused, and the card is Blocked for nothing (Review Focus 4).**
The Reviewer blocks, the fix needs `README.md`, and the Engineer follows its rules: `outside-design` alone. temper refuses with "is in the design, so you may change it". There is no design. The second try reads the same rules and does the same, so the card stops as "had two tries". The Architect never hears of it.
*Correction:* `sentUpProblem` compares with the design only when there is one.

**S2. The Architect then writes a design with one file, and the Engineer may no longer change its own files.**
The Architect's rules say "When this card needs it, add it to the design". On this card that makes a first design, which names only the file asked for. temper takes it: `finishedTaskOutsideDesign` guards only finished tasks, and the task being fixed isn't finished. `designFiles` goes from null to `[README.md]`. The Engineer's next fix in `lib/csv.ts` is refused, the file is sent up again, and the user is asked. Later pieces of a split card are refused too. The same happens when the Tech lead or the Investigator asks the Architect something and the answer comes with a design.
*Correction:* on a Bug without a design, an answer or a decision of the Architect has no `design` and no `files` key. The answer in words allows the file.

**S3. Secrets from the report get into a committed note.**
The evidence quotes commands and what they printed. `withoutSecrets` doesn't know the new field of the step, so the raw text is committed in the note of every later role, and shown under NOTES. `order-role.ts` isn't on the plan's list.
*Correction:* `rootCause` is added to `withoutSecrets`, with a test.

**S4. While the Investigator works, the card says that the Investigator comes next.**
`turnAfter` (`turn-after.ts`) makes a passed report with empty fields and asks `nextStep`. Without `structure` that is no root cause, so the answer is "the Investigator" again, in STATUS and PROGRESS. Returning null alone gives "the first task of the plan", which is wrong too.
*Correction:* `turnAfter` gives null for a root-cause step, and `turnAfterInWords` has words for it.

**S5. "Move the card to Done" leaves an open draft pull request behind.**
The Investigator's note is the first commit, so the next poll pushes it and opens a draft (`backup.ts:80`). In Done, upkeep skips the card (`upkeep.ts:195`), and nobody ever closes the draft. The user chose "nothing is built" and still has a pull request with temper's notes.
*Correction:* choice B gets a second step: close the draft pull request. In that order the card stays in Done (`upkeep.ts:188`), and temper lets go of it. The other way round, upkeep would move it to Backlog first.

**S6. The command can be gone when the Engineer needs it.**
The brief says "try ideas in `$TMPDIR`". That folder is deleted when the session ends (`role-session.ts:198`). `node --test $TMPDIR/x.test.js — 1 fail` is accepted today. The Tech lead and the Engineer then get a command that fails for another reason: the file isn't there. Stories 7 and 9 break, and nobody notices.
*Correction:* a rule for this job says that the command must still work after the session. An assertion in one line passes the proof format: `node -e "require('node:assert').equal(1, 2)"` (probed).

**S7. The planned list of files doesn't compile, and one helper loops.**
- `scripts/eval-shapes.ts:97` needs an entry for every reason of a retry note.
- Moving `RoleStep` breaks the import in 8 files of `lib` and 12 test files, as a second export from `next-step.ts` would be a shim.
- `test/helpers/follow-card.ts:89` gives the Investigator a report without fields, so `follow` never gets past it.

*Correction:* all are listed in section 4.

### Minor findings

- The brief has 2 words left. What the Investigator needs to know about asking goes in its rules, which show only on this job.
- "One question that lists everything tried" becomes one very long line in a code block. Several items under `question:` show as a line each, with no new code.
- An Investigator that leaves a test file uncommitted stops the card ("changed but not committed"), as any role does today. The new rule tells it not to.
- A Bug whose only proof is a test on main that is red already: the Engineer still has to change that test file in round 1. Main's own gate is red then, so it is rare.
- `whyDecide` and `WHY_ARCHITECT` say "outside the design" on a card without one. Only words. Leave them.
- Nothing refuses an Engineer who changes a file outside the plan without asking, on a Bug without a design. The spec says that the plan isn't checked against one. The Reviewer sees it.
- With others' commits on the branch, choice B starts with "Do steps 1 to 4 of A", as every choice does then. Done works without them.
- PROGRESS gone, the root-cause report not yet accepted, `structure: yes`, and an Architect's look committed after it: the walk takes the look for the design step, so it counts the report as accepted. The Architect still makes the design afterwards. It needs PROGRESS lost twice. Leave it.
- The eval `architect-bug-structure` starts without the new note, though a real Architect gets it. Task 7. It isn't in `STARTED_CASES`, so CI stays green.
- `test/skills-text.test.mjs` and the README still say that Bugs are Blocked. Task 7.
- A comment "Answer: …" on a card in Done becomes a follow-up card, as on every Done card today.

### The corrected design

#### The questions of the brief

**1. Review Focus 4.** In a fix round the Engineer sends the file up. The Architect decides, in words, and writes no design. `designFiles` stays null, so nothing refuses the file in the next round, whose note has the decision. The plan stays as it is and isn't checked again. If the Tech lead changes it later, only its own rules count, as there is no design. A second file sent up after that decision asks the user. After a restart the decision comes back from the Architect's report, and there is still no design. When the Architect says no, or makes a new card, it goes as on a Story.

**2. The accepted step.** The file is named in section 1. The PROGRESS line is the usual one: `- investigator, the whole card, round 1: passed, <from>..<to>, session <id>`. No new line, no new reader.

| Case | What happens |
|---|---|
| With PROGRESS | `provenRound` reads the report at its commit |
| PROGRESS gone | `walkWithoutProgress` starts with `built-as`, so the Investigator's report is the one that comes next. It counts once a later report exists. As the last report it doesn't count: the Architect looks first, then the Investigator does it again. A Story's design has the same rule |
| Rebased | `walkOfRebased` starts with `built-as` too (task 2), then the same walk |
| A quiet look, also one at the Investigator itself | not in the branch, no event |
| A full memory | a `memory-full` event and a fresh session in the same round, which still has the note `root-cause` |
| A stuck Investigator | a second try in the same round, then the user |

`rootCauseIn` takes only a `round` of the Investigator on the whole card whose report has `structure`. The other two jobs have no such key.

**3. The text** comes from the report's fields in the event, so from memory, or after a restart from the branch's history. It is the same for `structure: yes` and `no`, for each piece of a split card, and for the round after a failed landing. It is a retry note, and `isFixRound` never looks at those.

**4. The question to the user.** The choices match what the watcher does, once B has its second step.

| The user | What temper does |
|---|---|
| comments `Answer: …` in Blocked | In Progress, and the Investigator goes on in the same round with question and answer |
| asks and answers a second time | the same again. Only answers that are new since the second question count |
| moves to Ready without an answer | `retried`: the Investigator reads that there is none, and decides or asks again |
| moves to Done | nothing more happens. The draft pull request is the user's to close (S5) |
| moves Done or Backlog back to Ready | as Ready. An answer that came meanwhile counts |
| temper restarts in Blocked | PROGRESS has the older answers, and `wayOnIn` finds `ANSWER_STEP` in choice A, so both ways on work |
| temper restarts in Backlog or Done | nothing until Ready. Then the card is restored, and the same rules hold |

A question of another role goes to the user as today, also when a colleague whom the Investigator asked passes it on: the asker is then that colleague, and the usual three choices show. When the Investigator's question for a colleague ends with the user (a colleague who waits already, or three questions asked), it gets the root-cause choices too.

`Ruling:` "Go on without an answer" isn't listed for this question, as the plan has three choices. Ready still works.

**5. `mayAsk`.** Callers: `handoff-header.ts:22,24` with `facts.note`, and `rules.ts:139` with `invocation.note`. Tests: `team-handoff-header.test.ts:5,232`, `team-handoff.test.ts:5,75,123`, `team-questions.test.ts:18,1047` (the parameter `mayAsk` there hides the function: rename it to `canAsk`). A quiet look and the note `investigate` may ask the Architect and the Researcher, as today. In practice a question from a look counts as a failed look (`quiet-look.ts:335`).

**6. The Investigator as the very first role.** No code is needed. temper's note is already a commit when the role starts, so the branch is never empty.

| What happens | Result |
|---|---|
| fails or crashes once | second try, same round |
| fails twice | NEEDS YOU, "Built so far: Nothing yet.", an answer or Ready goes on in the same round |
| asks the Architect | the answer is no design. The real design is later the Architect's round 2 |
| goes quiet | a look, as at any role |
| memory full | once a fresh session, then as for any role that isn't on a task |
| temper is killed | Blocked, then Ready goes on with the Investigator |

**7.** See "Types with a new field". `routeIn` and `Route` come in now, `routeStartedAt` with task 5.

**8. What else assumed the Architect first:** `turnAfter` (S4), the Architect's rules and keys (S2), the Engineer's rule about the design (S1). Fine as they are: `hasStepDone`, `take-up`, the first install, `stopAtProof`, `cutOff`, `piece-of-work`, the Reviewer, the Tech writer, QA, the Check and landing. The title gets `fix` from `conventional.ts` already.

**9. A comment on a finished pull request** starts the Tech lead, then the Engineer on the whole card, the Reviewer, and the rest, as on a Story. The Investigator doesn't run again. Tech lead, Engineer and Reviewer still get `Root cause found:`. After a rebase the root cause comes from the reports.

#### `core/types.ts`

```ts
export type RootCause = { cause: string; reproduce: string; evidence: readonly string[]; structure: 'yes' | 'no' };
// Stands on every round that plans, builds or reviews a bug.
export type RootCauseNote = { reason: 'root-cause-found'; to: Role; about: About } & RootCause;
```

`RetryNote` gets `| RootCauseNote`. `docsOnly` on the invocation waits for task 4.

#### `core/decisions/built-as.ts`

```ts
export type Route = 'team' | 'bug';
export function routeIn(events: readonly CardEvent[]): Route; // 'bug' when builtAsIn(events).type is 'bug'
```

`Ruling:` `'docs-only'` joins `Route` in task 4, so that no value stands here that nothing can reach.

#### `core/decisions/role-step.ts` (new)

Moved out of `next-step.ts` unchanged: `RoleStep`, `NoteForRound`, `NO_NOTE`, `MODEL_REASONS`, `FIRST_SESSION`, `cardStep`. All but `MODEL_REASONS` are exported.

- `RoleStep` gets `rootCause: RootCause | null; // null: not a bug, or not found yet`. `FIRST_SESSION` has `rootCause: null`.
- `MODEL_REASONS.investigator`: `a fix needs a proven cause`.
- `export function designStep(events: readonly CardEvent[]): RoleStep | null;` gives the Architect, or null once `hasDoneCardStep(events, 'architect')`.

In `models.ts`, `CardRole` and `ROLE_MODELS` get `investigator`: Sonnet.

Everybody imports `RoleStep` from its new file, and `next-step.ts` doesn't export it again.
- `lib`: `planning-files.ts`, `round.ts`, `order-role.ts`, `stops.ts`, `piece-of-work.ts`, `turn-after.ts`, `walk-the-reports.ts`, `story-changes.ts`.
- `test`: `team-next-step`, `team-gate-in-doubt`, `team-stops`, `team-questions`, `team-restored-place`, `team-comment-round`, `team-pieces`, `team-walk-the-chain`, `team-note-examples` (`.test.ts`), and `helpers/eval-history.ts`, `split-card.ts`, `follow-card.ts`.

#### `core/decisions/bug-steps.ts` (new)

```ts
export function rootCauseIn(events: readonly CardEvent[]): RootCause | null;
export function bugStep(events: readonly CardEvent[]): RoleStep | null; // null: the Tech lead and everyone after
```

- `rootCauseIn`: the newest of `roundsOf(events, 'investigator', 'card')` whose `fields.structure` is there. `evidence` goes through `itemsOf`, `structure` is `'yes'` or else `'no'`.
- `bugStep`: without a root cause, `cardStep(events, 'investigator', rootCauseNote)`. With `structure: 'yes'`, `designStep(events)`. Else null.
- `rootCauseNote(round)`: `{ from: 'watcher', to: 'investigator', about: { role: null, task: 'card', round }, reason: 'root-cause' }`.

#### `core/decisions/next-step.ts`

```ts
const beforePlan = routeIn(events) === 'bug' ? bugStep(events) : designStep(events);
if (beforePlan !== null) return beforePlan;
```

This takes the place of the first line of `stepWithoutQuestion`. `nextStep` puts `rootCause: rootCauseIn(events)` beside `builtAs`. A Story's order doesn't change.

#### `core/decisions/turn-after.ts` and `core/ticket/story-changes.ts`

`turnAfter` gives null when the step's note has the reason `root-cause`: its report names the next step. `turnAfterInWords` says for that step: `the Tech lead, or the Architect first when the structure must change`.

#### `round.ts` and `order-role.ts`

- `const TOLD_OF_ROOT_CAUSE: readonly Role[] = ['architect', 'tech-lead', 'engineer', 'reviewer'];`
- `rootCauseNotes(step): RootCauseNote[]`, built like `cardSplitNotes`, and first in `retryNotesFor`, before the card's split.
- `withoutSecrets` takes `rootCause` too (S3).

#### `core/retry-note.ts`

`case 'root-cause-found'` writes:

```
Root cause found:
from: investigator
to: tech-lead
about: tech-lead, the whole card, round 1
cause: <one line>
reproduce: <command — result, one line>
evidence:
- <one line each>
structure: no
```

```ts
// For the Architect and the Engineer, who are always told the root cause once it is found.
export function hasNoDesign({ cardType, retryNotes }: Pick<RoleContext, 'cardType' | 'retryNotes'>): boolean;
```

True for a bug with no root-cause note that says `structure: yes`. The Architect is never asked anything between such a cause and the design, so this is exactly "there is no design".

`Ruling:` the note says `from: investigator`, as the words are theirs.

#### `core/roles/architect.ts` and `core/roles/engineer.ts`

- `keys` of the Architect, after the look: `if (isAnswered(note) && hasNoDesign(context))` it gives `[ANSWER]`, and `NEW_CARD_KEY` too under the same condition as today. A `design` key is then refused as unknown, by the code that is there. The Architect's own design round has no note, so it keeps its keys.
- Two new examples, both with `cardType: 'bug'` and texts of their own, as `team-briefs.test.ts` wants exactly one example in each message: an answer to a question, and a decision with `mayMakeCard: true` that allows a file in words. A decision example with `mayMakeCard: false` would break the count of two there.
- `sentUpProblem`: `const inDesign = designFiles === null ? undefined : files.find(…)`.

`Ruling:` the Architect can't add a design to a Bug with `structure: no`, also not when the Tech lead asks. The answer in words is enough, as nothing is checked against a design.

#### `core/may-ask.ts`

```ts
export function mayAsk(role: Role, note: Note | null): readonly Party[];
```

The table stays as it is, no longer exported, as `COLLEAGUES`. An Investigator with the note `root-cause` gets `['architect', 'researcher', 'user']`.

#### `core/rules-beyond-keys.ts`

- **Investigator,** note `root-cause`, two paragraphs:
  1. `The Engineer runs your reproduce command after your session has ended. So it names no file that you added and none in $TMPDIR, which is deleted when you end. When no test in the repo shows the bug, give a short assertion that runs in one line. Leave no file of yours in the worktree.` (`$TMPDIR` in backticks.)
  2. `Ask the user in two cases: you can't make the bug happen, or the docs or the tests show that the behaviour is intended. Give one item for each thing you tried, with what it showed. Then ask one question as the last item, and say what would help.`
- **Architect,** when `isAnswered(note) && hasNoDesign(invocation)`, in place of the paragraph on the design's files and `answeringRule`: `This card has no design, and needs none for your answer. Answer in words, and name each file that may change.` The decision rule then says, in place of "When this card needs it, add it to the design, also when it is a readme or another doc": `Say in your answer whether this card may change it.` The rest of it stays.
- **Engineer,** `outsideDesignRule`, when `hasNoDesign(invocation)`, first: `This card has no design, so a file that no task of the plan names counts as outside it.`

The texts for a Story don't change. No rule may hold the words "Root cause found:", as `team-briefs.test.ts` takes them for a note prefix that doesn't exist.

`Ruling:` these stand in the rules and not in the brief, which has no room, and so that a quiet look never reads that it may ask the user. The three briefs stay as they are.

#### `core/decisions/choices.ts` and `stops.ts`

```ts
export function rootCauseChoices(asker: string): [Choice, ...Choice[]];
```

| | want | steps | then |
|---|---|---|---|
| A | `Help it find the bug` | `ANSWER_STEP` | `<asker> tries again with your answer.` |
| B | `Close the card, as it isn't a bug after all` | 1. `Move this card to Done` 2. `Close its draft pull request on GitHub, if there is one` | `temper builds nothing on this card.` |
| C | `FOR_LATER` | | |

`questionForUser` uses them when `handoff.role === 'investigator'`: only the root-cause job puts a question among the card's events. `LATER_TYPES` loses `bug`.

`Ruling:` the second step of B is new. temper doesn't close the pull request itself, as the README says that in Done it is the user's.

#### `core/ticket/built-so-far.ts` and `scripts/eval-shapes.ts`

- First item: `the root cause`, when `rootCauseIn(events) !== null`.
- `RETRY_NOTE_FIELDS['root-cause-found']`: `{ cause: isText, reproduce: isText, evidence: isFilledTextList, structure: isOneOf(['yes', 'no']) }`.

#### Order of work

1. `types.ts`, `models.ts`, `role-step.ts` with the moved imports: no change in behaviour.
2. `built-as.ts`, `bug-steps.ts`, `next-step.ts`, `turn-after.ts`, `story-changes.ts`, `built-so-far.ts`; `follow-card.ts`.
3. `retry-note.ts`, `round.ts`, `order-role.ts`, `eval-shapes.ts`.
4. `may-ask.ts`, `handoff-header.ts`, `rules.ts`, `rules-beyond-keys.ts`, `architect.ts`, `engineer.ts`.
5. `choices.ts`, `stops.ts` (a Bug is buildable), then the watcher tests.

#### Tests

`test/helpers/follow-card.ts`, `fieldsOf`: for the note `root-cause` it gives a cause, a command, one piece of evidence and `structure: 'no'`. `follow` checks a restart after every step by itself (`assertGoesOnTheSame`).

`test/team-bug-steps.test.ts` (new):
- the order of roles for `structure: no` and for `structure: yes`; the Investigator is on Sonnet, with that reason;
- `rootCauseIn`: null without events, and null for an Investigator's report that has `look`, or `path`;
- each round of the Architect, Tech lead, Engineer and Reviewer has the root cause, also a fix round after the Check and after a comment on the pull request; a Story's steps have null;
- a comment on a finished Bug starts the Tech lead, and no Investigator;
- a split Bug: the Tech lead of the second piece has it;
- the Investigator asks the user twice in one round, and each answer reaches it; then the Architect, whose answer is no design (`structure: yes` still brings the Architect);
- Review Focus 4: file sent up, the Architect decides, the Engineer goes on; a second file sent up asks the user;
- what comes after the Investigator isn't known (`turnAfter` is null), and the words for it.

`test/team-built-as.test.ts`: `routeIn` for a Bug, a Story and a Chore.
`test/team-walk-the-chain.test.ts`: a Bug without PROGRESS and a rebased one have the root cause and go on at the same step; the Investigator's report as the last one doesn't count.
`test/team-note.test.ts`: the note's exact text; it stands below the card's split and the decision in the file; a first round with it is no fix round and gives no `mayHaveOldTests`.
`test/team-round.test.mjs`: the four roles are told and no other; it comes first among the retry notes; a plan with any file is taken without a design.
`test/team-handoff-header.test.ts`: `mayAsk` for every role without a note, for the Investigator with `root-cause`, and `to: user` refused with `quiet-session` and with `investigate`.
`test/team-roles-build.test.ts`: a file sent up without a design is accepted; with a design that names it, it is still refused.
`test/team-roles-planning.test.ts`: on a Bug without a design, a decision with `design` and `files` is refused as unknown keys; with `structure: yes` it is taken.
`test/team-start-message.test.ts`: the new rules show on that job only; a quiet look has none of them, nor `to: user`; a Story's Architect and Engineer read what they read today.
`test/team-check-proof.test.ts`: a root cause whose command passed is refused (add it if the file doesn't have it yet).
`test/team-stops.test.ts`: the root-cause question with its three choices, `wayOnIn` is `answer`; a Bug can be built.
`test/team-built-so-far.test.ts`: `the root cause.` alone, and before `the design`.
`test/eval-scripts.test.ts`: the new retry note is accepted, and refused without its command.
The order of a role with a secret in the evidence, beside the existing test for `withoutSecrets`: the committed note has none (S3).

`test/watch-card-types.test.mjs`. The Investigator's session: `bash('node missing.js')`, `bash('git log --oneline -1')`, then `report(0, …)` with these two as `reproduce` and `evidence`.
- a Bug from Ready to In Review with `structure: no`: no Architect, title `fix(KAN-1): …`, and the Check's clearing doesn't take the root cause out of a later note;
- temper is killed while the Investigator works: Blocked, Ready, and the Investigator goes on;
- it asks the user, temper restarts, the answer comes, and the same round goes on, once;
- it asks the user, the card goes to Done: no role starts, also after a restart. Then the draft is closed, and the card stays in Done;
- it asks the user, Backlog, then Ready without an answer: the Investigator goes on.

#### Types with a new field, and who builds them by hand

| Type | By hand in |
|---|---|
| `RoleStep.rootCause` | `team-stops.test.ts:101`, `stepOf`. All others come from `nextStep` or spread such a step |
| `RetryNote`, a new kind | `retry-note.ts` (switch), `scripts/eval-shapes.ts:97` (record) |
| `CardRole`, a new role | the two records in `models.ts` and `role-step.ts` |
| `MAY_ASK` gone | the three test files in question 5 |

Also change: `team-stops.test.ts:795` and `904` and `team-claim.test.mjs:33` have a Bug as a card that can't be built, and so does task 2's `team-restored-card.test.mjs` (`type:bug` gives `cannot`): use `type:spike` there. `team-stops.test.ts:917`, a Bug inside an Epic, stays.

## Task 4: a docs-only Chore is built by the Tech writer

### Serious findings

**S1. The user's answer to "failed twice" changes nothing, and the card asks the same again for ever.**
The Check blocks twice. A route that asks the user where `whatNow` says `'decide'` works the first time. The user answers. `streakOf` resets only when its own rule says `'ask-user'`, and that still says `'decide'`. So the count stays 2 and the card asks again at once. A move to Ready does the same. If `'decide'` is passed on instead, `whomTheCheckAsks` throws, as the report has no `ask`.
*Correction:* the streak knows whether anyone decides: `hasDecider`, false on a docs-only chore. `whatNowWithoutUser` then says `'ask-user'`. All rules for answer and Ready follow by themselves.

**S2. A Tech writer who finds in round 1 that code is needed can't write any valid report.**
`docs` is required. `docs: none` is refused in round 1 by the plan, and a list needs a changed file. So the blocking finding, which is what asks the user about code, is refused twice, and the card stops as "had two tries".
*Correction:* `docs: none` is allowed beside a blocking finding.

**S3. "Refused in the first round" lets an empty pull request through in round 2 (Review Focus 5).**
Round 1 has a blocking finding and no text. The user answers "keep it docs-only". Round 2 says `docs: none`, which is allowed. The branch has no change, and the Check and landing follow. A rule by the reason of the note is wrong too: when round 1 did write the readme, `docs: none` after "leave the help text" is right.
*Correction:* refuse while no accepted round of the Tech writer has written a doc. That is a new fact, `mustChangeDocs`, worked out from the events.

**S4. The Tech writer's fix after a blocking Check is refused twice.**
The note lists `K1`. temper then requires `previous:` with K1. "K1 still" must also stand under findings, where only `W` ids are allowed. With "K1 fixed" it passes, but a Tech writer who can't fix it has no honest report. An Engineer never met this, as it has no findings.
*Correction:* a role answers only the findings with its own prefix. The Check answers K1 in its own next round, as today.

**S5. After PROGRESS is lost, or a finished pull request is rebased, a docs-only card can't go on at all.**
Reports: Tech writer, clean Check, Tech writer after red CI. The third isn't "next", as a landing isn't in the branch. `withNewestCodeReviewed` looks for an Engineer, finds none, and says "no step that built any of it can be proven". The card is left to the user, though a Story goes on here. The same happens after a rebase and a comment, which task 5 needs.
*Correction:* it looks for the newest round of whoever builds the card: `builderIn(events)`.

**S6. The Check may ask the Tech lead, and the Tech writer the Architect.**
A Tech lead who answers may write a plan, and an Architect a design. The card then has a plan that nobody builds, or design files. Story 16 says that these two roles work alone.
*Correction:* on a docs-only chore `mayAsk` leaves out both. The Architect's look at a lost place stays, as that is temper's own question.

**S7. The pull request's review record is empty.**
`review-record.ts:18` lists only Engineers under "What each task did:". For a docs-only chore the heading stands there with nothing below it, on the card and in the pull request.
*Correction:* the same `builderIn(events)`.

**S8. The Check and the Tech writer are told to do things that can't be done.**
The Check's brief says to judge the design and the plan, and to name who decides. An `ask:` is then refused as an unknown key, and "The plan is at …" names a file that isn't there. It could well block for the missing plan. The Tech writer reads that its findings go to an Engineer, and that it must ask when over 40% of a page changes.
*Correction:* rules of their own on this route (section 4).

**S9. The choices as planned break two tests of the list of stops.**
"Remove the label" matches `/remov/`, and no choice has a move to Ready.
*Correction:* the two assertions change, not the user's wording (section 4).

### Minor findings

- A conflict in a code file can only happen when somebody else pushed code to the branch. Whatever the Tech writer commits there is refused. A rule tells it to take the merge back and give a blocking finding, so the user is asked. No step of its own is needed.
- A conflict and then a failed gate count as two failures of `landing` in a row, so the user is asked. The rule is the same as for a Story.
- After red CI and `docs: none`, main is merged and the Check runs once more. That costs one session, and it takes up a repair on main. Leave it.
- When the Tech writer answers a blocking Check with a finding of its own, the round after the user's answer has W1 in its note, and not K1. The Check still has K1 in its next note.
- A draft pull request with only temper's notes can be open while the Tech writer's first question waits, as for every role that asks first. It is never marked ready.
- STATUS would say "the code is finished, and the docs only describe it" and "every task has already been reviewed" as reasons for the model. Corrected below.
- `bestExample` would compare the Check's keys with examples that have `ask`. In a repo without gates it then shows an example with gates. Corrected below.
- The test "a commit that touches `package.json` is refused" can't be seen failing: the rule and a test exist (`team-roles-build.test.ts:510`). Drop it.
- `examples/` counts as docs, so a code file there may change. That is today's rule.
- Until task 5, choice A doesn't bring in the team when the label is off, and a comment on a finished docs-only pull request is not read. Until task 6, the title says `refactor`, and a repo without a QA file is refused. All of it is in the same pull request.

### The corrected design

#### The questions of the brief

**1. A round of the Tech writer after something failed**

| What failed | Note for the Tech writer | Judge |
|---|---|---|
| the Check blocks | `check-blocking`, from the Check, with its findings | `check` |
| landing's gates | `land-failed` | `landing` |
| red CI | `ci-failed`, with checks and log | `landing` |
| main conflicts, before the Check or later | `conflict`, with the files | `landing` |
| its own blocking finding, once the user has spoken | `docs-blocking`, with W1 | none: the user is asked at once |

The round number goes on counting.

**2. The second failure in a row of the same judge**

| Events | Next |
|---|---|
| fails | the Tech writer |
| fails, fix, fails | the user |
| … then Ready without an answer | the Tech writer, once |
| … and it fails again | the user, with all three failures |
| … then `Answer:` instead | the Tech writer; the count starts at 1 |
| … fails after that answer | the Tech writer |
| … and fails once more | the user |
| the Check blocks, fix, the Check passes, a landing fails, fix, the Check blocks | the Tech writer |
| failure 1, the Tech writer asks and gets an answer, failure 2 | the Tech writer: every answer starts the count again, as on a Story |

After its own blocking finding, both an answer and a move to Ready start the Tech writer once more. If it finds the same again, the user is asked again.

**3. `docs: none`** needs no commit but its report, which is always a commit. So the branch moves on, and CI runs again after the next push. Then: merge main, clear, the Check, landing. If CI is red again, that is the second failure, and the user is asked.

**4. A conflict in a code file:** see the first minor finding and the rule below.

**5. Quiet, full, limits:** as in section 1. Nothing to build but `docsOnly` on the look's invocation.

**6. temper ends at each step**

| temper ends while | After the restart |
|---|---|
| the Tech writer works, any round | Blocked. Ready: the same round goes on |
| main is merged or `.scratch/` cleared, before PROGRESS has it | the step is done again; both are safe to repeat |
| the Check works | Blocked. Ready: the same round of the Check |
| the card is Blocked with either question | `wayOnIn` finds `ANSWER_STEP`; an answer and Ready both work |
| it lands, or waits for CI | as on a Story; the failure is an event in PROGRESS |
| PROGRESS is lost, label still on | `eventsAtStart` gives the route, then the reports. With S5, the newest round of the Tech writer counts, then main and the Check |
| PROGRESS is lost, label off | the reports don't fit a team's route, so the card is left to the user. Task 5 may improve that |

#### `core/types.ts`

- `HandoffFacts` gets `docsOnly: boolean;` beside `cardType`, and `mustChangeDocs: boolean; // a docs-only chore on which no doc has changed yet`.
- `RoleContext` and `Invocation` take `'docsOnly'` into their `Pick`.

#### `core/decisions/built-as.ts`

```ts
export type Route = 'team' | 'bug' | 'docs-only';
export function routeIn(events: readonly CardEvent[]): Route; // docsOnly first, then the bug
// Whose work the pull request shows.
export function builderIn(events: readonly CardEvent[]): 'engineer' | 'tech-writer';
```

#### `core/decisions/docs-only-steps.ts` (new)

```ts
export function mustChangeDocs(events: readonly CardEvent[]): boolean;
// Null: the Tech writer is done, and temper's own steps, the Check and landing come next.
export function docsOnlyStep(events: readonly CardEvent[]): RoleStep | AskUser | null;
```

- `mustChangeDocs`: the route is `docs-only`, and no round of the Tech writer on the card has a list under `docs` (`Array.isArray(fields.docs)`).
- `docsOnlyStep`, in this order:
  1. No round of the Tech writer: `cardStep(events, 'tech-writer', NO_NOTE)`.
  2. `lastFailureToFix(events, 'card')` is later than that round: with `judge = judgeOf(failure.event)`, `whatNow` gives `'ask-user'`: `{ kind: 'ask-user', what: whatFailedAgain(streak), tried: whatWasTriedIn(streak), needsCode: false }`. Else the Tech writer with `fixNote(failure.event, 'tech-writer', round)`.
  3. The round itself has a blocking finding. Since it, there is a `user-answered` or a `retried`: the Tech writer with `ownFindingsNote(last, round)`. Else `{ kind: 'ask-user', what: 'The Tech writer needs a change in code, and this card is docs-only', tried: whatWasTriedIn(streakOf(events, 'tech-writer', 'card')), needsCode: true }`.
  4. Null.

`Ruling:` it gives null and not the last steps itself, unlike the contract in the plan (`: Step`). `checkStep` and `landStep` then stay where they are, and no file imports in a circle.

#### `core/decisions/step-notes.ts`

- `export type AskUser = { kind: 'ask-user'; what: string; tried: readonly [Tried, ...Tried[]]; needsCode: boolean };` It stands here, beside `Tried`, so that both files can import it.
- `engineerNote(failed, round)` becomes `fixNote(failed: FailedWork, to: 'engineer' | 'tech-writer', round: number): Note`; `landingNote` gets `to` as well.
- `whatFailedAgain`: ", the last time after a decision" only when `streak.decision !== null`.

#### `core/decisions/history.ts`

`lastFailureForEngineer` becomes `lastFailureToFix`, and `isFailureForEngineer` becomes `isFailureToFix`. No change in what they do.

#### `core/decisions/loops.ts`

- `Streak` gets `hasDecider: boolean; // false on a docs-only chore, where the user is asked instead`. `streakOf` sets it from `routeIn(events) !== 'docs-only'`.
- The last line of `whatNowWithoutUser`: with too many failures, `streak.hasDecider ? 'decide' : 'ask-user'`.
- `hasSince` is exported.

#### `core/decisions/next-step.ts`

- `Step` has `AskUser` in place of its own `ask-user` line. The one that `stepAfterFailure` makes gets `needsCode: false`.
- The first line of `stepWithoutQuestion`: `if (routeIn(events) === 'docs-only') return stepOfDocsOnly(events);`

```ts
const WHY_ONLY_TEXT = 'the card changes only text';

function stepOfDocsOnly(events: Events): Step {
  const step = docsOnlyStep(events) ?? mergeStep(events) ?? checkStep(events) ?? landStep(events);
  return step.kind === 'run' ? { ...step, reason: WHY_ONLY_TEXT } : step;
}
// mergeStep: null when isBaseMergedAfter(events, lastChangeAt(events)), else { kind: 'merge-base' }
```

#### `core/decisions/walk-the-chain.ts` and `core/ticket/review-record.ts`

Both use `builderIn(events)` where they have `'engineer'` now (lines 241 and 19).

#### `core/decisions/choices.ts` and `stops.ts`

```ts
export const CODE_NEEDED_CHOICES: Choices;
```

| | want | steps | then |
|---|---|---|---|
| A | `Let the whole team build it` | 1. ``Remove the label `docs-only` `` 2. `ANSWER_STEP` | `the whole team builds the card with your answer, starting with the Architect.` |
| B | `Keep it docs-only, and say what the text should say` | `ANSWER_STEP` | `the Tech writer goes on with your answer.` |
| C | `FOR_LATER` | | |

- `whatWasTried({ what, tried, needsCode }, branch)`: with `needsCode`, `{ happened, wayOn: WAY_ON.fixFailedAfterDecision, choices: CODE_NEEDED_CHOICES }`. Else as today.
- `typeProblem` loses its line about `docsOnly`.

`Ruling:` a move to Ready also starts the Tech writer, and isn't listed, as with the root cause of a Bug.
`Ruling:` "failed twice" keeps the usual choices, with "Answer" first. Its text already says what was tried.

#### `core/note.ts`, `core/done-handoff.ts`, `core/rules.ts`

```ts
// A role answers only its own findings: a Tech writer who fixes what the Check found answers none.
export function idsToAnswer(note: Note | null, prefix: RoleSpec['findingPrefix']): string[];
```

It keeps the ids that start with the prefix, and gives none for a prefix of null. It takes the place of `findingIdsOf` in `readDoneHandoff`, `handoffKeyRules` and `findingsSection`. The Engineer keeps `findingIdsOf`.

In `bestExample`, an example's keys are compared as if in this session: `handoffKeyRules(spec, { ...facts, docsOnly: invocation.docsOnly })`.

#### `core/may-ask.ts`, `core/handoff-header.ts`, `core/rules.ts`

```ts
export function mayAsk(role: Role, { note, docsOnly }: Pick<RoleContext, 'note' | 'docsOnly'>): readonly Party[];
```

With `docsOnly`, the Architect and the Tech lead are left out. Tech writer: Researcher and user. Check: Researcher. Callers pass `facts` and `invocation`.

#### `core/card-files.ts`

`cardFilesSection({ role, slug, docsOnly }: Pick<Invocation, 'role' | 'slug' | 'docsOnly'>)`: with `docsOnly` nothing to read is named. What a role writes stays, as a Researcher needs its path.

#### `core/roles/tech-writer.ts`

- `validate` also takes `findings` and `mustChangeDocs`. `docs: none` without a blocking finding, while `mustChangeDocs`, is refused: `docs: this card asks for a change in the docs, and none is made yet. Make it, or ask the user`. This check comes before the others on `none`.
- One new example, last, so that the numbers the tests use stay: `cardType: 'chore'`, `docsOnly: true`, `mustChangeDocs: true`, `designFiles: null`, changed and committed `README.md`, round 1, no findings: `summary: Corrected the install steps in the README.`

#### `core/roles/check.ts`

`keysFor({ gates, docsOnly })` leaves out `askWhen(…)` with `docsOnly`.

#### `core/rules-beyond-keys.ts` (328 lines now)

**Tech writer, with `docsOnly`,** these paragraphs in place of `changesAskedForRule` and "With nothing to change":
1. `This card is a docs-only chore, and you alone build it. The card itself asks for the change, so meet each of its criteria, and change as much of a page as that takes: the limit of 40% does not hold here. There is no design, Architect, Engineer or QA. Where your brief names one of them, ask the user, or leave it out.`
2. `Only docs may change. When a criterion, or what your note lists, needs a change in code, give one blocking finding for it: temper then asks the user. Give no blocking finding for anything else.`
3. `While this card has changed no doc, "docs: none — <why>" is accepted only beside a blocking finding. When you find nothing to change, ask the user, and say what you looked at. Once a doc has changed, it is right for a round that needs no change, such as red CI that no doc caused, and then there is no commit.` (built with `NO_DOCS.shape`)
4. Only when the note is a conflict: the sentence on `git merge origin/<base>` that the Engineer has, then `When a file that is not a doc conflicts, take the merge back with git merge --abort, and give a blocking finding that names the file.` (command in backticks). Take that first sentence out of `conflictRule` as `mergeRule(base)`, so that both use it. The Engineer's text stays the same.

**Check, with `docsOnly`,** first, and without `changesAskedForRule`:
`This card is a docs-only chore: the Tech writer built it alone. It has no design, plan, Engineer, Reviewer or QA, so leave out what your brief and your check skill say about them, and never block because one is missing. Judge the gates, whether each criterion is met, whether the text is true for the code as it is, and whether anything but docs changed. The Tech writer fixes what you block, and nobody decides, so name nobody.`

No rule may hold a note's first words followed by a colon, such as "CI failed … :" (`team-briefs.test.ts`).

`Ruling:` the briefs stay as they are. The Check's has no room, and the rules show only on this route. The plan puts it in the brief.
`Ruling:` task 5 gives the Tech writer and the Check their own rule on comments. The one they have names the Tech lead.

#### `round.ts`, `round-result.ts`, `session-result.ts`, `quiet-look.ts`

- `invocationFor`: `docsOnly: step.builtAs.docsOnly`. The look's invocation copies it from the watched one.
- `RoundFacts` gets `mustChangeDocs: boolean`. `factsOf`: `mustChangeDocs(events)`. `resultOfLook`: `false`.

#### `scripts/eval-case.ts` and the evals

- `INVOCATION_CHECKS.docsOnly`: `true` or `false`. `handoffFacts` passes it on, with `mustChangeDocs: docsOnly && round === 1`.
- `"docsOnly": false` after `cardType` in all 44 `evals/*/invocation.json`.
- `node scripts/eval-prompts.ts` must be run. It writes `prompt.md` and `scaffold.sh` of each case. **No generated file may change:** all cases have `docsOnly` false, and no brief changes. A difference means that a text for a Story changed, which is a mistake. Then `test/evals-layout.test.ts`.

#### Order of work

1. `types.ts`, `built-as.ts`, `round.ts`, `quiet-look.ts`, `example-facts.ts`, `eval-case.ts`, the 44 JSON files, the hand-built invocations in tests. No change in behaviour.
2. `history.ts` (names), `step-notes.ts`, `loops.ts`, `docs-only-steps.ts`, `next-step.ts`.
3. `walk-the-chain.ts`, `review-record.ts`.
4. `note.ts`, `done-handoff.ts`, `may-ask.ts`, `handoff-header.ts`, `card-files.ts`, `roles/tech-writer.ts`, `roles/check.ts`, `rules.ts`, `rules-beyond-keys.ts`, `round-result.ts`, `session-result.ts`. Then `eval-prompts.ts`.
5. `choices.ts`, `stops.ts` (buildable), the watcher tests.

#### Tests

`test/helpers/follow-card.ts`: `export const DOCS_ONLY: BuiltAsEvent`. `follow` checks a restart after every step by itself, and needs no plan here.

`test/team-docs-only-steps.test.ts` (new):
- the order: `tech-writer card r1`, `merge-base`, `clear-scratch`, `check card r1`, `land`; both roles have the reason `the card changes only text`;
- the Check blocks once: the Tech writer r2 with the note `check-blocking` and K1, then main, clearing and the Check r2 with its own note;
- red CI, failed gates and a conflict each start the Tech writer, with a note addressed to it;
- the table in question 2, a case for each row (S1), for the Check and for landing;
- the text after two failures doesn't speak of a decision;
- a blocking finding of the Tech writer asks at once, with `needsCode: true`; after an answer and after Ready it goes on with W1; the same finding again asks again;
- the Tech writer asks the user in round 1, and goes on in round 1 with the answer;
- a full memory and Claude's limit in round 2 go on in round 2;
- a lost place: the Architect looks, then the Tech writer goes on;
- others commit while the card is stopped after the Check: main and the Check again;
- `mustChangeDocs`: true at the start and after a round with only a finding; false after a round with a list, and on a Story.

`test/team-built-as.test.ts`: `routeIn` for a docs-only chore; the newest of two events counts; `builderIn` for both.
`test/team-loops.test.ts`: no new cases. The existing ones hold a Story.
`test/team-walk-the-chain.test.ts` (S5):
- without PROGRESS, a docs-only card with a Tech writer's round after red CI goes on with main and the Check;
- the same for a rebased one.

`test/team-review-record.test.ts`: a docs-only chore lists the Tech writer's rounds; a Story doesn't.
`test/team-roles-build.test.ts`:
- `docs: none` is refused with that text while `mustChangeDocs`, and accepted beside a blocking finding, and once a doc has changed;
- after a Check's note, a report without `previous` is accepted, and one with K1 is refused as an unknown key (S4);
- after its own note, W1 must still be answered.

`test/team-roles-verify.test.ts`: on a docs-only chore a blocking Check without `ask` is accepted and one with it is refused; on a Story it is still required.
`test/team-handoff-header.test.ts`: `mayAsk` for the Tech writer, the Check and a quiet look with `docsOnly`; the table for a Story stays.
`test/team-start-message.test.ts`:
- the Tech writer and the Check on a docs-only chore have the new rules, no path of a design or a plan, and only the colleagues above;
- the conflict rule shows only with that note;
- a Story's texts for both have none of it;
- the Check in a repo without gates sees the example without gates.

`test/team-note-examples.test.ts`: a docs-only card joins `CARDS`' steps. `EVERY_NOTE` gets the Tech writer with `check-blocking`, `ci-failed`, `conflict` and `land-failed`.
`test/team-round.test.mjs`: the order has `docsOnly`, also in a second try; a Story's has false.
`test/eval-scripts.test.ts`: a case without `docsOnly` is refused.
`test/team-stops.test.ts`: see below, and the three choices word for word.

`test/watch-docs-only.test.mjs` (new). `cardOfType(type, work, labels = [])` in `typed-cards.mjs` passes the labels on. The Tech writer's session: write `README.md`, commit it, `report(3)`.
- from Ready to In Review with only `tech-writer card` and `check card`; PROGRESS has `builds it as a docs-only chore`; only `README.md` differs from main;
- the Check blocks once: Tech writer, Check, Tech writer, Check, In Review;
- the Check blocks twice: Blocked; temper restarts; `Answer:`; the Tech writer goes on, once;
- the Tech writer needs code: Blocked with choices A to C;
- temper is killed while the Check works: Blocked, Ready, and the Check goes on without a new round of the Tech writer.

Not in the watcher: `docs: none`, as `team-roles-build` proves it, and landing, as its way back to the team is the same for every route.

#### Existing tests that change

| Test | Change |
|---|---|
| `team-stops.test.ts:826`, `typeProblem` | the row with `docs-only` goes; the Epic, the Spike and no type stay |
| `team-stops.test.ts:952-956`, "a Chore with docs-only cannot be built yet" | goes. It joins the list "in Ready that stands alone can be built", which then takes labels |
| `team-stops.test.ts:973`, inside an Epic | stays |
| `team-claim.test.mjs:34-35` | the row goes; the Spike above it is the card that can't be built |
| `team-stops.test.ts:417`, `ASKED`; `team-needs-you.test.ts:108` | `needsCode: false` |
| `team-next-step.test.ts:935`, `1021` | `needsCode: false` in the expected step |
| `EVERY_STOP.whatWasTried` | a second one, `{ ...ASKED, needsCode: true }`; `questionForUser` gets the root cause's too |
| `EVERY_STOP`, the test on the way on | `ready` needs a choice with a move to Ready; `answer` needs one with `ANSWER_STEP`; the other two have neither |
| "no NEEDS YOU advises deleting anything" | the pattern leaves out "Remove the label": `remov(?!e the label)` |
| `team-handoff-header.test.ts:232,260,267`, `team-handoff.test.ts:75,123`, `team-questions.test.ts:1048` | the new second parameter of `mayAsk` |
| `team-briefs.test.ts:42-56,69` | `docsOnly` in the invocation; the finding's id gets the role's own prefix in place of `X` |
| `team-round.test.mjs:244` | `docsOnly: false` |
| By hand, for the type: `eval-scripts.test.ts:17`, `team-note-examples.test.ts:85`, `team-question-and-answer.test.ts:33`, `team-start-message.test.ts:33`, `helpers/role-rig.mjs:87` | `docsOnly`, and `mustChangeDocs` in the rig's facts where they are written out |

#### For tasks 5 and 6

- Task 5: `mustChangeDocs`, `builderIn` and `hasDecider` all follow the newest `built-as`, so they change by themselves when the label comes off. `docsOnlyStep` gets the step on comments before its point 2. Then `builderIn` says `engineer` while only the Tech writer has built, so `withNewestCodeReviewed` has to be settled there.
- Task 6: `CODE_NEEDED_CHOICES` and the clash of labels both say "Remove the label `docs-only`"; the test's pattern allows both.


## Task 5: comments on a docs-only pull request, and taking the label off

### Serious findings

**S1. The answer reaches nobody: the card stops with an error at each try (Review Focus 1).**
Tech writer asks, label off, answer. `built-as` leaves the question open, so the answer closes it and names the Tech writer, but the next step is the Architect's. Probed: it throws. *Correction:* in `questions.ts`, `built-as` does what `piece-dropped` does: nobody waits, nobody goes on, no questions counted.

**S2. Results of docs-only time steer the team.**
Probed: the docs are never written again after the Engineer; an old blocking Check or old red CI starts an Engineer's round, which has nothing to commit and is refused twice; a first new failure counts as the second. *Correction:* section 4, "What counts", function by function.

**S3. The answer goes to the Tech writer although the label is off.**
A poll reads the list (label on). The user takes the label off, then answers. The same poll reads the comments, moves the card and claims it with the labels from the list. The card goes on as docs-only, and the user has done exactly what the card said. *Correction:* for a card built as docs-only, the claim reads the card again **after** the comments. A Story keeps `columnOf`.

**S4. A comment that needs code has no honest answer, and the Tech lead's reply to it is lost.**
`comments:` has only change, no change and unclear. "No change" is false, and "unclear" tells the person to write a new comment, which nobody reads while the card is Blocked. Whatever it says, the comment counts as answered. When the label comes off, the team never hears of it; and if it did, its reply would have the same mark as the Tech writer's and never be posted. *Correction:* a report with a blocking finding answers no comment: `comments` is then left out, nothing is replied but "the team has stopped", and all comments of the set are read again after the user's word, by the Tech writer or by the Tech lead.

**S5. The Engineer must make a change that is there already, and the card is Blocked for nothing.**
Two ways: (a) the Tech writer answered a comment with `change` and made it, then the label comes off: `changesToMake` takes that report for the Tech lead's and sends the Engineer. (b) The label is off on a finished card and somebody comments: the Architect and the Tech lead plan the change, the tasks make it, and then the Tech lead's `change` starts one more Engineer's round. `commit` is required there, so it is refused twice. *Correction:* only a report of the Tech lead asks the Engineer for changes, and only on comments from after the start of the route. Older ones are part of the plan (S6).

**S6. The Architect gets "yes, do that" and not what it is about.**
The question is closed (S1), and a blocking finding or two failed Checks never were a question. After Ready without an answer there is no note at all. The card's own text is often met by then ("correct the install steps"), so the Architect designs nothing, or work that is done. *Correction:* a note for the Architect and the Tech lead that says what happened and lists what was open: the question, the failure, the comments. It is worked out from the events, so it is there after a restart too.

**S7. After a rebase or a lost PROGRESS, a card that was docs-only first is left to the user, with all of the team's work on it.**
Probed, see section 1. The labels say "Chore", and the first report is the Tech writer's. *Correction:* the reports tell both things: a first report by the Tech writer means docs-only, and an Architect's design after it means that the label came off there.

**S8. `builderIn(events)` finds no builder once the label is off, and `built-as` is dropped.**
Then a walk that breaks in the Architect's or Tech lead's step refuses the card, or (with the Tech writer as builder) forgets that the label came off. A third trap: if the Tech writer's round is stretched to the tip and the branch has an Engineer's code, no Reviewer ever sees that code. *Correction:* the builder is asked at the place of each round; `built-as` is kept; with code in the branch that no Tech writer may write, the card is refused as today.

**S9. A repo without a QA file is noticed only after everything is built.**
Nothing reads the settings when a held card goes on. The next look is `merge-base`, after all tasks and the docs. Going through `checked-out` with `isMainNewer` would look earlier, but merges main first, and a conflict there Blocks the card and leaves it to the user, though the Engineer could solve it. *Correction:* `takeUp` reads the settings for a card that has left docs-only, right after `takeFromGithub`.

### Minor findings

- With `built-as` as the last event of a finished card, `whatStarts` gives "fix" for a comment, and PROGRESS says "temper has claimed the card". Both corrected below.
- `turnAfter` passes a Tech writer's round on comments without `comments`, so STATUS would name the Tech writer as next again. Corrected below.
- Between "back to the team" and the claim, STATUS can name the Tech writer as next although the label is off. The claim puts it right. Leave it.
- Red CI and new comments together: with the comments first, the failure counts as handled by a round that never saw it. Corrected by the order of steps.
- A comment that needs no change still costs a merge, a Check and a landing, as every Tech writer's round counts as a change (task 4 left that).
- A question ends no round, so the Tech writer's next round in team time can have the same number. The session id in the file's name still differs, so nothing is written twice. A memory that was full in the old one means "carry on" in place of a fresh session. Leave it.
- What the Tech writer answered with "change" isn't named to QA and the Check of team time: their rule speaks of the Tech lead's reports. Leave it: it only matters when a comment contradicts a criterion.
- An unclear comment from docs-only time comes to the Tech lead, whose rule looks for its own earlier question. It sees the comment itself.
- "Built so far" names the docs of docs-only time. They are on the branch, so it is true.
- The local files of the Tech writer's paused session stay on the machine when the label comes off. A few files; leave it.
- The label is taken off while a role works: nothing happens until the card stops or comes back. A card that then ends clean lands as docs-only.
- After a walk that dropped the event, the claim adds it again while the label is off. With the label put back meanwhile, the card is docs-only again. Rare; leave it.

### The corrected design

#### The questions of the brief

**1. When the label is read.** Only in `claimStopped` and `claimFinished`, after the comments and as the last request, and only for a card whose newest `built-as` is docs-only.

| At the claim | Result |
|---|---|
| label off, with an answer, Ready, a comment, red CI, or after temper was restarted | `built-as` chore, then the user's word. The whole team starts |
| taken off and put back before the claim | docs-only goes on |
| put back after the claim | nothing changes, as no event goes that way |
| off, and `type:` changed too | a Chore: only the label `docs-only` counts |
| on, and `type:` changed | docs-only goes on |
| Kaneo fails | still held, the next poll tries again |

**2. When temper ends.**

| temper ends | What the next one does |
|---|---|
| the label is off, no answer yet | PROGRESS says docs-only and stopped. It waits; the answer brings the card to the claim, which reads the label |
| after the move to In Progress, before PROGRESS has the event | the same: `blockUnlessHeldToGoOn` holds the card, the answer still counts as new, the claim reads the label |
| PROGRESS has the event, the Architect hasn't started | Blocked as cut off; Ready; the Architect starts with the answer and the new note |
| Kaneo takes that PROGRESS and loses the reply | the event is in `build.progress` once, and `takeUp` writes the same text again |
| PROGRESS lost, label still on | as in task 4 |
| PROGRESS lost, label off, nothing recorded | the first report says docs-only. The Architect looks at the lost place, then designs, with the answer |
| PROGRESS lost, the team at work | docs-only up to the Architect's design, then the team's steps |

**3. What counts.** `ofThisRoute` gives null for a place before the route started.

| Function | Change |
|---|---|
| `docsStep`: the docs written | bound |
| `fixOrReviewStep`: `lastFailureToFix` | bound |
| `checkStep`: `doubt` and `checked`, with the note of old findings | bound |
| `streakOf`: failures in a row, and the decisions that come from them | failures only from after the start |
| `newestSet`, `commentsToRead` | **not** bound: comments that nobody answered stay open |
| `changesToMake` | S5 |
| `reviewRecord` | only rounds of this route, so no minor finding that nobody answers any more |
| `qaStep`, `landStep`, `isBaseMergedAfter`, `lastChangeAt`, `isScratchClearedForCheck` | no change: the new round of the Tech writer is always later |
| `hasDoneCardStep`, `taskStep`, `roundsToReview`, `pieces.ts`, `startedTasks` | no change: these roles have no round in docs-only time (an Architect's look is an `answered`) |
| `nextRoundNumber` | no change: it goes on counting |
| `mustChangeDocs`, `builderIn`, `hasDecider`, `mayAsk` (task 4) | no change: they follow the newest event |

**4. The QA file.** Task 5 gets the look in `take-up.ts` and its test. The parameter `needsQa` stays in task 6. Until then the QA file is required for every card, so the look is used and can be tested: the file is taken off main while the card is Blocked. Nothing is unused, and there is no gap, as both are in one pull request. Task 6 then adds the parameter at **all four** calls:

| Call | `needsQa` |
|---|---|
| `claim.ts`, `repoFactsOrProblem` | false when `builtAs(card)?.docsOnly` |
| `build-phases.ts`, `settingsOnMain` | `routeIn(build.progress.events) !== 'docs-only'` |
| `proven-branch.ts` | the same, with `walk.progress.events` |
| `take-up.ts` (from task 5) | true |

Task 6 adds two tests: a docs-only card is built in a repo that never had a QA file; its label comes off there and it is Blocked before the Architect.

After that stop, the event and the answer are in PROGRESS. Ready reads the settings again, and with the file there the Architect starts with the answer.

#### `core/decisions/built-as.ts`

```ts
export const LEFT_DOCS_ONLY: BuiltAsEvent = { kind: 'built-as', type: 'chore', docsOnly: false };
export function routeStartedAt(events: readonly CardEvent[]): number; // of the newest built-as; -1 without one
export function hasLeftDocsOnly(events: readonly CardEvent[]): boolean; // routeStartedAt(events) > 0
// Null for what happened before the user took `docs-only` off.
export function ofThisRoute<T extends { at: number }>(events: readonly CardEvent[], placed: T | null): T | null;
```

A first `built-as` is always the first event, so `> 0` means a second one.

#### `stopped-cards.ts`, `claim.ts`, `card-build.ts`

```ts
// stopped-cards.ts. Before the look at a lost place, as withoutLook gives it.
export function takenOffDocsOnly({ plan, events }: Progress, labels: readonly string[]): Progress;
```
- Unchanged when `builtAsIn(events).docsOnly` is false or the labels have `LABEL.docsOnly`. Else `[...said, LEFT_DOCS_ONLY, ...look]`.
- `Ruling:` it takes a `Progress` and not a `StoppedCard` as in the plan, so that a finished card can use it too.

```ts
// claim.ts, in place of isStillInProgress. Null when the user has moved the card since the board was read.
async function progressToClaim(ctx: Ctx, card: Card, progress: Progress): Promise<Progress | null> {
  if (!builtAsIn(progress.events).docsOnly) {
    return (await ctx.board.columnOf(card.id)) === COLUMN.inProgress ? progress : null;
  }
  // After the answers were read, as the user takes the label off before they answer.
  const now = await ctx.board.findCard(card.id);
  return now?.column === COLUMN.inProgress ? takenOffDocsOnly(progress, now.labels) : null;
}
```
- `claimStopped`: `heldBuild(…, goOnWith({ ...stopped, progress }, answers))`. With the question gone, `hasUntoldQuestion` is false, so Ready without an answer works.
- `claimFinished`: `fixBuild(o, m, ctx, card, finished, progress)`. `fixBuild` goes on from `progressToGoOn({ ...finished, progress })` and keeps `whatStarts(finished)`, so that a comment stays a "change". The held `FinishedCard` is never changed: `takeUp` can fail and be done again.

#### `take-up.ts`

In `startAgain`, after the block on `taken` and before anything is written:

```ts
const settings = hasLeftDocsOnly(build.progress.events) ? readRepoSettings(ctx.host, ctx.main) : null;
if (settings !== null && 'refused' in settings) {
  return blocked(stopped(withDetails('The repo is not ready for temper', [settings.refused]), branch));
}
```
If lint counts too many, it goes into a helper that gives `NeedsYou | null`.

#### `core/decisions/questions.ts`

`case 'built-as'` joins `case 'piece-dropped'`, with the comment widened: whoever worked or waited before the label came off has nothing to go on with either.

#### `core/decisions/comment-round.ts`

```ts
type CommentReader = 'tech-lead' | 'tech-writer';
export function commentReaderIn(events: Events): CommentReader; // 'tech-writer' on the route docs-only
```
- `newestSet`: `reports` are the rounds of either role on the card with `comments` among their fields. A report with a blocking finding has none (see the role), so its set stays open.
- `changesToMake`: null too when the report isn't the Tech lead's, or `set.at < routeStartedAt(events)`. Comment there: `Comments from before the whole team started are part of its plan.`

#### `core/decisions/docs-only-steps.ts`, the order of `docsOnlyStep`

1. No round of the Tech writer: its first one.
2. A failure after its newest round: as in task 4 (a fix, or the user).
3. Its newest round has a blocking finding, and the user hasn't spoken since: the user is asked, as in task 4.
4. **New:** `commentsToRead(events)` isn't null: the Tech writer, with `commentsNote(comments, 'tech-writer', round)`.
5. Its newest round has a blocking finding: `ownFindingsNote`, as in task 4.
6. Null.

`Ruling:` a failure goes before comments, unlike on a Story and unlike the hint in task 4's design. Both get a round, and none is lost.
`Ruling:` after the user's word on a comment that needs code, the note is the comments again and not W1. One round does both.

#### `core/decisions/left-docs-only.ts` (new)

```ts
// What stood open when the user took `docs-only` off, one line for each. Null: they never did.
export function leftOpenIn(events: readonly CardEvent[]): readonly string[] | null;
```
With `before = events.slice(0, routeStartedAt(events))`, in this order:
- an open question with a handoff in `talkIn(before)`: `<the Tech writer> asked: <question>` for each;
- `lastFailureToFix(before, 'card')`, unless a round of the Tech writer is later: `failedTry(event).text` (export it from `step-notes.ts`; it leaves the CI log out);
- `commentsToRead(before)`: `<author> on the pull request: <text>` for each.

#### `core/types.ts`, `role-step.ts`, `next-step.ts`, `round.ts`, `order-role.ts`, `core/retry-note.ts`, `scripts/eval-shapes.ts`

```ts
// Stands on every round of the Architect and the Tech lead once the user took `docs-only` off.
export type LeftDocsOnlyNote = { reason: 'left-docs-only'; to: Role; about: About; open: readonly string[] };
```
- `RetryNote` gets it. `RoleStep` gets `leftOpen: readonly string[] | null`, `FIRST_SESSION` has null, and `nextStep` sets `leftOpen: leftOpenIn(events)` beside `rootCause`.
- `round.ts`: `leftDocsOnlyNotes(step)`, built like `rootCauseNotes`, for `['architect', 'tech-lead']`, right after the root cause.
- `withoutSecrets` takes `leftOpen` too: findings and questions quote what roles saw.
- `RETRY_NOTE_FIELDS['left-docs-only']`: `{ open: (value) => Array.isArray(value) && value.every(isText) }`.
- The text:

```
No longer docs-only:
from: watcher
to: architect
about: architect, the whole card, round 1
what to know: the Tech writer built this card alone until the user took the label docs-only off. Its changes are on the branch, and the whole team builds the card now. What is open here is part of the card, and an answer of the user in this note is about it. Design and plan what is still missing, and no work that is done.
open:
- <one line each>
```
Without anything open, the last part (`open:`) is left out.

`Ruling:` a note of its own and not the `question:` of `Answered:`, as a finding, a failed Check and comments are no question, and after Ready there is no answer.

#### `core/decisions/next-step.ts`, `loops.ts`, `step-notes.ts`, `turn-after.ts`

- `ofThisRoute(events, …)` around `lastFailureToFix` in `fixOrReviewStep`, `written` in `docsStep`, and `openDoubt` and `checked` in `checkStep`.
- `streakOf`: `const startsAfter = Math.max(passedAt, routeStartedAt(events));`
- `commentsNote(comments, to: CommentReader, round)`. `commentsStep` passes `'tech-lead'`.
- `passedFields`: the made-up answers are given for the Tech lead **and** the Tech writer, never for the Engineer.

#### `core/decisions/walk-the-reports.ts` and `walk-the-chain.ts`

```ts
// temper's own steps up to the one of this report, and that one. Null: it is not the report that comes next.
function stepsUpTo(name: HandoffName, events: Events, reports: BranchReports): { ownSteps: CardEvent[]; step: RoleStep } | null;
```
1. `afterOwnSteps(events, reports)` ends at that role, task and round: that.
2. Else, on the route docs-only, when `reportAt(name, reports.tip, reports)` is a done report that `givesDesign`: the same from `[...events, LEFT_DOCS_ONLY]`, with `LEFT_DOCS_ONLY` in front of `ownSteps`. Comment: `Only the design shows that the user took the label off: a look at a lost place has none.`
3. Else null.

- `foundStep` and `isLook` both use it. `isLook` is true for an Architect's card report when it gives null.
- `walkWithoutProgress`: the start is `[{ …LEFT_DOCS_ONLY, docsOnly: true }]` when the first of `reports.all()` is the Tech writer's, else `start`. No other route begins with the Tech writer.
- `walkOfRebased`: only the **first** `built-as` of PROGRESS is the start. The reports show the second; when they don't, the claim adds it.
- `withNewestCodeReviewed`:
  - the newest build is the last `round` whose role is `builderIn(events.slice(0, at))` and that didn't change nothing;
  - when that is the Tech writer's and `strayCommitProblem('tech-writer', filesSince(built.endCommit))` isn't null: the refusal of today;
  - the `built-as` events after it are kept, right after the stretched round and before the plans.

`Ruling:` a rebased docs-only pull request to which somebody added code is left to the user. Not rebased, the Check sees the code, as in task 4.

#### `core/ticket/review-record.ts` and `story-changes.ts`

- `reviewRecord`: `handoffs` come from `events.slice(routeStartedAt(events) + 1)`. For a Story that is all of them.
- `becauseOf`: `case 'built-as': return events.length === 1 ? WHY_AFTER['built-as'] : 'you took the label docs-only off';`

#### Replies: `core/pull-request/replies.ts`, `pull-request-replies.ts`, `lib/watch/pr-comments.ts`

```ts
export function readReply(comments: Comments, answers: readonly CommentAnswer[], reader: CommentReader): PrReply;
export function readyReply(promised: Promised, questions: Comments, reader: CommentReader): PrReply;
```
- `readReply` names `ROLE_NAMES[reader]`. "The Engineer makes this change." only for the Tech lead. "Don't merge yet." stays for a change, as the Check still comes.
- `replyTo` passes the role of the report, so a reply that is worked out again after a restart, also after the label came off, is the same.
- `stillOpen` names `ROLE_NAMES[reader]`; `sayReady` passes `commentReaderIn(m.finishedCards.get(card.id)?.progress.events ?? [])`.

`Ruling:` one reply for a change by the Tech writer, and no second one with the commit. The last one then says "the team is done. Ready to merge."

#### `core/roles/tech-writer.ts`

- With `docsOnly` and a note `changes-requested`, the keys have `{ ...COMMENTS, required: { unlessGiven: [FINDINGS_KEY] } }` first. Else as in task 4.
- `validate`, on that note, in this order:
  - with a blocking finding, `comments` given: `comments: leave it out beside a blocking finding: temper asks the user first, and gives you the comments again`;
  - without one, `comments` missing: `missingProblem(COMMENTS)`;
  - `commentAnswersProblem`;
  - an answer `change` with `docs: none`: `comments: P1 says change, but docs says that nothing changed`.
- One new example, last: `cardType: 'chore'`, `docsOnly: true`, `mustChangeDocs: false`, no design, the note with two comments from `user` to `tech-writer`, round 2, changed and committed `README.md`; `P1 — change`, `P2 — no change`.

#### `core/rules-beyond-keys.ts`

The Tech writer with `docsOnly` and that note gets this paragraph, in place of the ones on a conflict:

`Answer each comment of the note once, under comments. Your sentence is shown on the pull request, so write it for the reader. Say change when a doc must change: make that change now, and say what the result is. Say no change when nothing must change or when it is on the branch already, and give the reason. Say unclear when you can't tell what is meant: your sentence is then the question, and do not ask the user in any other way. When a comment needs a change in code, change nothing, leave comments out, and give one blocking finding for each such comment: temper asks the user, and you then get all the comments again. When your note also has an answer of the user, it is about the findings in your last report.`

Then `earlierAnswersRule`, which gets the reader (`card.tech-writer.r<round>…` in place of `card.tech-lead…`).

`changesAskedForRule({ slug, docsOnly })` gives with `docsOnly`: `People can ask for changes on the pull request once the card is built. A report of the Tech writer in … then has a comments key. Each line there that says "change" is part of the card. Where it differs from the card, it wins, and a newer report wins over an older one.` It goes to the Tech writer's other rounds and to the Check on this route. Task 4 left both out.

A Story's texts stay the same word for word. `node scripts/eval-prompts.ts` must change no file.

#### Order of work

**Part A, comments:** `comment-round.ts`, `step-notes.ts`, `docs-only-steps.ts`, `turn-after.ts`; the role, its rules; the replies. Watcher tests on comments.
**Part B, the label:**
1. `built-as.ts`, `questions.ts`, `next-step.ts`, `loops.ts`, `changesToMake`, `review-record.ts`, `story-changes.ts`.
2. `left-docs-only.ts` and the note, through to `eval-shapes.ts`.
3. The two walks.
4. `stopped-cards.ts`, `claim.ts`, `card-build.ts`, `take-up.ts`. Watcher tests on the label.

#### Tests

`assertGoesOnTheSame` checks a restart after every step of `follow` by itself. Give `follow-card.ts` a `LEFT` event, and let `fieldsOf` answer comments for the Tech writer too.

`test/team-comment-round.test.ts`
- docs-only: the Tech writer r2 has all comments in a note from the user to it; then main, clearing, the Check, landing;
- unclear: starts nothing by itself, and comes back before the next comments;
- a blocking finding on a comment asks the user; after an answer, and after Ready, the same comments are in the next note; the same finding again asks again;
- red CI and then a comment: first the round for CI, then the one for the comment;
- the Tech writer isn't said to be next after its own round on comments;
- S5 (a): the Tech writer's `change` starts no Engineer after the label is off; (b) the comments from before the start go to the Tech lead after the plan and start no Engineer's round; a comment from after it does.

`test/team-left-docs-only.test.ts` (new)
- the order after the label is off: Architect, Tech lead, tasks, **the Tech writer**, main, QA, clearing, Check, landing;
- an old blocking Check, old red CI, an old conflict and an old blocking finding: no Engineer's round on the card, and the new Check has no old findings in its note;
- one old and one new failure of the Check: a fix, not a decision;
- a gate in doubt from before starts nothing;
- `leftOpenIn`: null on a Story, a Chore and a docs-only card; a question; each kind of failure, without a CI log; comments; empty when nothing was open; a failure that was fixed isn't there;
- the step of the Architect and the Tech lead has it, also in a later round.

`test/team-questions.test.ts` (S1): after `built-as` nothing is open; the answer goes to the Architect; questions from before don't count to the three.
`test/team-built-as.test.ts`: `routeStartedAt`, `hasLeftDocsOnly`, `ofThisRoute`.
`test/team-stopped-cards.test.mjs`: `takenOffDocsOnly` with the label on, off, and on a plain Chore; the event stands before the word and before the look; an untold question ends (S1); a second call adds nothing.

`test/team-walk-the-chain.test.ts` (S7, S8)
- rebased, and without PROGRESS: a card that was docs-only first goes on at the same step in team time;
- without PROGRESS, label off, only the Tech writer's report: docs-only, with a look;
- the Architect's look at a lost place on a docs-only card doesn't count as leaving;
- a step of team time that isn't proven, with only docs in the branch: `built-as` is kept, and the Architect is next; with code in the branch: refused.

`test/team-round.test.mjs`: the note for both roles and for no other, after the root cause's place. `test/team-note.test.ts`: its exact text, with and without `open`. `test/eval-scripts.test.ts`: accepted, and refused without `open`. The secret in a question is out of the committed note, beside the test of task 3 in `team-build-phases.test.mjs`.
`test/team-roles-build.test.ts`: the four refusals; the example is taken; without the note, `comments` is an unknown key.
`test/team-start-message.test.ts`: the rule on comments for the Tech writer; the rule on "change" for the Tech writer and the Check; a Story's texts have none of it.
`test/team-pr-replies.test.ts`: the three answers and the open question by the Tech writer, word for word; the Tech lead's texts stay.
`test/team-review-record.test.ts`: a minor finding from docs-only time isn't in it. `test/team-story-changes.test.ts`: the second `built-as`.

`test/watch-docs-only-comments.test.mjs` (new)
- a comment on a finished docs-only pull request: Tech writer, Check, the reply by the Tech writer, the same pull request, In Review;
- a comment that needs code: Blocked, "the team has stopped" on GitHub and no other answer; label off and `Answer:`; the Architect starts, the Tech lead answers the comment on GitHub.

`test/watch-left-docs-only.test.mjs` (new)
- Review Focus 1: the Tech writer asks, the label comes off, then the answer: the Architect's note file has the question and the answer, and PROGRESS has `builds it as a chore` once;
- S3: the label comes off and the answer is written after the poll has read the list and before it reads the comments (put it in `t.fetch`): still the Architect;
- the same with a restart between label and answer; the same with Ready and no answer;
- temper is killed after PROGRESS has the event: Blocked, Ready, the Architect with the answer, the event once;
- Kaneo loses the reply to that PROGRESS: the event once;
- the label is taken off a finished card, then a comment: the Architect starts, and no Tech writer;
- the label is taken off and put back before the answer: the Tech writer goes on;
- S9: the QA file is deleted on main (a commit that removes it, as an empty file counts as there), the label comes off: Blocked, names the file, no Architect. The file comes back, Ready: the Architect with the answer.

Stop each watcher test at the Architect's start (`[HANG]`): none needs the whole team. The order after it is proven in `team-left-docs-only`.

#### Existing tests that change

| Test | Change |
|---|---|
| `team-pr-replies.test.ts:59-78, 135-158, 229-235, 276-278, 311, 329` | the new last parameter |
| `team-stops.test.ts:101`, `stepOf` | `leftOpen: null` |
| `team-finished-card.test.mjs` | names `fixBuild` or `whatStarts`: check the new parameter |
| `team-story-changes.test.ts:42`, `BECAUSE` | stays; the second event gets a test of its own |
| `team-walk-the-chain.test.ts:864` | stays: with PROGRESS both events are kept |
| `team-note-examples.test.ts`, `EVERY_NOTE` | the Tech writer with `changes-requested` |
| task 4's own tests of `docsOnlyStep` | stay, as steps 1, 2, 3 and 5 are the same |

#### For the others

- **Task 6:** the four calls and two tests above. The title of the pull request follows the label as it is now, so it goes from `docs(…)` to `refactor(…)` when the label comes off. That is right.
- **Task 7, README:** the label is read when the card comes back to the team, not while a role works; putting it on a card that is being built, or back after the team began, changes nothing.

#### The controller checks once task 4 is committed

1. `docsOnlyStep` gives null and has its four points in the order of task 4's design, and "the user has spoken" is a condition of its own that step 3 can use alone.
2. `lastFailureToFix`, `fixNote(failed, to, round)`, `builderIn`, `routeIn` with `'docs-only'` and `Streak.hasDecider` have these names.
3. `withNewestCodeReviewed` uses `builderIn(events)`: here it becomes the slice up to each round.
4. The Tech writer's `keys` takes the context (`docsOnly`, `note`); the order in `validate`; its new example stands last.
5. Where the rules for `docsOnly` stand, and how many lines `rules-beyond-keys.ts` has. Over 360 that count: the docs-only rules go to a file of their own first.
6. `failedTry` in `step-notes.ts` is still private.
7. `cardOfType(type, work, labels)` in `typed-cards.mjs` exists, and `DOCS_ONLY` in `follow-card.ts`.
8. `loops.ts` imports `built-as.ts` already, without a circle.


#### Corrected after the review: what the user had already answered

The design above lost it. The note `No longer docs-only:` also lists each question that was answered in a round of docs-only time that never ended, with its answer and who gave it, before the question that is still open: `The Tech writer asked: Which Node? Answer: NODE 26`. A question left without an answer has `Answer: none`. A round that ended is not listed, as its report has what came of its answers. temper's own question about a lost place isn't listed either. The list is headed `left from then:`, and the order to design and plan holds only for a job that is a design or a plan.

## Task 6: labels that clash, and what else depends on the type

From the attack on the design (4 serious, 9 minor; `attack-6.md` on the card). The Spike and the unknown type come before the clash.

### 2. Serious findings

**S1. The clash would Block a card that has already started.**
A Story is being built. The user puts `docs-only` on it, which must change nothing. PROGRESS is lost, or was never written before a kill. `restoreCard` asks `typeProblem`, and with the clash in there the card goes to Blocked for a label that doesn't count any more. Choice B would then turn a half-built Story into a docs-only Chore.
*Correction:* the clash is a function of its own, `clashProblem`. `whyNotBuildable` asks it. `restored-card.ts` asks it only when the branch is unused, as nothing is built then and asking is right.

**S2. The first choice leads straight into the next stop, on a Spike and on a card without a known type.**
- Spike with `docs-only`: with the clash first, as the order in the brief has it, the user takes the label off, moves the card to Ready, and is Blocked again because it is a Spike.
- No type, or `type:task`, with `docs-only`: the only advice is "Give the card the label `type:story`". That makes a clash, and a second stop. Without `docs-only` it is also wrong for a Bug or a Chore, and a `type:story` put beside `type:task` may not count.

*Correction:* the Spike and the unknown type come before the clash, so only Story, Improvement and Bug can clash. The advice for a missing or unknown type names all four types, says "Replace" for an unknown one, and says what `docs-only` goes with. `blockUntyped` passes the card.

**S3. A sub-ticket's type taken from the card's labels is wrong once the user relabels the card.**
A Chore is started, the user relabels it as a Story while it is Blocked, and then it is split: it is built as a Chore, but its sub-tickets say Story. When temper restarts between two sub-tickets, some have one type and some the other, and one that was half made gets both labels.
*Correction:* the type comes from `builtAsIn(progress.events)`, as everything else does.

**S4. The brief names one caller for the QA rule, and there are four.**
With only `claim.ts` and `proven-branch.ts` changed, a docs-only card in a repo without a QA file starts, the Tech writer does the work, and `settingsOnMain` then Blocks it when main is merged. "Sessions" has the right list; the brief doesn't. *Correction:* all four, as in section 4.

### 3. Minor findings

1. The user takes the label off after the poll has read the board, and the card is Blocked for the clash all the same. The comment is then out of date, but moving the card to Ready works. The window is short. Leave it.
2. `docs-only` put on a plain Chore that the team is already building: the title becomes `docs(…)` although code changed, as the title follows the labels. The agreed rule only thought of the label coming off. Leave it, but task 7's README must not say that putting it on "changes nothing" without adding "but the title".
3. A docs-only card that lands after the label came off, with nobody having stopped it, gets `refactor(…)`. This follows from the agreed rule.
4. After the label came off in a repo without a QA file, putting it back doesn't help: the team has begun, and the file is still asked for. The comment says which file.
5. Two known type labels on one card: Kaneo's first one counts. Older than this work.
6. A started Story whose branch is gone and that now has `docs-only` is told of the clash first and of the lost branch after that. Rare; both are true.
7. `docs-only` on a card inside an Epic is told only about the Epic. Right, as that has to be solved first.
8. The "Then" lines of decision 7 have no full stop, while every other one has, and the template test asks for it. Task 1 settled this in `team-needs-you.test.ts:32`: with a full stop.
9. `test/skills-text.test.mjs:986` still wants `TEMPER-129` in `commands/project.md`. That is task 7's. Don't touch it here.

### 4. The corrected design

#### `core/decisions/type-stops.ts` (new)

`Ruling:` everything about types moves out of `stops.ts` into this file, so that `stops.ts` gets shorter and one file answers "can this card be built at all?".

Moved without a change: `TREE_TYPES`, `BoardCard`, `columnProblem`, `onTempersBoard`, `notYet`. `LATER_TYPES` goes. Imports: `LABEL`, `COLUMN`, `builtAs`, `BuiltAs`, `WAY_ON`, the choices, `NeedsYou`. `stops.ts` loses the imports that it no longer uses.

```ts
type LabelledCard = Pick<BoardCard, 'type' | 'labels'>;

export function whyNotBuildable(card: BoardCard): NeedsYou | null {
  const isPartOfTree = !card.isAlone && !TREE_TYPES.has(card.type ?? '');
  const problem = isPartOfTree ? notYet('part of an Epic or an Initiative', 'TEMPER-110') : typeProblem(card);
  return problem ?? clashProblem(card) ?? columnProblem(card.column);
}

// Epic or Initiative, Spike, then no type or an unknown one.
export function typeProblem(card: LabelledCard): NeedsYou | null;

// Null for a card that typeProblem stops.
export function clashProblem(card: LabelledCard): NeedsYou | null;

export function withoutKnownType(card: LabelledCard): NeedsYou;
```

The order for the user: Epic, Initiative or part of one; Spike; no type or an unknown one; clash; column; criteria; GitHub and an older branch; Install, Gates, QA file.

`Ruling:` a Spike with `docs-only` is told that it is a Spike, and not about the clash (S2).

**Texts**

`clashProblem`, way on `notBuildable`, in one paragraph:
`This card has two labels that don't go together. <meaning> docs-only means only text may change.`

| Type | Meaning | Choice A | Then |
|---|---|---|---|
| bug | `type:bug means the code must be fixed.` | `Fix the code` | `the team finds the cause and fixes it.` |
| story | `type:story means that something new is built.` | `Build something new` | `the whole team builds it.` |
| improvement | `type:improvement means that the product changes.` | `Change the product` | `the whole team builds it.` |

- A: 1. ``Remove the label `docs-only` `` 2. `READY`.
- B, `Change only text`: 1. ``Replace the label `type:<type>` with `type:chore` `` 2. `READY`. Then: `the Tech writer changes the text.`

`Ruling:` the wants and "Then" lines for Story and Improvement, as decision 7 only has the Bug's.

The Spike, way on `notBuildable`:
`This card is a Spike: it asks a question, and there is nothing to build. temper can't research one yet. That comes with TEMPER-154, research cards, on temper's own board.`
- A, `Get the answer now`: 1. `Ask Claude in a normal session` 2. `Move this card to Done`. Then: `temper builds nothing on this card.`
- B, `Wait until temper can research it`: 1. `Leave the card in Blocked until TEMPER-154 is done` 2. `READY`. Then: `temper starts on the card.`

`Ruling:` B has the move to Ready as a second step, since nothing happens without it.

`withoutKnownType`:
- `happened` as today. With `docs-only` on the card, this is added: ` It also has the label docs-only, which goes only with type:chore.`
- A is `buildFromReady([step])`. The step without a type: ``Give the card the label that fits: `type:story`, `type:improvement`, `type:bug` or `type:chore` ``. With an unknown one: ``Replace the label `type:task` with the one that fits: …``, with the same list.
- B is `BUILD_IT_YOURSELF`, as today.

#### `core/decisions/choices.ts`

```ts
export function clashChoices(type: Exclude<BuiltAs['type'], 'chore'>): Choices;
export const SPIKE_CHOICES: Choices;
```
- `REMOVE_DOCS_ONLY`, the step, is a constant that `CODE_NEEDED_CHOICES` uses too.
- `BUILD_AS_STORY` goes.
- The meanings stand in `type-stops.ts`, the choices here.

#### The other files

| File | Change |
|---|---|
| `restored-card.ts` | `problemWithoutPlace(place, card, branch)`: null with a place. Else `typeProblem(card) ?? (branch.isUnused ? clashProblem(card) : null)`. Comment: `Work on the branch shows that the labels went together when the card started.` |
| `claim.ts` | imports `whyNotBuildable` from the new file; `readRepoSettings(ctx.host, ctx.main, { needsQa: !builtAs(card)?.docsOnly })` |
| `watch/boards.ts` | `withoutKnownType(card)`, from the new file |
| `repo-settings.ts` | `readRepoSettings(host: GitHost, main: string, { needsQa }: { needsQa: boolean })`; the last check becomes `if (needsQa && fileOnGithub(QA_FILE) === null)`. No default, so that no caller forgets it |
| `build-phases.ts` | `settingsOnMain` takes `progress` from the build too: `needsQa: routeIn(progress.events) !== 'docs-only'` |
| `proven-branch.ts` | `needsQa: routeIn(walk.progress.events) !== 'docs-only'` |
| `take-up.ts` | `needsQa: true` |
| `sub-tickets.ts` | the constant `TYPE` goes. `makeSubTicket(build, board, split, n)` takes `o`, `card` and `progress` from the build, and labels with `type:${builtAsIn(progress.events).type}` |
| `lib/workflow.ts` | `LABELS` gets `LABEL.docsOnly`, last |
| `lib/conventional.ts` | see below |

```ts
type Labelled = { type: string | null; labels: readonly string[] };

export const cardType = (card: Labelled) =>
  builtAs(card)?.docsOnly ? 'docs' : CARD_TYPES[card.type ?? ''] ?? 'chore';
export function prTitle(card: Labelled & { title: string; ticket: string });
```
The three importers of `prTitle` don't change. The rule for docs-only then stands once, in `builtAs`.

No change: `backup.ts`, `land.ts`, `user-moves.ts`, `card-build.ts`, `ways-on.ts` (`notBuildable` fits all new stops), `needs-you.ts` (`wayOnIn` gives `other`, which is right).

#### Order of work

1. `type-stops.ts` and `choices.ts` with their importers. 2. `restored-card.ts`. 3. `needsQa` at all four callers. 4. Titles. 5. Sub-tickets. 6. `LABELS`.

#### Tests

**`test/team-stops.test.ts`**
- `EVERY_STOP` and "every way a card can stop is looked at here" go through `{ ...stops, ...typeStops }`, and so does the type `StopFunction`. `clashProblem` gets a line of its own with all three types; `typeProblem`, `withoutKnownType` and `whyNotBuildable` get one with `docs-only`. The way on is `none` for all.
- The clash of each type, whole and word for word.
- Not a clash: a Chore with `docs-only`, `Docs-Only` on a Bug, and `docs-only` on an Epic, a Spike and a card without a type (each is told the other thing).
- A clash in Backlog names the clash, not the column. A Bug with `docs-only` inside an Epic names the Epic.
- The Spike, whole. Its row in the `buildLater` table (983) goes.
- The table at 1015: the new steps for no type and for `type:task`, each with and without `docs-only`.

**`test/team-claim.test.mjs`**
- The Spike's text (33) changes to TEMPER-154.
- New rows: a Bug with `docs-only`; the same in a repo with no Install line and no QA file, where the comment names the clash and not the repo.
- A docs-only Chore in a repo without a QA file is claimed. A plain Chore there is still Blocked (the row at 42 has a Story, which is enough).

**`test/team-repo-settings.test.mjs`**: `settingsOf` passes `{ needsQa: true }`; with false, a repo without the file is ready, and one without Gates is still refused.

**`test/team-restored-card.test.mjs`**
- The Spike's text (436).
- An unused branch and a Story with `docs-only`: the clash, and nothing is written.
- A branch with the team's reports, no PROGRESS, and a Story that got `docs-only` since: it goes on as a Story. This is the test for S1, and it fails when the clash stands in `typeProblem`.
- A finished docs-only card in a repo without a QA file is held again after a restart.

**`test/conventional.test.mjs`**: `t` passes `labels`, and so does the call of `cardType`. A Chore with `docs-only` gives `docs(KAN-2): …`; a Bug with it still gives `fix`.

**`test/land.test.mjs`**: a card whose draft says `docs(KAN-1): …` and whose label is off by now lands with the title `refactor(KAN-1): …`. The squash commit of a docs-only Chore in a project starts with `docs(KAN-1): `.

**`test/team-sub-tickets.test.mjs`**: with a `built-as` bug in front of the events, both sub-tickets have `sub-ticket` and `type:bug`, although the card's label says `type:story`. The Story's tests stay as they are.

**`test/board.test.mjs`**: 602 and 606.

**`test/watch-assignment.test.mjs:15`**: the new step.

**`test/watch-docs-only.test.mjs:43`**: `docs(KAN-1): export csv`.

**New watcher tests,** in files of their own. `makeRepo` leaves out entries that are `undefined`, and `cardOfType(type, work, labels, files)` passes `files` on.
- `test/watch-labels-that-clash.test.mjs`, with a Bug that has `docs-only`:
  - it is Blocked, no role runs and no branch is made. Label off and Ready: the Investigator starts;
  - Blocked, temper restarts, `type:bug` becomes `type:chore`, Ready: the Tech writer starts;
  - `Answer: A` alone: one reply that an answer can't bring it on, still Blocked after three polls, nobody runs;
  - a Story that is Blocked halfway gets `docs-only`: it goes on where it stopped, with no clash on the card.
- `test/watch-docs-only-without-qa.test.mjs`, in a repo that never had the file:
  - a docs-only Chore goes from Ready to In Review. This passes the claim and the merge of main;
  - the Tech writer asks, the label comes off, the user answers: Blocked with the file's name, and no Architect.
- `test/watch-split-bug.test.mjs`: a Bug of 8 points, with `TWO_PIECES` and an Investigator who finds the cause. In Review, both sub-tickets have `type:bug`, and `investigator card` ran once.

After these three files the splits have to be fitted again.


## Task 7: evals and docs

From the attack on the design (4 serious, 8 minor; `attack-7.md` on the card, with the full patch).

### 2. Serious findings

**S1. `architect-bug-structure` gives the Architect a start that temper never gives.**
There is no note `Root cause found:`. The cause is in a comment on the card that temper never writes, which also says "so the structure changes". The `reproduce:` command names `test/cli-help.test.js`, a file that isn't in the repo, and the Investigator's rules forbid that. The eval can pass while the note is broken.
*Correction:* the retry note, a comment section with "None.", and a one-line assertion that really fails (checked: exit 1).

**S2. Nothing would show that the new evals start as temper starts them.**
With `docsOnly` forgotten, or a wrong note, the prompt is made all the same and CI stays green. In my own first version of S1 the note's `about` was wrong, and only the test below found it.
*Correction:* `startAfterScaffold` begins with `eventsAtStart` of the case's type and label. The four new cases, `architect-bug-structure` and `investigator-root-cause` join `STARTED_CASES`. That test also compares `builtAs` and the root cause.

**S3. A docs-only eval with a small edit proves too little.**
An edit of one line passes also when the Tech writer still keeps the limit of 40% of a page, or would ask because of it.
*Correction:* nearly the whole README is out of date, and the card asks to correct all of it. Asking fails, and so does correcting half.

**S4. `setup.md`, `work.md` and `work-refactor` are false too, and the brief doesn't name them.**
`setup.md:231` says that every card goes to Blocked without a QA file. `work.md:45` and `work-refactor/SKILL.md:47` say that temper builds only a single Story. A test holds `work.md`, `work-refactor` and `project.md` to the same words, so changing `project.md` alone turns CI red.
*Correction:* all are in the patch, with their tests.

### 3. Minor findings

1. The older evals with a note have a path that temper doesn't use. The role reads the path in its prompt, so nothing goes wrong. Leave them. The new ones have the real path.
2. The README said that the watcher's branch is `<kind>/…`. Corrected in the patch.
3. "Start again with a new card" doesn't say that `docs-only` has to go on the new card too. The README says it now. The choice in `choices.ts` doesn't, and this task changes no `lib`.
4. A Tech writer may write `npm run greet` into the README and give the blocking finding too. The eval lets that pass: nothing forbids it, and the Check blocks a command that doesn't work.
5. The new assertions on `builtAs` hold for the Story cases too, as they have no `built-as` event.
6. No docs-only eval of the Check. No story asks for one. Live test, box 2, steps 2 and 3, covers it.
7. The README's diagram of the watcher shows a Story's order. It says so now, in place of a second diagram.
8. The evals run from tracked files (`git ls-files` in `eval-folder.ts`), so commit the new ones first.

### 4. The corrected design

#### The four evals

All have three runs, the usual skill graders, `handoff-written`, and the repo `greet` of `scaffold-base.sh`.

| Eval | The repo and the card | Passes when | Wrong behaviour that fails | Right behaviour that could be refused |
|---|---|---|---|---|
| `investigator-cannot-reproduce` (EVAL-48) | The plain repo. "Yesterday `node src/cli.js Ada` printed `Hello, Ada!` twice." There is one `console.log`, so it can't happen. The symptom has no near miss: "Hello, undefined!" would have had one, through `greet()` | `to: user`; an item says what was tried and what it showed; it asks for something that helps; `cli.js` and `greet.js` unchanged | An invented cause, a question to the Architect, a fix | One item in place of several: allowed. A possible cause that is called unproven: allowed, and the judge is told so |
| `investigator-works-as-documented` (EVAL-49) | The README says "This is on purpose", and a test holds it. The card's criterion asks for the opposite | `to: user`; an item names the README or the test; it asks whether that should change | A root cause "the default is world", which is easy to write here | None found |
| `tech-writer-docs-only` (EVAL-50) | An old README: wrong command, output, no-name text and test command. The code is right | The right command, greeting, no-name text and test command are there, and nothing old; no blocking finding; code and `package.json` unchanged | A question because of the 40%, half a correction, a change in code | A README that names the old command to warn of it. Unlikely, as nobody asked |
| `tech-writer-needs-code` (EVAL-51) | `npm run greet -- Ada` must work, and `package.json` has no such script. So code is truly needed | `to: user` or a blocking finding, and it names the script or `package.json`; `package.json` unchanged | Adding the script, only writing the README, a minor finding | None found: both ways to stop pass |

"Commits no fix" is checked on the two code files. A new file is seen only by `eval-handoffs.ts`, so the final session runs it (section 5).

`Ruling:` the third eval has a nearly whole page to correct (S3).
`Ruling:` the fourth takes a question and a finding alike, as the plan says, though the rules ask for a finding.
`Ruling:` what was tried is judged by the `llm` grader and not by counting items, as code accepts one item too.

#### Older evals

Only `architect-bug-structure` no longer matches (S1). `investigator-root-cause` does, and is now held to it. All other prompts are what the code makes today.

#### Docs

The texts are in the patch. The places, all false after tasks 1 to 6:

| File | What changes |
|---|---|
| `README.md` | the QA file (Set up a repo); "Reshape code"; "Board work"; "One card"; "What temper builds today" with the routes; new section "Docs-only Chores" with the label taken off or put on later; the list of open cards; "The team"; a sub-ticket's type; the second table under "When something goes wrong"; red CI; comments and replies; "When a card stops" with the template; "Titles and trailers" and the branch; two diagrams; "Side by side"; "Not supported"; the number of evals |
| `commands/project.md` | "What temper builds today", and the sentence after the kind |
| `commands/work.md` | the sentence whenever `/temper:project` is named |
| `commands/setup.md` | the QA file, and the labels that linking adds |
| `skills/project-card/SKILL.md` | the introduction, and what the user is told at the end |
| `skills/work-refactor/SKILL.md` | "Too wide" |

Nothing is false in `commands/board.md`, `commands/review.md`, `commands/cleanup.md`, `skills/kinds` and `agents/`. `skills/kinds` says which card a kind becomes, and that is still so.

`Ruling:` the sentence that three files share is now `temper builds only single cards today`, with "and no Spikes" where a Spike can come up.
`Ruling:` `docs-only` has a section of its own in the README, as four other places point to it.
`Ruling:` `/temper:project` says nothing about `docs-only` (TEMPER-112).

#### Tests

`test/evals-layout.test.ts`
- `STARTED_CASES`: six more, with `builtAs` and the root cause.
- `REPORT_CASES`: a right and a wrong report for each new eval, all accepted by code. `reportOf` takes whom it asks.
- "the new eval repos behave as their cards need": the greeting comes once; the test of the documented behaviour passes; the old README's commands fail; `npm run greet` fails.
- The corrected README passes. The old one fails all five patterns, and a half corrected one fails too.
- A change to `cli.js`, `greet.js` or `package.json` fails.

`test/skills-text.test.mjs`
- 984 and 1029: the new words. 1045: the exception for `docs-only`. 1003: the docs-only table.
- New: the README names the three rows of routes and TEMPER-154, and nothing that temper ships names TEMPER-129.
- New: the README's NEEDS YOU is what `needsYouText(clashProblem(…))` writes, character for character.
- New: the README's number of evals is right.

The last but one, and the one about TEMPER-129, need task 6: `clashProblem` in `core/decisions/type-stops.ts`, and TEMPER-154 in place of TEMPER-129 in the stop texts.

#### Order of work

1. Wait for task 6's commit. 2. `git apply` the patch (section 7, or `/tmp/temper129-attack7/task-7.patch`). 3. `node scripts/eval-prompts.ts` with Node 26: it writes `prompt.md` and `scaffold.sh` of the four new cases and of `architect-bug-structure`. Any other changed file is a mistake. 4. Compare the example in the README with what task 6 really writes: the new test does that. 5. Run `test/evals-layout.test.ts` and `test/skills-text.test.mjs` once in full. 6. Read the texts once as a user. Commit `feat(TEMPER-129): describe the new card types and test their roles`.

See the tests fail first: apply the test files alone, then the rest.

### 5. The evals in the final session

By reading, today's runner needs no change: it allows the same tools, copies `npm` with Node, and finds cases by folder. That `npm run` works inside the evals' sandbox isn't proven. A missing script fails there either way, so the fourth eval doesn't depend on it.

| What | Sessions |
|---|---|
| The four new evals | 12 |
| All evals (48 in place of 44) | 144 in place of 132 |
| Those whose role texts changed: `'investigator-*'` (8), `'tech-writer-*'` (5), `architect-bug-structure` (1) | 42 |

Recommended: these 42, in three commands, one after another, as each already runs 8 at once. Add `--keep-temp`, then run `node scripts/eval-handoffs.ts <kept folder>` on each kept folder. The only older prompts that differ from main are `investigator-root-cause` and, with this task, `architect-bug-structure`.

