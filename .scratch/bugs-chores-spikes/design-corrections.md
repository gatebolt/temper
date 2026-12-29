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
