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

