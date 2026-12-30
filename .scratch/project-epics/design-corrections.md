# Corrected designs

Before each task is built, a fresh reviewer attacks its design on paper. What comes out stands here and wins over plan.md. `decisions.md` still wins over both.

## Task 1: a card stands on its own base

### Serious findings

**S1. An Epic would be told that its type is unknown.** The plan drops `TREES_ARE_BUILT` and `notYet` "but for `type:qa`". Two tickets of an Epic are Done, the Epic goes to Testing and is claimed; `builtAs` knows no `epic`, so the card says "temper does not know the type label type:epic" and advises another label.
*Correction:* `TREE_TYPES`, `TREES_ARE_BUILT` and `notYet` stay as they are for a card that **is** an Epic or an Initiative. Only the refusal of a card **inside** one goes. Task 3 ends the Epic's turn in Testing and removes them.

**S2. A project's ticket can be built from main and get a pull request to main.** The Initiative or the Epic falls between two pages of the list. `topOf` then stops early, `baseOf` gives main, and the ticket is branched from main with a draft against main. At landing the same hole sends the finished work to main's side.
*Correction:* before a place or a base is chosen, read each parent that the list lacks with `board.findCard`. Null is a parent that is gone.

**S3. A ticket that the user moves during its build lands somewhere else.** KAN-3 is built on project 1. The user moves it under project 2, or out of the project. `landOne` asks `baseOf` again and gets another target: the rebase takes project 1's unfinished commits along into project 2, or into a pull request to main. After a restart the build itself changes base too.
*Correction:* a card keeps the base of its recorded pull request while that project is alive (its Initiative is not Done, its branch is on GitHub). A recorded `ticket` stays on main.

**S4. GitHub refuses the new project branch, and the whole watcher stops.** A rule forbids `project/...`. `createBranch` calls that `transient`, the claim throws, and the watcher backs off for ever, with every other board. No card says why.
*Correction:* its push gives `declined` when GitHub declined it. The claim then goes to NEEDS YOU, and the others go on.

**S5. The question about a red gate sends the user to the wrong branch.** A gate fails on the project branch too. The card says "Put the gate right on main". The user does so, moves the card to Ready, and it stops at the same gate again, as nothing brings main into the project before task 5.
*Correction:* `stoppedUntilMainIsRight` gets the base's name and writes it in the step.

**S6. The type change can't be built from the plan's file list.** `refuseUnsafeClone(ctx: Ctx)` doesn't accept an `OnBase`; `finishedAgain` and `pushUnlessDone` still pass a `Ctx`. An `OnBase` without main also can't tell `ticket` from `project-ticket` when it records the pull request.
*Correction:* the added files above, and `isInProject` on `OnBase`.

### Minor findings

- M1. A second `placeOf` would confuse: name it `placeInTree`.
- M2. `baseOf` in `restoreCard` must be asked only once the card has a branch, or each Ready card without work gets a project branch made at a poll.
- M3. A Story under another Story is in no project. The plan's four places would build both on main. It stays refused, with a true reason.
- M4. `whyNothingIsLeft` needs only branch names, no base.
- M5. `mainInBranch` would give the project branch's commit: rename it `baseInBranch`.
- M6. `test/watch-time-cost.test.mjs:200` works around the refusal; the workaround goes.
- M7. `baseOfPr` has no caller in task 1: it comes with task 2.
- M8. "the gates on main" in `phase-in-words.ts` and `stop-in-words.ts` is not exact for a project. Left as it is: it is short status text, and nobody acts on it.
- M9. The README, `commands/project.md` and `skills-text.test.mjs:992` still say "until TEMPER-110". Task 6 changes them; nothing is released before.
- M10. The plan's contract 1 keeps "whether main's own gates are red" on main, and its step 4 asks about the card's base. Step 4 is right, and is what `role-phases.ts` does.

**For later tasks (for the controller to pass on)**
- **Task 2:** upkeep, `followRedCi` and landing's `gate`/`askMain` must use the record's base; the condition in `pr-comments.ts` must take `project-ticket`; `baseOfPr` is added. If a card's base became main because its project is Done, its open pull request still points at the project branch on GitHub: retarget it before it is marked ready, or the work is merged into a dead branch.
- **Task 3:** `treeProblems` is planned "for every Initiative that is In Progress", so it never sees an Epic without one. See "The Epic outside an Initiative" below. Also say whether a ticket in Ready is held when its Initiative is still in Backlog: after task 1 it is built.
- **Task 4:** `finishFrom` (`choices.ts:164`) tells the user to put `.scratch/` back as on main. In a project that deletes the project's design.

### The corrected design

#### How a project's ticket lands between task 1 and task 2

`lib/land.ts`, `lib/upkeep.ts`, `landing.ts` (but for one `await`) and `pr-comments.ts` don't change.

1. The first push opens the draft against the project branch. The record is `{ kind: 'project-ticket', base, phase: 'building' }`.
2. The team finishes, and the card gets `ready-to-land`. Upkeep leaves the record alone.
3. The old landing runs with the target from `baseOf`: rebase, gates, squash, push onto the project branch, card to Done.
4. **The small draft stays open on GitHub, and its record stays.** Upkeep skips it, as the card is Done. Nothing is lost or merged twice. Task 2 follows in the same session, and nothing is released between.

`Ruling:` the open draft is accepted for that time. Closing it would be code that task 2 deletes.

In `test/land.test.mjs` nothing changes. `watch-projects.test.mjs` "a project card is landed onto its project branch" stays green: it has no team build, so no draft.

#### `type:qa` after task 1

Nothing in the code names it. A card with that label is refused as every unknown type is: "temper does not know the type label type:qa". `Ruling:` task 3, which makes the type, adds its refusal, "temper can't run a QA card yet".

#### The Epic outside an Initiative

One place at any moment.
- After task 1: `whyNotBuildable`, on the ticket that is claimed. The tickets after it are not asked, as a Blocked card still stalls its tree.
- Task 3 lets Blocked cards stall only what waits for them, so each ticket would be asked in turn. Task 3 therefore **moves** both Epic texts from `type-stops.ts` to `core/project/tree.ts`, asks once on the Epic itself, and deletes them here. `treeProblems` must then cover Epics without an Initiative too.

#### What moves out first (commit 1, no change of behaviour)

`chore(TEMPER-110): move deleted cards and lost work to files of their own`

| New file | Gets | From |
|---|---|---|
| `lib/team/deleted-card.ts` | `finishDeletedCard(build, ctx)` and its helper `accountForDeletedCard`, with their imports. The caller `finishIfCardIsGone` calls `stopWhoeverIsAtWork(build)` just before it | `card-build.ts` → about 350 |
| `lib/team/lost-work.ts` | `lostBranch`, `whyNothingIsLeft`, `noWorkOfTeam`, `workIsGone`, `hasStepDone` | `restored-card.ts` → about 315 |

`restored-card.ts` exports `pullRequestOnGithub` for it. Importers to change: `claim.ts`, `user-moves.ts`, `test/team-restored-card.test.mjs`. `card-worktree.ts` doesn't grow, so nothing moves out of it: two uses of the branch lists become one function in `mirror-git.ts`.

#### Signatures (commit 2)

`feat(TEMPER-110): build a project's ticket on its project branch`

**`lib/team/on-base.ts`** (new)
```ts
export type ClonedRepo = Pick<Ctx, 'clone' | 'host'>;
export type OnBase = ClonedRepo & Pick<Ctx, 'projectId'> & { base: string; isInProject: boolean };
export function onBase({ clone, host, projectId, main }: Ctx, base: string): OnBase; // isInProject: base !== main
export function kindOfPr({ base, isInProject }: Pick<OnBase, 'base' | 'isInProject'>): KindOfTicketPr;
```

**`lib/prs.ts`**
```ts
type Followed = { /* today's fields without `kind` */ };
export type KindOfTicketPr = { kind: 'ticket' } | { kind: 'project-ticket'; base: string };
export type PrRecord = Followed & (KindOfTicketPr | { kind: 'project' });
// update(cardId: string, changes: Partial<Followed>): the kind never changes there
```

**`lib/workflow.ts`** (pure)
```ts
export type PlaceInTree = 'alone' | 'in-project' | 'epic-without-initiative' | 'epic-in-epic' | 'under-another-card';
export function placeInTree(card: Card, cards: Card[]): PlaceInTree;
```
Asked of a card that is itself no Epic or Initiative, in this order:
1. it has a child, or an ancestor that is neither an Epic nor an Initiative: `under-another-card`;
2. more than one Epic above it: `epic-in-epic`;
3. the top is an Initiative: `in-project`, also when that is Done;
4. one Epic above it: `epic-without-initiative`;
5. else `alone`. A parent that is not in `cards` counts as gone.

It must end when parents form a circle, as `topOf` does.

**`lib/watch/project-branch.ts`**
```ts
export async function listMissingParents(ctx: Ctx, card: Card): Promise<void>;
export async function baseOf(o: CycleOptions, ctx: Ctx, card: Card): Promise<string>;
```
- `listMissingParents`: while the top of `card` has a `parentId` that is neither in `ctx.cards` nor in `ctx.subTickets`, `await ctx.board.findCard(parentId)`; null ends it, a card is added with `ctx.cards = [...ctx.cards, parent]`.
- `baseOf`, in this order:
  1. an Initiative: `ensureProjectBranch`, as today;
  2. the base it started on: a record of kind `ticket` gives `ctx.main`; one of kind `project-ticket` gives `rec.base` when an Initiative that is not Done owns that branch (the prefix `project/<ticket>-`, any case) **and** the mirror has it;
  3. `listMissingParents`, then today's rule.
- The list of project branches in the mirror becomes a local function that `projectBranchOf` uses too. Don't import `mirror-git.ts` here: `card-worktree.ts` imports this file.

`Ruling:` a card keeps its base from its first pull request on. Before that, or in a repo without drafts, a move followed by a restart goes by the board.
`Ruling:` a ticket whose parent was deleted or archived is a card on its own.

**`lib/team/mirror-git.ts`**: the four renames of the plan take an `OnBase`; every other function takes `ClonedRepo`. New:
```ts
export function branchNamesOfCard(repo: ClonedRepo, ticket: string): { inClone: string[]; onGithub: string[] };
```

**The others**

| File | Change |
|---|---|
| `card-worktree.ts` | `branchesOfCard`, `makeWorktree`, `openWorktree`, `cardWorktree`, `branchChanges` take `OnBase`; `existingBranch`, `folderInTheWay`, `worktreeFolder`, `trustedPathOf` take `ClonedRepo`. The commit messages name `base`. `branchesOfCard` and `existingBranch` use `branchNamesOfCard` |
| `worktree-safety.ts` | both `refuseUnsafe...` take `ClonedRepo` |
| `card-types.ts`, `card-worktree.ts`, `branch-reports.ts`, `round.ts`, `round-result.ts`, `drop-piece.ts` | `mainInBranch` → `baseInBranch` |
| `backup.ts` | `backup` and `comparison` take `OnBase` first. The draft opens with `base`; `track` spreads `kindOfPr(onBase)` |
| `repo-settings.ts` | the parameter `main` is called `base` |
| `proven-branch.ts` | `OnBranch = { on: OnBase; card; names }`; `opened(on, names)`; settings and `onTeam.base` from `on.base` |
| `restored-card.ts` | `branchesToLookAt` gives `{ on: OnBase; branches } \| null` and is async: first `branchNamesOfCard`, null when there is none; only then `onBase(ctx, await baseOf(...))`. All in its present `try`. `on` goes along in `Found` to `opened` and `provenBranch` |
| `lost-work.ts` | `whyNothingIsLeft` uses `branchNamesOfCard` |
| `finished-again.ts` | `onBase(ctx, await baseOf(...))` before `orCannot`, after `now.kind` is `done` |
| `claim.ts` | below |
| `card-build.ts` | `CardFacts` gains `base: string`; `newBuild` uses it for `onTeam.base` and `startBackup`; `buildAgain` takes `onTeam.base` for both and for `comparison` |
| `closing.ts` | `comparison(onBase(ctx, build.onTeam.base), ...)` |
| `build-phases.ts` | `makeWorktree(onBase(ctx, onTeam.base), names)`; `settingsOnMain` → `settingsOnBase`, from `onTeam.base`; `isMainNewer` → `isBaseNewer` (its type is in `build.ts:34`), `takeMainForInstall` → `takeBaseForInstall` |
| `take-up.ts` | `whyRepoIsNotReady` reads `onTeam.base`; `whereItStopped` follows the rename |
| `landing.ts` | `await baseOf(...)` |
| `pull-requests-again.ts` | `record` and `followMerged` become async; `record` tracks `kindOfPr(onBase(ctx, await baseOf(...)))` |
| `core/decisions/stops.ts` | `stoppedUntilMainIsRight(happened, branch, base)`; its step is `Put the gate right on ${base}` |
| `core/decisions/main-gates.ts` | `whatToDo: (happened, branch) => stoppedUntilMainIsRight(happened, branch, main)` |
| `githost/github.ts` | the push in `createBranch` gets `(err) => (pushFailureKind(err) === 'declined' ? 'declined' : 'transient')`, on the same line, so the file doesn't grow |

**`claim.ts`, order of steps** for a card with nothing to restore. `factsOrProblem` becomes async, all inside its present `try`:
1. `await listMissingParents(ctx, card)`
2. `whyNotBuildable({ type, labels, column, place: placeInTree(card, ctx.cards) })`
3. the criteria
4. `ctx.host.fetch()`, then `existingBranch`
5. `const base = await baseOf(o, ctx, card)`: only here may a project branch be made
6. `readRepoSettings(ctx.host, base, ...)`, then `{ names, criteria, settings, base }`

If temper is killed after step 5, the next claim finds the branch by its ticket. If GitHub took the push and lost the reply, so does the next poll.

**`core/decisions/type-stops.ts`:** `BoardCard = Labelled & { place: PlaceInTree; column: string }`. `whyNotBuildable`: a card that is an Epic or an Initiative gets `typeProblem` as today; every other card gets `placeProblem(card.place) ?? typeProblem(card)`; then clash and column as today. `placeProblem` is not exported. All have `wayOn: WAY_ON.notBuildable` and the choices `[buildFromReady([step]), BUILD_IT_YOURSELF]`:

| Place | What happened | Step |
|---|---|---|
| `epic-without-initiative` | The Epic of this card is in no Initiative, and temper builds an Epic only as part of one. | Put its Epic under an Initiative |
| `epic-in-epic` | The Epic of this card is inside another Epic, and temper builds an Epic only directly under an Initiative. | Move its Epic out of the other Epic, to directly under the Initiative |
| `under-another-card` | This card is above or below another card that is no Epic or Initiative, and temper can't tell which of them to build. | Take away the link between this card and the card above or below it |

`Ruling:` a card under a plain card stays refused, as today, but with a reason that is true.

#### Tests

**New, `test/team-on-base.test.ts`** (real git through `cardRepo`, a stub board)
1. a card of an Initiative stands on the project branch, a card on its own on main
2. the list lacks the Initiative: it is read again, and the base is the project branch. *Fails with today's `topOf`.*
3. a parent that is gone: the base is main, and no project branch is made
4. a ticket moved to another project keeps the base it started on
5. its project is Done, or its branch is gone: it goes by the board
6. a card recorded as `ticket` and then put in an Initiative stays on main

**New, `test/watch-project-ticket.test.mjs`** (the running watcher)
1. a ticket of a project is branched from the project branch, and its draft opens against it. Put a commit on the project branch that main lacks first, or main would pass too. The record is `project-ticket` with its base
2. the second ticket has the first one's work, and main is not in the comparison. Move main after the project branch is made; main's new file must not be on the second branch, and the second start message says it lands on the project branch
3. the gates and the install line are read from the project branch
4. a ticket goes on after a restart, on the same base: main moves in between, and is not merged into it; still one draft
5. GitHub declines the project branch: the ticket goes to Blocked and says so, and a card on the other board is built
6. an unbuildable card (a Spike) in an Initiative makes no project branch

**Changed**

| File | Change |
|---|---|
| `team-stops.test.ts` | `isAlone` → `place`. "is an Epic / an Initiative" stay. The four "inside an Epic" cases become one for each place in the table above, and an `in-project` ticket is buildable. `stoppedUntilMainIsRight` with a base, at 761 and 836 |
| `workflow.test.mjs` | `placeInTree`: each place, a circle, a missing parent, a Done Initiative |
| `team-claim.test.mjs:41,43` | the new reasons |
| `watch-sub-tickets-left-alone.test.mjs:53` | the new reason |
| `watch-team.test.mjs:403` | the ticket's Architect starts; the Epic and the Initiative get no role of their own |
| `watch-time-cost.test.mjs:197` | the Story has its parent from the start |
| `githost.test.mjs` | a branch that a hook declines is `declined`, not `transient` |
| `watch-finished-new-computer.test.mjs` | one case: a finished ticket of a project is recorded with its base again |
| `watch-finished-card`, `team-finished-card`, `watch-user-moves` | the third argument of `stoppedUntilMainIsRight` |
| `team-gates-on-main.test.mjs` | one case: with another base, the step names that base |
| `team-card-worktree`, `team-own-changes`, `team-build-phases` | `baseInBranch` |
| `helpers/card-repo.mjs`, `helpers/finished-card.mjs:39` | `base: 'main'` in the ctx |

**Unchanged, and must stay green:** `watch-projects.test.mjs`, with the Epic in Testing that goes to Blocked, and `land.test.mjs`.

The plan's step 3 command matches too little: use `--test-name-pattern="project|base"` on the two new files. Steps 1 to 6 of the plan otherwise stand.


## Task 2: temper merges a ticket's small pull request

### Serious findings

**S1. A combination that no gate has seen is merged.** KAN-3 and KAN-4 both wait for their checks. temper merges KAN-3. Upkeep merges the project branch into KAN-4's branch: no conflict, but together they break the tests. The repo has no GitHub checks, or none for `project/...` branches (`on: pull_request: branches: [main]` is common). Two looks later KAN-4 is merged, and the project branch is red. The old path ran its gates after the rebase, so this is a step back, and against story 16. A commit that somebody pushes by hand is merged unseen in the same way.
*Correction:* landing records the commit that its gates passed on (`gatedHead`). temper merges only that commit. Any other head gets the label `ready-to-land` again, and landing runs the gates on GitHub's newest commit of the branch.

**S2. Two tickets in one poll: the second is merged against an old project branch.** Both are green in the same cycle. temper merges the first. For the second, the mirror is from the start of the cycle, so the project branch "is in" its branch. It is merged without the first one's work ever having been tested with it.
*Correction:* fetch just before each merge, and ask again whether the base is in. If not: wait for the next poll, which merges it in.

**S3. The two looks for checks can be seconds apart.** Landing pushes, another card is claimed, the cycle gives `'ran'`, and the next one starts at once; so does the one after a role ends. Both looks find nothing, as the workflows have not registered. A single card is only moved to In Review too early. Here it is merged before its checks start.
*Correction:* for a merge by temper, also at least one minute between the first empty look and the merge.

**S4. A merge that GitHub refuses waits for ever, and nobody is told.** The plan's answers are `merged` and `not-now`. Required reviews, a draft that the user made, "squash merges are not allowed", a rule, missing token rights: all are 405, 403 or 422, and each would be `not-now` at every poll. The STATUS says "waits for its checks". The same for temper's own refusal: the plan has no outcome when the user set the base to `main`.
*Correction:* only 409 and GitHub's "Base branch was modified" are `not-now`. Any other refusal is thrown as a `HostError`, and the five tries that exist Block the card with GitHub's words. temper's own refusal gives the reason, and the card goes to In Review for the user to merge.

**S5. A project that is Done while a ticket's pull request is open.** The user merges the last pull request, or moves the Initiative to Done. KAN-5's pull request still goes into `project/...`. If the branch is still there, temper merges KAN-5 into it, the card is Done, and the work never reaches main. If it is gone from the mirror, upkeep throws git's own error for 15 minutes and Blocks.
*Correction:* before landing, and before upkeep merges a base in, ask `baseOf`. When it no longer gives the recorded base, set the pull request's base on GitHub and the record to it. It is then a card on its own: the user merges it.

**S6. temper merges over the user's comment.** The user writes something vague on a small pull request. The team answers "Please answer in a new comment". The round ends, the checks are green, and temper merges: the question is never answered, and an answer afterwards goes nowhere before pull request 2. The same for a comment that comes between the read and the merge, and for one that temper leaves alone because the team doesn't hold the card. On a single card the user merges, so they see it.
*Correction:* read the conversation once more just before a merge. With a comment that nobody took, or an open question, the card goes to In Review. The "ready" reply that exists then says which question is open. An answer goes to the team as today, and after that round temper merges.

**S7. The commit can't pass lint as planned.** `lib/githost/**` under the caps fails at once on `githubHost` (182 lines of code), and `github.ts` can't take `mergePr` below 400 lines either. `story-changes.ts` (391) must grow, too.
*Correction:* a first commit that only moves code: `github.ts` into parts, and the pull request's texts out of `story-changes.ts`.

**S8. A ticket that the user holds back is merged.** The user moves KAN-3 to Blocked, Grilling or Testing while its checks run. Upkeep looks only at Backlog and Done.
*Correction:* temper merges only while the card is in In Progress or In Review, asked of Kaneo just before the merge.

**S9. The user's edit of a card is lost at landing.** They edit the description while the gates run. `recordPr` then writes the description from before the gates. Until now a project's cards lost it in the same way in `finishProject`; now every ticket passes here. It is against the plan's rule on descriptions.
*Correction:* `recordPr` goes through `board.rewriteDescription`.

### Minor findings

- M1. "The next look finds it merged" costs each ticket a poll in which it stands in In Progress though it is merged. Go on to Done at once; the next look is only for a lost reply. `'merged-by-temper'` is then not needed.
- M2. `how: 'squash' | 'merge'` would be an unused choice now. `mergePr` always squashes; task 5 adds `how`.
- M3. STATUS says "you merge the pull request" on every ticket of a project. It must say who really merges.
- M4. Review Focus 5 says "what waits for it says so" when the user closes a small pull request. No step does that.
- M5. The stop for a check that is red on the base too says "Put it right on main". It must name the base.
- M6. Checks rarely run on `project/...` itself. So a check that is red on main too is seen as the ticket's own, and the team gets a fix round that can't help. After its tries it asks the user. Accepted.
- M7. An Initiative that gets the label `ready-to-land` by hand could have its project branch taken for a ticket branch. It must be refused.
- M8. `Temper-Branch-Tip` is written only for the old recovery. It goes.
- M9. `prs.track` keeps old fields: a record that turns from `project-ticket` to `ticket` keeps a stray `base`. Harmless, as `baseOfPr` goes by `kind`.
- M10. The "ready" reply isn't posted for a pull request that temper merges by itself. GitHub shows the merge. Accepted.
- M11. The ticket's branch stays on GitHub after the merge, as for a single card, unless the repo deletes merged branches.
- M12. A check that registers only after another one is green can be missed, as today. GitHub's required checks stop it.
- M13. Between temper's question for the base and its merge, the user can still change the base. GitHub's merge takes no expected base, only `sha`. The gap is one request long and can't be closed from here.

**For later tasks (for the controller to pass on)**
- **Task 3:** does `Paused` on an Initiative also hold merges? After this task it doesn't: README, "nothing more of that project is **built**". Story 23 says "stop everything".
- **Task 5:** (a) the Chore that brings main in has main's own `.claude/` changes in its diff, so `changesClaudeLoads` would leave each one to the user. Compare with the merge of the base and main, as `fixBase` did (`land.ts:400-417` at d1252f46). (b) `mergePr` gets `how`. (c) red checks on the last pull request still Block the Initiative until then.
- **Task 6 / live test:** look at the whole message of a squash commit on GitHub. The docs don't say whether GitHub adds lines of its own to a given `commit_message`, such as `Co-authored-by`.

### The corrected design

#### Who takes over what goes from `lib/land.ts`

| Goes | Who does it now |
|---|---|
| `mergeProjectCard`, `squash`, `withCardTrailers` | `pushTicket` (gates, push, describe, mark ready), then `mergeTicket` in upkeep with `mergePr` |
| `rebaseOnto` | upkeep merges the project branch into the ticket's branch. A conflict goes to the team |
| `alreadyMerged`, `mergedOnTarget`, `cardMerges`, both trailer names, `escapeRegex`, `MERGES_SEARCHED` | GitHub's `prState`: a merged pull request is merged |
| `finishProject`, `refreshClone`, `appendToReview` | upkeep's end of a merged pull request (Done, `cleanUp`). The clone is refreshed by `openClone` at each cycle. "Merged as <commit>" in the Review record is gone: the card has the pull request's link |
| `rollUp` | `watch/roll-ups.ts`, in the same cycle. The Epic's turn in Testing stays until task 3 |
| `pushInitiativeFix`, `fixBase`, `finishInitiativeFix`, `remoteSha` | gone until task 5. Nothing makes such a fix today: no team builds an Initiative |
| `refuseClaudeLoaded` | `changesClaudeLoads`, asked just before the merge |
| the branch for a Done card with the label | gone: the label comes off, as for a single card |

**Until task 5:** main isn't brought into the project branch, and no last pull request opens by itself (the label `wrapped` still opens one, as today). **Nothing loops:** a card with the label is landed, Blocked or unlabelled, and one that waits for checks isn't offered for building (`status.ts`, `asPicked`).

#### Commit 1, no change of behaviour

`chore(TEMPER-110): split the code that talks to GitHub into parts`

| File | Gets | About |
|---|---|---|
| `lib/githost/host-error.ts` | `HostError`, `HostErrorKind`, `DraftsUnavailable`, `hostCall`, `pushFailureKind`, `refusedUnlessOutOfReach`, `stderrOf`, `NO_DRAFTS`, their patterns | 85 |
| `lib/githost/mirror.ts` | `MirrorRefusal`, `mirrorProblem`, its constants; `mirrorGit({ mirror, env })` → `{ git, inMirror, netGit, ensureMirror, checkMirror }` | 100 |
| `lib/githost/branches.ts` | `branchesOn(mirrorGit, { remote, mirror })` → `fetch`, `fetchInto`, `take`, `push`, `pushBranch`, `hasEveryCommit`, `createBranch` (with task 1's `declined`) | 85 |
| `lib/githost/clone.ts` | `ensureClone(...)`, `sameRepo`, `realOrSelf` | 50 |
| `lib/githost/ci.ts` | `ciOn(repo, gh)` → `checks`, `failedChecks`, `ciFor`, `jobLog` | 60 |
| `lib/githost/pull-requests.ts` | `pullRequestsOn(repo, gh)` → `findPr`, `openPr`, `describePr`, `markReady`, `markDraft`, `prState`, `headSha`; the types `FoundPr`, `NewPr` | 85 |
| `lib/githost/github.ts` | the type `GitHost`; `githubHost` puts the parts together | 95 |
| `lib/team/core/ticket/pull-request-story.ts` | `runsTheGates`, `looksAtMain`, `waitsForMain`, `waitsForChecks`, `readyToMerge`, `pullRequestEnded` and their two constants, out of `story-changes.ts` | 45 |

- The parts import `host-error.ts`, never `github.ts`, so there is no circle. No re-exports: each importer names the new file. For `HostError`, `MirrorRefusal`, `DraftsUnavailable`, `mirrorProblem`, `FoundPr`: `branch-clean-up`, `land`, `main-gates`, `team/backup`, `team/failures`, `team/take-up`, `vm/leftovers`, `watch/clone`, `watch/forbidden`, `watch/pull-requests-again`, `watch/seen-comments`, and the tests `githost`, `land`, `team-backup`, `team-build-phases`, `upkeep`, `watch-cleans-up-later`, `watch-finished-new-computer`, `watch-one-card-fails`. For the texts: `land`, `upkeep`, `pr-upkeep`, `team/build-phases`, `card-ticket`, `finished-cards`, `role-phases`, `temper-steps`.
- `eslint.config.js`: `lib/githost/**/*.ts` joins the caps. `test/lint-rules.test.ts`: `lib/githost/probe.ts` in the list, and "GitHub's" in the test's name.

#### Commit 2, signatures

`feat(TEMPER-110): merge a ticket's small pull request into the project branch`

**`lib/workflow.ts`** `export const isProjectBranch = (branch: string) => /^project\/./.test(branch);`

**`lib/prs.ts`**
```ts
export type KindOfTicketPr = { kind: 'ticket' } | { kind: 'project-ticket'; base: string; gatedHead?: string };
// Followed gains: noneSince?: number   (when the first look without checks was)
export const baseOfPr = (rec: PrRecord, main: string): string => (rec.kind === 'project-ticket' ? rec.base : main);
```
`gatedHead` is the commit that landing's gates passed on. A record without it (made again on a new computer) gets its gates once more.

**`lib/githost/merging.ts`** (new)
```ts
export type MergeWanted = { base: string; headSha: string; title: string; body: string };
export type MergeAnswer = 'merged' | 'not-now' | { refused: string };
export function mergeRefusal(base: string, defaultBranch: string): string | null;
export function mergePr(gh: GhCalls, repo: string, number: number, wanted: MergeWanted): MergeAnswer;
```
`GitHost` gains `mergePr(number, wanted)` and `retarget(number, base)`. The second is a PATCH with `{ base }`, in `pull-requests.ts`.

`mergeRefusal`, in this order: the default branch → "temper never merges into the default branch, ..."; not `isProjectBranch` → "temper merges only into a project branch, not into ...". Else null.

`mergePr`, in this order:
1. `defaultBranch`, asked of GitHub.
2. `GET pulls/<n> --jq .base.ref`, asked of GitHub: always the last request before the merge.
3. `mergeRefusal(base, defaultBranch)` → `{ refused }`.
4. `base !== wanted.base` → `{ refused: 'the pull request goes into <base> now, not into <wanted.base>' }`.
5. `PUT pulls/<n>/merge` with `sha`, `commit_title`, `commit_message`, `merge_method: 'squash'`, as JSON on stdin.
6. HTTP 409, or "Base branch was modified" → `not-now`. Any other failure throws a `HostError` of the kind that `refusedUnlessOutOfReach` gives.

A lost reply is such a throw: the next poll's `prState` says `merged`, and the card goes to Done. A merge is never sent again for a pull request that isn't open.

**`lib/githost/claude-files.ts`** (new; the patterns move here from `land.ts`)
```ts
export function changesClaudeLoads(host: GitHost, base: string, head: string): string | null;
```
`base` and `head` are branch names. `gitHead(host.mirror, ['-c', 'core.quotePath=false', 'diff', '--raw', '-z', '--no-renames', 'refs/remotes/origin/<base>', 'refs/remotes/origin/<head>', '--', ...CLAUDE_PATHS], isolatedGitEnv())`. When the output was cut and no file was found: `.claude`. The root `.claude/temper.md` may change; a symlink may not, as today.

**`lib/ticket-merge.ts`** (new)
```ts
export type TicketMerge =
  | { kind: 'merged' | 'not-now' | 'gates-first' }
  | { kind: 'left-to-user'; why: string };
export function mergeTicket(on: {
  rec: Extract<PrRecord, { kind: 'project-ticket' }>; head: string; text: { title: string; body: string };
  host: GitHost; hasOpenComments: () => boolean;
}): TicketMerge;
```
In this order:
1. `host.fetch()`.
2. The mirror's tip of `rec.branch` isn't `head`, or `rec.base` isn't in it → `not-now`.
3. `changesClaudeLoads` → `left-to-user`: "it changes <file>, which Claude Code loads and runs".
4. `hasOpenComments()` → `left-to-user`: "a comment on it is still open".
5. `head !== rec.gatedHead` → `gates-first`.
6. `mergePr`; `{ refused }` → `left-to-user` with that reason.

`mainIsIn` and `mainCommit` move from `upkeep.ts` to `githost/mirror.ts` as `isInBranch(mirror, base, branch)` and `commitOf(mirror, branch)`, as both files need them.

**`lib/watch/pull-request-base.ts`** (new)
```ts
// Whether the pull request goes into another branch from now on, as its project is over.
export async function followBase(on: { m: Memo; ctx: Ctx; prs: PrStore }, card: Card, base: string): Promise<boolean>;
```
Only for a record `project-ticket` whose `base` isn't `base`: `host.retarget`, then `prs.track({ cardId, ...kindOfPr(onBase(ctx, base)), phase: rec.phase })`, then `m.finishedCards.delete(card.id)`, so that a later round reads the card back on its new base. Killed in between, it does all of it again with the same result.

`Ruling:` such a pull request then goes to main and is the user's to merge, although it also shows the project's commits until upkeep has merged main in.

**`lib/land.ts`**
- `landCard` keeps `target` and gains `isInProject: boolean`. `Land` loses `main`: `gate`, `redGateRefusal`, `askMain`, `looksAtMain` and `openPr` use `target`. `host.defaultBranch()` is no longer asked for a land. `kindOf`, `kind`, the third argument of `landFailure` and `LandResult.merged` go.
- An Initiative → `new Refusal('an Initiative has no work of its own to land')`, before `findBranch`.
- `pushTicket` returns `{ pr, tip }`. Its tip: the clone's branch, as today. But when the record is `project-ticket` and `isNoLongerTeamsDraft` (it has landed before), and GitHub's branch has all of the clone's commits: GitHub's, by `merge --ff-only` in the scratch clone. The gates run on it, and it is what is pushed. `isAncestor` stays for this. At a **first** landing, commits of others still Block, as today.
- `finishTicket` tracks `...kindOfPr({ base: target, isInProject })`, with `gatedHead: tip` for a project's ticket.
- `export const prText = (card, sessions) => ({ title, body })`, used by `pushTicket` and upkeep.
- `recordPr` uses `board.rewriteDescription`; the comment only when that changed the text.

**`lib/upkeep.ts`**: `upkeepPr` gains `followBase: (card) => Promise<boolean>`, `hasOpenComments: (card, rec) => boolean`, `whoWaits: (card) => string` and `now: () => number`. `mergeMain` → `mergeBase`, its parameter and its commit message say `base`. In this order, after the comments:
1. `if (rec.kind === 'project-ticket' && await followBase(card)) return 'updated';`
2. `const base = baseOfPr(rec, main)`, used for merging in, for the conflict's text and for `followRedCi`.
3. Checks as today. The first empty look also records `noneSince: now()`.
4. Green, or none twice, in phase `ci`:
   - `ticket` or `project`: In Review, as today.
   - `project-ticket`: none, and `now() - noneSince` under a minute → `waiting`. Then `board.columnOf`: not In Progress or In Review → `skipped`. Then `mergeTicket`:

| Outcome | What upkeep does |
|---|---|
| `merged` | the same end as a pull request found merged: STATUS, Done, `cleanUp`, record dropped → `done` |
| `not-now` | `waiting` |
| `gates-first` | card to In Progress if it isn't there; STATUS `runsTheGates(base)`; label `ready-to-land` last → `updated`. Landing runs in the same cycle |
| `left-to-user` | the way to In Review of today, with the note `PR: <url> — <why>` and STATUS `leftToYou(why)` → `review` |

The end of a pull request becomes one local function for both ways to get there. A closed one's note gains `whoWaits(card)`.

`Ruling:` the closed ticket itself names the cards that wait for it ("These cards wait for it: ..."), as the user has just closed it and looks there. No comment on each waiting card.
`Ruling:` the gates run once more whenever the project branch had to be merged in, also in a repo with GitHub checks.
`Ruling:` a ticket left to the user stays in In Review until they merge it, a round of the team changes it, or they move it to Ready, which makes temper look again.

**The others**

| File | Change |
|---|---|
| `watch/landing.ts` | `const target = await baseOf(...)`; `await followBase(...)`; passes `isInProject: target !== ctx.main` |
| `watch/pr-upkeep.ts` | passes the four new parts: `followBase` with `await baseOf(o, ctx, card)`, `whoWaits` from `ctx.cards` (`blockedBy`, not Done, by `cardLink`), `now: o.now`. `followAgain` uses `waitsForChecks(rec.url, baseOfPr(rec, ctx.main))` |
| `watch/pr-comments.ts` | both conditions become `rec.kind === 'project'` → not taken. `PrComments` gains `hasOpenComments(card, rec)`: `withWaiting(comments, prReplies)`, then `newComments(all, taken).length > 0 \|\| openQuestions(all).length > 0` |
| `core/ticket/pull-request-story.ts` | `runsTheGates(base)`, `waitsForChecks(url, base)`: next is "temper merges the pull request into <base>" for a project branch, else "you merge the pull request". New `leftToYou(why)`: "the pull request is ready, but temper doesn't merge it: <why>", next "you merge the pull request" |
| `team/temper-steps.ts`, `card-build.ts:236` | give `runsTheGates` the base, from `finished.onTeam.base` and `build.onTeam.base` |
| `team/card-ticket.ts`, `watch/pull-requests-again.ts` | `beginStoryAgain(o, card, base, known)`, from the `baseOf` that task 1 asks there |
| `core/decisions/stops.ts`, `choices.ts` | `pullRequestStoppedUntilMainIsRight(happened, base)`; `PUT_RIGHT_ON_MAIN` → `putRightOn(base)` |

`UpkeepResult` doesn't change.

#### Tests

**`test/helpers/fake-gh.mjs`**, only when `state.remote` is set (`setup({ mergesOnGithub: true })` in `watch-setup.mjs`), so that no other test changes: a pull request's head is the real tip of its branch, and `refs/pull/<n>/head` follows it. Always: `GET pulls/<n> --jq .base.ref`, and `PUT pulls/<n>/merge`:
- not open or a draft → 405; another `sha` → 409; `state.mergeSays = { status, message }` → that, as `gh: <message> (HTTP <status>)`;
- else a real squash commit on the base (`merge-tree --write-tree`, `commit-tree`, `update-ref`), and the state MERGED;
- `state.mergeAnswerLost`: merged, then `unexpected EOF` and exit 1.

**New, `test/github-merging.test.ts`**
1. it refuses every base but a project branch (the plan's cases)
2. the base is asked of GitHub again just before the merge: changed to `main`, no `PUT` is in the calls
3. changed to another project branch: refused too
4. a head that moved is `not-now`; so is "Base branch was modified"
5. any other refusal (405 for a review, 403, 422) is a `HostError` of kind `refused`, with GitHub's words; a 502 is `transient`
6. `changesClaudeLoads`: `.claude/x`, `sub/.mcp.json`, a symlink `.claude/temper.md`; null for the root `temper.md` and for a file that only the base changed before it was merged in

**New, `test/watch-merges-ticket.test.mjs`** (the running watcher, real git)
1. green checks: merged, Done, never In Review; one squash commit with the ticket's title and `Temper-Card`
2. no checks: merged at a look a minute after the first; two looks within that minute don't merge
3. GitHub merged and the reply was lost: Done, one commit on the project branch, one `PUT`
4. red checks go back to the team
5. the project branch moved: merged into the ticket's branch, **its gates run again**, then merged. *Fails without `gatedHead`.* With a gate that is red only on the combination, nothing is merged
6. a conflict with the project branch goes to the team
7. two tickets green in one poll: the second has the first one's work before it is merged
8. a ticket that changes `.claude/`: In Review, the note names the file, no `PUT`; the user merges it: Done
9. an open question on the pull request: In Review, and not merged
10. the user closed it: Backlog, the note names the ticket that waits, and that one isn't started
11. the user moved the card to Blocked: not merged; back to In Progress: merged
12. GitHub asks for a review: after 15 minutes Blocked with its words; moved to Ready: merged
13. the Initiative is Done while the pull request waits for checks, and while it waits to land: its base on GitHub is `main`, and it goes to In Review
14. a commit by hand in the clone keeps the worktree and the branch after the merge; without one, both go
15. a single card's pull request is never merged by temper
16. temper is stopped after the merge and before the card moves: Done after the restart

**Changed**

| File | Change |
|---|---|
| `land.test.mjs` | Go: the squash commit (609), docs-only squash (650), 658, 689, 706, 723, 744, the Initiative's fix (755-787), the default branch (894), 970, 1115. New: a project's ticket is gated by the **project branch's** gates and gets its pull request there; landing it again takes GitHub's newer commit; an Initiative with the label is Blocked; an edit during the gates is kept |
| `upkeep.test.mjs` | the four new parts in its helper; one case each for a red check and a conflict on a `project-ticket`: they name its base |
| `watch-projects.test.mjs:115` | the card gets its pull request on the project branch |
| `watch-pr-comments.test.mjs` | one case: a comment on a project's ticket goes to its team |
| `team-stops.test.ts:842,1140` | the base in `pullRequestStoppedUntilMainIsRight` |
| `lint-rules.test.ts` | as in commit 1 |

**Unchanged, and must stay green:** the single-card cases of `upkeep.test.mjs` and `land.test.mjs`, above all "commits that somebody pushed to the branch Block the land" (987), and `watch-projects.test.mjs:213`.

## Task 3: what a project needs before it starts, and what waits for what

F2: `core/decisions/choices.ts` reads `COLUMN` while it loads, so `workflow.ts` must not import anything that imports it. F3: a card can be missing from one paged list. F5: `moveCard` to the column where the card already is posts the note. F6: `block()` saves the board state itself. F11: `moved-on.ts` reads who made a move.

### Serious findings

**S1. A question for ever, again and again.** `treeProblems` is planned "for every Initiative that is In Progress". temper asks and moves the Initiative to Blocked. Now it isn't In Progress, so it has no problem, so temper frees it; at the next poll it asks again.
*Correction:* it covers every Initiative that isn't in Grilling, Backlog or Done, Blocked included. No condition of a problem may depend on a column that temper's own question changes.

**S2. The design can't load.** `workflow.ts` is to hold cards up by `treeProblems`, whose texts need `choices.ts`: F2.
*Correction:* the queue moves out into `lib/build-queue.ts`, which imports `workflow.ts` and `tree.ts`. `workflow.ts` imports neither.

**S3. The question can't name a card.** `treeProblems(cards)` returns a finished `NeedsYou`, but a card is shown as number, title and link, and the link needs the board's address and redaction, which the pure core doesn't have.
*Correction:* `treeProblems` gives the mistakes as data. A second pure function writes the text and gets `linkTo` from the caller.

**S4. An Epic is Done too early.** The list lacks an Epic's one unfinished ticket for one poll. All listed cards are Done, so the Epic goes to Done. Nothing opens it again, and the next Epic starts without that work. Until now the Epic's turn in Testing hid this.
*Correction:* before an Epic goes to Done, the board is listed once more, and both lists must say so.

**S5. A missing QA card is overtaken.** Two tickets of an Epic without a QA card are Done. `epicRollUp` moves the Epic to Done, a Done Epic isn't checked, and the question disappears: the Epic was never tested.
*Correction:* an Epic of an Initiative that lacks its QA card doesn't roll up to Done.

**S6. The user is asked while they type, or because of a gap in the list.** They have written half a Journeys table when temper looks: the card jumps to Blocked. A QA card between two pages does the same to the whole project.
*Correction:* the cards are held at once, but temper asks only when it has seen the same mistake for a minute.

**S7. The second mistake is never told.** `journeysOf` names one line. The user puts it right and the next line is wrong too. The card is Blocked already, so nothing is said, and the project waits for ever behind an outdated question.
*Correction:* when the mistakes on a Blocked card differ from what was asked, temper asks again on the same card (F5), after the same minute.

**S8. Kaneo moves the card and fails on the comment.** The card is in Blocked with no reason, and the plan sees "already Blocked".
*Correction:* "asked" is what the card's standing NEEDS YOU says, not that it is in Blocked. This also covers a restart and a lost reply.

**S9. A deleted ticket stops its Epic.** KAN-12 is deleted in the middle. The table still says `Cards: KAN-11, KAN-12`, so "a card outside the Epic" holds the Epic. Review Focus 2 says that the project goes on. A ticket moved into another Epic does the same there through the missing link.
*Correction:* names and links are checked only until the first ticket of that Epic has started. So that no ticket escapes its test afterwards, the queue lets a QA card wait for every other card beside it, linked or not.

**S10. A gap frees a card that waits.** The plan's "a deleted blocker holds nothing up", done in the pure code, means: a blocker that isn't listed doesn't count. With a gap (F3), KAN-12 is built without the work of KAN-11. An archived blocker does hold its card for ever today.
*Correction:* the pure code holds the card. The watcher asks Kaneo for each unlisted blocker and drops the link only when the card is gone.

**S11. A Paused or Blocked project builds all the same.** The Initiative falls between two pages. The ticket then has no top, so nothing holds it, and `claimCard` finds the Initiative afterwards but asks no more whether it is Paused. This is so today.
*Correction:* after `listMissingParents`, the claim asks once more whether the card is held.

**S12. Paused doesn't stop the merges.** Story 23: "stop everything in that project". Today temper still merges, brings the base in and sends fixes to the team.
*Correction:* section 4, "Paused".

**S13. An Epic in Ready is told that its type is unknown.** `/temper:work` made `feat/KAN-2-…` for it, which today's NEEDS YOU advises. Without `notYet`, F10 gives "temper does not know the type label type:epic".
*Correction:* `takeUpStoppedCards` doesn't restore an Epic or an Initiative.

**S14. temper frees a card that the user Blocked.** Between two polls the user moves the card out of Blocked and back in. Also, `blockedByRule` forgets a card that one list lacks, and then that card is never freed.
*Correction:* temper frees a card only when temper made its last move (F11). An id is forgotten only when the card is listed outside Blocked, or is gone.

**S15. "Waiting for you" doesn't name these cards** (F8), though now only the user can bring them on.
*Correction:* the filter goes.

**S16. An empty Epic is never Done.** The user deletes or moves away all its tickets. The last QA card waits for it for ever, and nobody is told.
*Correction:* one more mistake, "this Epic has no cards".

### Minor findings

- M1. A QA card Blocked by a question counts as "started", so its Epic says "Rolled up: #14 has started". Roll-up leaves out QA cards in Blocked.
- M2. `LABEL.designed` has no user in this task. It comes with task 4.
- M3. The label `wrapped` is the only way to a last pull request until task 5. Taking it out now leaves `openProjectPr` without a caller and deletes tests that task 5 needs. It stays until then.
- M4. An Initiative that was worked by hand and has nothing left to build must not be asked for QA cards. Only a tree with something to build is checked.
- M5. The plan has no rule for two QA cards under one parent. Decision 1 says one. They are asked about.
- M6. An answer on a Blocked Initiative gets no reply (`user-moves.ts:124` leaves Initiatives out). That exception goes.
- M7. `listMissingParents` can throw a plain `Error`; at the claim that must not end the poll. This also settles minor finding 2 of task 1.
- M8. A ticket that waits for its own Epic's QA card is a circle: both wait for ever, silently. As today for any circle. Not built.
- M9. A ticket added to an Epic that is Done is built, but the Epic stays Done and its QA card doesn't run again. Task 5 must open the last pull request only when every ticket is Done too.
- M10. On a new computer `blockedByRule` is empty: a card that temper Blocked needs a move to Ready by the user.
- M11. STATUS of a ticket whose merge is held by Paused still says that it waits for its checks.
- M12. Paused is read at the start of a poll, so a merge in that same poll can still happen.
- M13. An HTML comment inside a cell is dropped from the step.
- M14. I could not check how Kaneo's editor saves a table and two lines under each other (`Cards:`, `Start:`). The live test must edit a table in the browser.
- M15. The comment above `LANDABLE` still says that Testing is the Epic's. The set stays, the comment changes.
- M16. The README ("A Blocked card pauses its project") and `commands/project.md` are wrong from here on. Task 6 changes them; nothing is released before.

### The corrected design

#### What holds a card up

| Situation | Held |
|---|---|
| the card, its Epic or its Initiative has the label Paused | the card, in any column |
| its Epic or its Initiative is in Blocked, whoever put it there | the card, in any column |
| its Initiative is in Grilling or Backlog | the card, in any column |
| its own blocker, or one of its Epic, isn't Done | the card, as today |
| it is a QA card, and a card beside it that is no QA card isn't Done | the QA card |
| a mistake in the tree | the cards in **Ready** below the place that the mistake holds |

- `Ruling:` a ticket in Ready is held while its Initiative is in Grilling or Backlog. `go` moves the Initiative last, so without this temper starts in the middle of a go. An Epic in Backlog holds nothing, as today.
- `Ruling:` a mistake in an Epic's tests holds only what hasn't started. A card in In Progress goes on. A mistake that Blocks the Initiative holds everything, as the Initiative is then in Blocked.
- `Ruling:` a Blocked ticket holds only what waits for it. The Initiative stays where it is.

#### Commit 1, no change of behaviour

`refactor(TEMPER-110): move the build queue to a file of its own`

`lib/build-queue.ts` gets `stalledTops`, `tiersOf`, `buildQueue`, `nextCard` and `pickAcross`. `workflow.ts` exports `cardsAbove` and `doneIds` for it. Importers: `board.ts`, `watch/status.ts`, `watch/cut-off-cards.ts`, `watch/building.ts`. Their tests move from `workflow.test.mjs` to `test/build-queue.test.mjs`.

#### Commit 2, the pure part, with no caller yet

`feat(TEMPER-110): read the tests on a qa card and find what a project lacks`

**`lib/workflow.ts`**: `LABELS` gains `'type:qa'`. New: `export const holdsCards = ({ type }: Pick<Card, 'type'>): boolean` (an Epic or an Initiative); `export const STARTED`.

**`lib/team/core/project/journeys.ts`**
```ts
export type Step = { id: string; do: string; expect: string };
export type Journey = { id: string; title: string; cards: string[]; start: string; steps: Step[] };
export const JOURNEYS_HEADING = '## Journeys';
export const JOURNEYS_EXAMPLE: string;          // J1 of decision 2, as text
export function journeysOf(description: string): Journey[] | Refusal;
```
- `sectionsUnder`, then `.flat()`. Text before the first `###` line is allowed. A `\` or spaces at the end of a line are taken off.
- Under a test, only these lines are allowed: empty, `Cards:`, `Start:`, the header row, the separator row, a step, a row whose cells are all empty (skipped).
- A row is split at each `|` without a `\` before it; `\|` becomes `|`. Ticket names are upper-cased.

`Ruling:` any other line under a test is refused, or a step written as a sentence would never be tested.

| Mistake | `refused` |
|---|---|
| no section | `the card has no "## Journeys" section` |
| no test | `the "## Journeys" section has no "### J1: <title>" line` |
| J1 then J3, two J1, a title missing, another `###` line | `the tests are numbered in order from J1: expected "### J2: <title>", got "<line>"` |
| no Cards | `J1 has no "Cards: <ticket>, <ticket>" line` |
| Cards not readable | `a "Cards:" line names tickets with commas between them, such as "Cards: KAN-11, KAN-12": got "<line>"` |
| no Start | `J1 has no "Start: <what is there before step 1>" line` |
| no header row | `J1 has no table that starts with "\| Step \| Do \| Expect \|"` (without the backslashes) |
| no step | `J1 has no steps in its table` |
| not three cells | `a step has three cells, and a "\|" inside a cell is written "\\|": got "<line>"` (shown as `|` and `\|`) |
| steps out of order | `the steps under J1 are numbered in order from 1: expected step 2, got "<line>"` |
| an empty cell | `step 2 under J1 has nothing under "Expect": "<line>"` |
| a code block | `J1 has a code block, and a test has only its lines and its table` |
| any other line | `J1 has a line that is not part of a test: "<line>"` |

**`lib/team/core/project/tree.ts`** (imports `workflow.ts`, `journeys.ts`; `Card` as a type)
```ts
export type Mistake =
  | { kind: 'no-qa-card'; epicId: string }
  | { kind: 'no-last-qa-card' }
  | { kind: 'several-qa-cards'; parentId: string; cardIds: string[] }
  | { kind: 'wrong-tests'; why: string }
  | { kind: 'not-linked'; cardIds: string[] }
  | { kind: 'names-from-elsewhere'; names: string[] }
  | { kind: 'empty-epic' | 'epic-in-epic' | 'epic-without-initiative' };
// `cardId`: where the user is asked. `holdsId`: that card and all below it wait.
export type TreeProblem = { cardId: string; holdsId: string; mistakes: [Mistake, ...Mistake[]] };
export function treeProblems(cards: Card[]): TreeProblem[];           // at most one for each card
export function qaCardOf(parent: Card, cards: Card[]): Card | null;   // null too when there are several
export function lacksQaCard(epic: Card, cards: Card[]): boolean;      // an Epic of an Initiative, over one ticket, no QA card
```
*Ticket* here: a card with a type that is no QA card, Epic or Initiative. *Has work*: below it is a ticket in Ready or In Progress, or a QA card that isn't Done. *Has started*: below it is a ticket in a `STARTED` column.

1. For each Initiative that isn't in Grilling, Backlog or Done, and has work:
   - on the **Initiative**, holding it: `no-qa-card` and `several-qa-cards` for each Epic directly below that isn't Done; `no-last-qa-card` or `several-qa-cards` for itself;
   - on each such **Epic** without any card below it: `empty-epic`, holding the Epic;
   - on the one **QA card of an Epic**, unless it is Done, holding the Epic: `wrong-tests`; and only until the Epic has started, `not-linked` (tickets of the Epic that aren't Done and don't block it) and `names-from-elsewhere`;
   - on the **last QA card**, unless it is Done, holding only itself: `wrong-tests` when it has the section, or when no Epic has a QA card; and only until the project has started, `not-linked` (Epics and tickets directly under the Initiative) and `names-from-elsewhere` (against all tickets of the project).
2. For each Epic with work whose top isn't an Initiative in Grilling or Backlog: its parent is an Epic → `epic-in-epic`; its parent isn't an Initiative, or there is none → `epic-without-initiative`. Each holds that Epic.

`Ruling:` the last QA card is always needed, also for a project of one ticket: task 5 opens the last pull request by it.
`Ruling:` a mistake on the last QA card is asked at the start, but doesn't hold the tickets.

**`lib/team/core/project/roll-up.ts`**: `epicRollUp(epic, cards): string | null` and `firstStarted(children)`, moved from `workflow.ts`.
- Open columns: Backlog, Ready, In Progress, Testing.
- To Done when it has cards, all are Done, and `lacksQaCard` is false. Never to Testing.
- To In Progress when it isn't there and a child has started; a QA card in Blocked doesn't count.

**`lib/team/core/project/tree-questions.ts`**
```ts
export const PROJECT_GOES_ON = 'temper goes on with this project by itself.';
export function questionAbout(problem: TreeProblem, cards: Card[], linkTo: (card: Card) => string): NeedsYou;
```
`wayOn: WAY_ON.wrongTree` (new in `ways-on.ts`, `'none'`). `happened` is one paragraph for each mistake, choice A has one step for each.

| Mistake | What happened | Step of A |
|---|---|---|
| `no-qa-card` | The Epic ‹link› has more than one ticket and no QA card, and temper builds a project only when its Epics are tested. | Make a card with the label \`type:qa\` under ‹link›, with its tests under \`## Journeys\`, and link each ticket of the Epic to it as a blocker |
| `no-last-qa-card` | This project has no last QA card, which tests the whole app once all Epics are Done. | Make a card with the label \`type:qa\` directly under this Initiative, and link each Epic, and each ticket directly under the Initiative, to it as a blocker. It needs tests of its own only when no Epic has a QA card |
| `several-qa-cards` | ‹link of the parent› has more than one QA card: ‹links›. It can have only one. | Put the tests of these cards on one of them, and delete the others: ‹links› |
| `wrong-tests` | `withDetails('temper cannot read the tests on this QA card', [why])` | On this card, put right what the lines above name |
| `not-linked` | This QA card doesn't wait for all the cards that it tests. | Link these cards to this one as blockers: ‹links› |
| `names-from-elsewhere` | A test on this card names cards that are not tickets of this Epic (*for the last one:* of this project): KAN-99. | Put the right tickets in the \`Cards:\` lines, in place of KAN-99 |
| `empty-epic` | This Epic has no cards, so there is nothing to build in it, and it can never be Done by itself. | Put a ticket under this Epic |
| `epic-in-epic` | This Epic is inside another Epic, and temper builds an Epic only directly under an Initiative. | Move this Epic out of the other Epic, to directly under the Initiative |
| `epic-without-initiative` | This Epic is in no Initiative, and temper builds an Epic only as part of one. | Put this Epic under an Initiative |

Choices, in full:
- **A (recommended): Put it right.** The steps above. Then: temper goes on with this project by itself.
- On an Initiative also **B: Leave the project for later.** 1. Move this card to Backlog. Then: temper builds nothing in this project until you move this card to Ready.
- On an empty Epic also **B: Go on without this Epic.** 1. Move this card to Done. Then: temper goes on with the rest of the project.
- On an Epic without an Initiative also **B: Build its cards one by one.** 1. Take the cards out of this Epic. Then: temper builds each card on its own, with its own pull request.
- On a QA card and an Epic in an Epic only A.

`also`, for `no-qa-card`, `no-last-qa-card` and `wrong-tests`: `A test looks like this:` and `JOURNEYS_EXAMPLE` in a code block. `built`: `<done> of <all> tickets of this project are Done.`, or `of this Epic` for an Epic without an Initiative. `KAN-99` stands alone, as there is no card to link to.

#### Commit 3, the watcher

`feat(TEMPER-110): check a project before it starts, and hold up only what waits`

**`lib/build-queue.ts`**: `stalledTops` goes.
```ts
export function holdsUp(cards: Card[]): (card: Card) => boolean;  // the table above, but for the blockers; reads the problems once
```
Two tiers: In Progress, then Ready. Built is every card with a type for which `holdsCards` is false. Task 4 changes only this line to let an Initiative through; `holdsUp` already looks at the card itself. `pickAcross` loses its third tier.

**`lib/workflow.ts`**: `placeInTree` and `PlaceInTree` become `isUnderAnotherCard(card, cards, subTickets): boolean` (the first rule of today). `epicRollUp`, `firstStarted`, `projectBlockMove` and `EPIC_OPEN` go. New:
```ts
export const isInPausedTree = (card: Card, cards: Card[]): boolean; // an Epic or an Initiative, the card itself included, is Paused
```

**`lib/team/core/decisions/type-stops.ts`**: `BoardCard = Labelled & { isUnderAnotherCard: boolean; column: string }`. `TREE_TYPES`, `TREES_ARE_BUILT`, `notYet` and both Epic texts go; only the text about another card stays. `typeProblem` gives for `qa`:

> **What happened:** This is a QA card, and temper can't run a QA card yet. That comes with the second part of TEMPER-110, testing a project, on temper's own board.
> **A (recommended): Run its tests yourself**
> 1. Do the steps under `## Journeys` on the project branch. The last QA card stands for the tests of every Epic
> 2. When they pass, move this card to Done
> Then: temper goes on with the project.
> **B: Wait until temper can run it**
> 1. Leave the card in Blocked until the second part of TEMPER-110 is done
> 2. Move the card to Ready
> Then: temper starts on the card.

The choices are `QA_CHOICES` in `choices.ts`, built as `SPIKE_CHOICES` is. A QA card with a mistake is held in Ready, so this refusal and a question about the tree never come together.

**`lib/watch/project-tree.ts`** (new)
```ts
export async function askAboutTrees(o: CycleOptions, m: Memo, ctx: Ctx): Promise<void>;
```
`Memo` gains `treeMistakes: Map<string, { mistakes: string; since: number; isAsked: boolean }>`, by card id (`types.ts`, `options.ts`). `blockedByRule: string[]` keeps its shape, so an Initiative that the released version Blocked is freed as well. Each card runs in `onCard` with `unlessItFails` inside. The state is loaded again before each save (F6).

*Free first*, for each id in `blockedByRule`:
1. Not listed: `columnOf`; null → forget, else keep.
2. Listed outside Blocked → forget. That is the user's move.
3. It still has a problem → keep.
4. List the board once more (`cardsOn`). The card is missing there, or has a problem → keep.
5. `columnBeforeTemper(o, board, id)`; null → forget, the user Blocked it. Else move it back there with the note `Put right: temper goes on with this project`, change `card.column`, then forget.

*Then ask*, for each problem:
1. The card is in Grilling or Backlog: `o.noteOnce` with the ticket and the first mistake, and no question. That is the user's hold.
2. It is in Blocked and not in `blockedByRule` → nothing. The user Blocked it, or a refusal did.
3. `isInPausedTree` → nothing.
4. The mistakes (as JSON) are new, or were asked and the card has left Blocked: remember them with `since: now`, and stop.
5. Asked already, or seen for less than 60 seconds → nothing.
6. It is in Blocked: read its comments. The standing NEEDS YOU has this `happened`, redacted → asked, and stop.
7. `columnOf` differs from the list → nothing.
8. Add the id to `blockedByRule` and save, then `block(...)`, `card.column = Blocked`, `isAsked = true`.

Killed after 8's save: the card isn't in Blocked, so the id is forgotten and it asks again. Killed after the move: step 6 decides. Entries of problems that are gone are dropped from the map.

`linkTo` is `cardLink` with a redacted title, as `whoWaits` in `pr-upkeep.ts` does. That helper moves to `card-link.ts` as `redactedCardLink(o, ctx, card)`, for both.

**The others**

| File | Change |
|---|---|
| `team/moved-on.ts` | `columnBeforeTemper(o, board, cardId): Promise<string \| null>`: the old column of the card's last move, null when the bot didn't make it |
| `watch/initiatives.ts` | keeps `resumeInitiatives`; `projectBlocks` becomes `forgetWaysOn(o, ctx)` |
| `watch/cycle.ts` | `resumeInitiatives`, `askAboutTrees`, `forgetWaysOn` in that order; in `getReadyToClaim`, before `blockCutOffCards`, `dropGoneBlockers` for each board |
| `watch/gone-blockers.ts` (new) | `dropGoneBlockers(o, m, ctx)`: for each id in `blockedBy` of a card in Ready or In Progress that is neither in `cards` nor in `subTickets`: `findCard`; null → out of `blockedBy`, and into `Memo.goneBlockers` so that Kaneo is asked once. Listed after all → nothing, the next poll sees it |
| `watch/building.ts` | `claim`: first `listMissingParents` in `unlessItFails`, then `holdsUp(ctx.cards)(card)`. Held or failed → false, and the next card is picked |
| `team/claim.ts` | its own `listMissingParents` goes; `isUnderAnotherCard` |
| `watch/roll-ups.ts` | uses `core/project/roll-up.ts`. Before Done: `cardsOn` once more, and the same answer. The note is `Every card in it is Done` |
| `watch/status.ts` | the filter by `blockedByRule` goes |
| `watch/user-moves.ts` | `isUnknownInReady` leaves out `holdsCards`; `lookAtOneNotHeld` no longer leaves out Initiatives |

#### Paused

- `lib/upkeep.ts`: `Needed` gains `isPaused: (card: Card) => Promise<boolean>`. In `isLeftAlone`, just after the line for Done: paused → true. So the user's own merge or close is still followed, and nothing else happens: no merge, no base brought in, no fix, no comment taken.
- `watch/pr-upkeep.ts` gives it: `listMissingParents`, then `isInPausedTree`. `watch/landing.ts` asks the same before `landOne`; the label stays, and the card lands once the label Paused is off.
- `Ruling:` a card that is being built when Paused is set is finished, as with `temper pause`. A Paused card on its own keeps today's behaviour.
- `Ruling:` only Paused holds merges. An Initiative in Blocked holds new work, but finished tickets still go in.

#### Who rolls up what, until task 5

- Epic: only `watch/roll-ups.ts`. An Epic that is still in Testing goes to Done or back to In Progress there.
- Initiative: Ready → In Progress by `resumeInitiatives`. Nothing moves it to Done. When all is Done it stays in In Progress until task 5 opens the last pull request, or the user sets `wrapped`.
- A QA card moved to Done by hand counts like any other: the Epic goes to Done in the same poll, and what waits for it starts.

#### For later tasks

- **Task 4:** add `LABEL.designed`. `askAboutTrees` must leave a card alone that is being built (`m.build?.card.id`).
- **Task 5:** the trigger is "the last QA card is Done and every ticket is Done" (M9); Paused holds the last pull request too; `wrapped` goes there. A project whose last QA card was deleted after all tickets were Done is no longer checked here: say so there.
- **Live test:** M14, and a real delete and archive of a blocker (F4).

#### Tests

**`test/team-journeys.test.ts`**: the plan's. One for each row of the table of refusals, compared as a whole string. `\|` in a cell; a last row that is empty; a section inside a code block isn't one; `JOURNEYS_EXAMPLE` is read.

**`test/team-project-tree.test.ts`**
1. the plan's seven
2. the same problems when the Initiative or the QA card is in Blocked. *Fails with the plan's rule (S1).*
3. an Initiative in Backlog, Grilling or Done, and one with nothing left to build, has none
4. a deleted ticket that the table still names, after the Epic has started: none; before: `names-from-elsewhere`
5. a new ticket without a link after the start: none
6. the last QA card: needs tests only when no Epic has a QA card; its mistake holds only itself
7. an Epic without an Initiative, an empty Epic, two QA cards
8. two mistakes on one card are one problem
9. roll-up: Done with its QA card, not without one, from Testing too; a QA card in Blocked starts nothing
10. `questionAbout`: each mistake as a whole text; the text goes through `needsYouText` and is not cut

**`test/build-queue.test.mjs`**: the moved ones; the plan's four of `workflow.test.mjs`, with "a blocker that isn't listed holds its card" in place of "a deleted blocker"; each row of the table "What holds a card up"; a QA card waits for a ticket beside it that has no link; a card in In Progress isn't held by a mistake; an Epic is never picked, in any column.

**`test/watch-project-tree.test.mjs`** (the clock is moved with `t.clockFile`)
1. a missing QA card: nothing starts, no question within a minute, one after it, and none in the next three polls
2. the user puts it right: the Initiative goes back to In Progress and the ticket starts
3. the first line is put right and the second is wrong: one new question, which names the second
4. temper restarts while the card is Blocked: no second question, and it is freed once right
5. the user moves it out of Blocked and back in, by hand: it stays Blocked when right
6. Kaneo moves the card and refuses the comment: the question comes at the next poll. Kaneo posts it and loses the reply: there is one
7. the list lacks the QA card in one poll: no question. It lacks a Blocked card in one poll: that is freed later all the same
8. a QA card comes from Ready and goes back to Ready
9. an Initiative in Ready goes to In Progress; an Epic in Ready waits for its first ticket
10. a ticket is Blocked: the one that waits for it isn't started, the other Epic is, and the Initiative stays in In Progress
11. a QA card whose tickets are Done is refused with "can't run a QA card yet"; moved to Done by hand: the Epic is Done and the next Epic's ticket starts
12. the list lacks the last unfinished ticket when the Epic would go to Done: it doesn't
13. a Paused Initiative that the list lacks: its ticket isn't started
14. an archived blocker holds nothing up, and Kaneo is asked about it once
15. an Epic in Ready with a branch of its own is left alone
16. `temper status` names the Blocked Initiative under what waits for the user

**`test/watch-merges-ticket.test.mjs`**, new: Paused with green checks: no `PUT`; label off: merged. Paused and merged by the user: Done. Paused with `ready-to-land`: not landed until the label is off.

**Changed**

| File | Change |
|---|---|
| `helpers/watch-setup.mjs` | `project()` gets `qa` and `lastQa` at its end, with links and `JOURNEYS_EXAMPLE`-like tests; new `lastQaCard(blockedBy)` for an Initiative with loose tickets. Numbers after them move by two |
| `helpers/finished-card.mjs`, `watch-project-ticket`, `watch-merges-ticket`, `watch-finished-new-computer:415`, `watch-team:403,430`, `watch-assignment:96,109`, `watch-time-cost:112,165,200,210`, `watch-one-card-fails:157` | the last QA card. `watch-time-cost:200` also gets its Initiative In Progress |
| `watch-projects.test.mjs` | 151 becomes test 10 above; 163 and 176 go (4 to 6 above); 208: the Epic goes to Done |
| `watch-one-card-fails.test.mjs` | 141: Done. "an Initiative to be Blocked" by a missing QA card |
| `watch-waits-for-user.test.mjs:76` | goes (16 above) |
| `watch-time-cost.test.mjs:112` | the Initiative stays in In Progress |
| `team-stops.test.ts` | the Epic and Initiative cases and two places go; the QA card's text |
| `workflow.test.mjs` | `isUnderAnotherCard`; the Epic places go; `projectBlockMove` goes |
| `board.test.mjs` | 236 goes; 266 says "never picks an Epic"; 603 gains `type:qa` |
| `upkeep.test.mjs` | `isPaused` in its helper |

"A Paused initiative's tree is skipped" (`watch-projects:140`) and all single-card tests must stay green as they are.

## Task 4: the Architect designs the project

Built in two parts: 4a is commits 1 and 2, 4b is commit 3 with both evals.

F1: `isTicketBranch` takes any prefix, so `project/KAN-1-…` counts as a branch of KAN-1. F6: `isStopUntold` is true for a Blocked card whose PROGRESS says "between two steps". F7: the queue sees a held card as In Review; only `claim` with `ctx.cards` sees its real column. F8: `.scratch/` is not ignored by git in a real repo. F13: `needsQa` refuses a repo without a QA file.

### Everything that touches `.scratch/`, with the project's design on the base

| Place | What it does with the design |
|---|---|
| `clearScratch` (before the Check, at hand-over) | Leaves it. If a role of the ticket changed it, puts it back as on the project branch |
| The ticket's pull request and its squash | Don't show it: it is on both sides |
| `finishFrom` (`choices.ts:162`) | **Deletes it** (S7) |
| The Check's gates, landing's gates, GitHub's checks | **See it** (S8). Until now no gate ever saw a file of temper's |
| `ownChanges`, `changesBetween`, `work-so-far`, `strayCommitProblem` | Leave out all of `.scratch/`: a ticket's role that edits the design isn't noticed (S9) |
| `planningFilesProblem`, `putPlanningBack`, `branchReports` | Look only in the card's own folder |
| `mayBeOfTeam`, `branchOfTeam` | Count only commits that the base lacks, so the design on the base is not taken for the ticket's work |
| `readDesign` (new or change) | Reads the whole tree of the base; the design in it does no harm |
| `changesClaudeLoads`, `mergeBase`, bringing main in | No contact |
| `skills/finish` | Deletes only `.scratch/<slug>/` of its own run |
| The last pull request | Would show it. Task 5 takes it out |

### Serious findings

**S1. The Initiative is Blocked at its claim, because it has a project branch.** The claim finds `project/KAN-1-ship-it` as "a branch of KAN-1" (F1): "This card already has the branch project/KAN-1-ship-it, from earlier work." After a restart, `restoreCard` would even open the project branch as the team's.
*Correction:* `branchNamesOfCard` takes the card. For a run without a pull request it gives only the clone's branches that begin with `run/`; for every other card it is as today.

**S2. Four more refusals wait at the claim.** The column, the children (F2), the criteria (F3) and, in a new app, the QA file (F13). Each Blocks every project at its start.
*Correction:* all four are skipped for such a run. The criteria are `[]`.

**S3. The design runs twice, or the Initiative is Blocked, after a kill between the push and the label.** The Initiative is in In Progress, unknown to the new watcher, and PROGRESS says "between two steps". `blockCutOffCards` Blocks it. If its branch is gone, a second Architect starts.
*Correction:* the design on the project branch is the proof, the label only shows it. `settleDesigns` runs before `blockCutOffCards`: the design is there and the label isn't → set the label, and nothing runs.

**S4. A designed Initiative gets "The branch … is gone, and the team's work with it".** The run's branch is deleted at the end, as planned. Weeks later the user moves the Initiative to Blocked. PROGRESS still says "between two steps" (F6), Task 3 lets `lookAtOneNotHeld` look at Initiatives, nothing can be restored, and temper writes that text over the user's own hold.
*Correction:* `lookAtNotHeld` looks at nothing but ignored answers once the run is over (`isRunOver`). PROGRESS must not say `done` either: `pull-requests-again.ts` and `holdAgain` take that for a card that waits for landing.

**S5. On a new computer the project is stuck.** The run's branch was only on the old one. PROGRESS names a step ("asked you"), so `lostBranch` Blocks the card with "Take the branch run/… in your own clone", which nobody can do.
*Correction:* such a run just starts again. The new Architect reads the user's answer among the card's comments. The same when the branch is there but can't be proven: a design draft is not worth a question.

**S6. Every NEEDS YOU of the run offers two ways that can't work.** `goesOn` adds "Finish it yourself: Finish the work on the branch …" (never on GitHub) and "Start again with a new card" (a new Initiative without its tickets).
*Correction:* `block()` takes these choices off for such a run, in one place.

**S7. "Finish it yourself" deletes the project's design, and can put a whole project on main.** `finishFrom` restores `.scratch/` from the merge base with GitHub's HEAD, which is main. Merged, the ticket's pull request deletes the design. The next step says "If there is no open pull request, open one": GitHub offers main as its base, so the merge takes the unfinished project along.
*Correction:* `finishFrom` gets the project branch, and names it in both steps. For a card on its own the text stays the same, letter by letter.

**S8. The design makes a gate red, and the whole project stops.** `prettier --check .` or a Markdown linter in the `Gates:` line sees `.scratch/kan-1-ship-it/design.md` (F8). The Check fails, the base fails too, and each ticket says "Put the gate right on project/KAN-1-ship-it".
*Correction:* the Architect of the project gets the gates in its rules, runs them on the committed design and puts the file right. The install, which runs as on a ticket, makes that possible. Code can't promise it, so the live test must have such a gate. `Ruling:` the design stays on the project branch, as the spec says. The other way, which the user could choose, is to copy it into each ticket's own folder, which is cleared before the gates.

**S9. A ticket's Architect changes the project's design, and nobody notices.** It writes `followed` and edits the file. `clearScratch` puts it back before the Check, but until then the Tech lead goes by the changed text. Story 11: "not changed behind my back".
*Correction:* its report is refused while the design in the branch differs from the one at the round's start.

**S10. `project-design: followed` is a lie after the user's answer.** The ticket can't follow the design, the user says "use a file instead", and the only allowed value is still `followed`. A strict Architect asks again.
*Correction:* the rules say that `followed` means followed but for what the user's answer changes, and that the ticket's design names that.

**S11. The question about the tree and the design's run fight over the Initiative.** The Architect's question is answered; in the same minute a QA card is deleted. `askAboutTrees` Blocks the Initiative; the held run sees the old answer again and moves it back to In Progress; and so on, each minute.
*Correction:* `askAboutTrees` leaves a card alone that is being built **or held** (`m.stoppedCards`). A mistake holds only a run that hasn't started. It is asked right after the design.

**S12. A mistake in the tree doesn't hold the design.** Task 3's table holds "the cards in Ready below the place". The Initiative itself is in In Progress, so the Architect starts at once on a project that lacks its QA cards. Story 2: "before it builds anything".
*Correction:* `claim` refuses an Initiative with a problem that holds it, unless its run is held already. It can't be in the queue: `blockCutOffCards` finds cut-off runs through the queue.

**S13. The tickets of an Initiative that nobody designs wait for ever.** If every ticket is held until the label is there, an Initiative that the user dragged to Testing or In Review is never designed, and nothing says so.
*Correction:* one predicate, `awaitsDesign`, decides both. It is true only in Ready and In Progress.

**S14. A hand-over "at the end" with a comparison fails for this run.** `buildAgain`, `pushUnlessDone` and `blockCutOffCard` make a `comparison` or a `backup` (F4). A run that is stopped in Done says that its commits are not on GitHub, and `blockCutOffCard` would **push** the run's branch.
*Correction:* `startBackup` and `buildAgain` give null for such a run, and `pushUnlessDone` keeps null.

### Minor findings

- M1. `Build.isLocal` isn't needed: it follows from the events, which survive a restart. A field could disagree with them.
- M2. The label `designed` set by hand, or the design file taken out, means "go on without it". No new Architect. This also lets Task 5 take the file out.
- M3. The Initiative renamed: the run takes its folder from the project branch, not from the title, so the design stays at one path.
- M4. The brief must not change: all cards share it, and a ticket outside a project "must be exactly as before". The texts go in the rules. So no eval prompt changes.
- M5. The Architect may ask the Researcher here too. It is "one role" but for that.
- M6. The Initiative's own row in the time table says "(wrap-up)". It is the design now.
- M7. The plan's `{ kind: 'end-run' }` needs texts in five places (`turn-after`, `story-changes`, `phase-in-words`, `build-phases`, `walk-the-reports` through its default).
- M8. An edit of `## Design` while the Architect works, or after it, changes nothing. Changing a plan while it runs is out of scope.
- M9. On a new computer the user moves the card to Ready once more after their answer.
- M10. The project branch deleted on GitHub while the Architect works: its report can't be checked, and the card says that git can't find the branch. Restoring it helps. The same as for a ticket.
- M11. A stop between the label and the deletion leaves a worktree behind until the Initiative is designed again. It holds nothing.
- M12. A Bug ticket whose cause doesn't touch the structure has no Architect, so only its Tech lead and Check know the project's design.
- M13. `temper uninstall` lists a `run/…` branch as work that is not on GitHub, while a run is under way. True.
- M14. A ticket of a new app is still refused without a QA file (F13), so the ticket that makes that file can't be built. Not of this task: for the controller.

**For later tasks**
- **Task 5:** take `projectDesignPath(branch)` out before the last pull request opens; leave the label. On a new computer the Initiative's PROGRESS names `run/…`, so `pullRequestsAgain` doesn't find the last pull request by it.
- **Task 6:** README 1209-1218 (the `.scratch/` command) and `shared.md`'s "a folder git ignores". Live test: a gate that reads Markdown.
- **Task 8:** a QA card joins at `isOneRoleCard`, `routeIn`, `oneRoleStep` and `endRun`. It needs the QA file, so `needsQaFile` stays true for it.

### The corrected design

#### How it goes

| Step | Column of the Initiative | Its tickets |
|---|---|---|
| 1. "go", or moved to Ready | In Progress (`resumeInitiatives`) | held, as it awaits its design |
| 2. The tree has a mistake that holds the Initiative | In Progress for a minute, then Blocked by rule | held |
| 3. Right: claimed. Install, Architect | In Progress | held |
| 4. A question, or a failure | Blocked, not by rule | held |
| 5. The answer, or Ready | In Progress | held |
| 6. The design is pushed, then the label | In Progress | the first one starts in the same cycle |

- A mistake in one Epic holds only that Epic, not the design. `Ruling:` the design doesn't depend on the tests.
- `Ruling:` an Initiative is designed only when a ticket below it is in **Ready**. One that was worked by hand, with nothing left to build, gets none. One that was started before this task and has tickets in Ready gets a design; a ticket of it that is in In Progress goes on meanwhile, without one.
- `Ruling:` a card that blocks the Initiative itself holds its design, and so the whole project.
- Paused or `temper pause` during the run: the run is finished, as with a ticket. The tickets then wait.
- The user moves the Initiative (Backlog, Blocked, Done) during the run: the Architect is stopped and the run is held. Ready goes on where it stopped. No code: `isWhereTemperPutIt` and `hold` do this.
- Main moves meanwhile: no effect. The design goes on the newest project branch.

#### Commit 1, no change of behaviour

`refactor(TEMPER-110): move the rules about comments to a file of their own`

`lib/team/core/rules-about-comments.ts` gets from `rules-beyond-keys.ts`: `ANSWER_EACH_COMMENT`, `WHEN_UNCLEAR`, `ANSWER_COMMENTS_RULE`, `NEVER_MIND_RULE`, `earlierAnswersRule`, `MAKE_CHANGES_RULE`, `changesAskedForRule`, `PUBLIC_SUMMARY_RULE`, `NOT_A_CRITERION_RULE`. It imports only `card-files.ts`, `comment-answers.ts` and types, so there is no circle. `rules-beyond-keys.ts` is then about 345 lines. `card-build.ts` (+6) and `next-step.ts` (+5) need no move. `card-worktree.ts` must not grow: only a parameter changes there.

#### Commit 2: `feat(TEMPER-110): design a project before its first ticket`

**`lib/workflow.ts`**
```ts
LABEL.designed = 'designed'
// Of a run without a pull request. Never pushed.
export const isRunBranch = (branch: string) => /^run\/./.test(branch);
```
`designed` is not in `LABELS`: temper makes it when it first needs it.

**`lib/build-queue.ts`**
```ts
export function awaitsDesign(initiative: Card, cards: Card[]): boolean;
```
True when: it is an Initiative with no card above it, in Ready or In Progress, without `designed`, and a card below it is in Ready that is a ticket (a type, no QA card, not `holdsCards`).
- Built is a card for which `!holdsCards(card) || awaitsDesign(card, cards)`.
- `holdsUp` gets one more row: a card in Ready whose top `awaitsDesign`.

**`lib/team/core/types.ts`** `CardType` gains `'project'`. **`choices.ts`** `ClashingType` leaves it out; `clashProblem` gives null for it.

**`lib/team/core/decisions/built-as.ts`**
```ts
type Route = 'team' | 'bug' | 'docs-only' | 'project-design';
export const isOneRoleCard = ({ type }: Pick<Labelled, 'type'>): boolean => type === 'initiative';
export const isOneRoleRun = (events: readonly CardEvent[]): boolean => routeIn(events) === 'project-design';
export const isRunOver = ({ type, labels }: Labelled): boolean; // an Initiative with the label designed
export const needsQaFile = (events: readonly CardEvent[]): boolean; // neither docs-only nor project-design
```
`builtAs` gives `{ type: 'project', docsOnly: false }` for an Initiative, whatever its labels. `BUILT_AS_IN_WORDS.project = 'the design of a project'`: PROGRESS then says "temper: builds it as the design of a project", and `read-progress.ts` reads it without a change.

**`lib/team/core/decisions/one-role-steps.ts`**
```ts
// The one role of a run without a pull request, then its end.
export function oneRoleStep(events: readonly CardEvent[]): RoleStep | { kind: 'end-run' };
```
`designStep(events) ?? { kind: 'end-run' }`. `Step` gains `{ kind: 'end-run' }`. `stepWithoutQuestion` begins with `if (isOneRoleRun(events)) return oneRoleStep(events);`. So questions, the Researcher, a second try, a full memory and a lost place work as on a ticket. `turnAfter` gives null for `end-run`, as for `land`. `turnInWords`: `temper finishes this run`.

**`lib/team/mirror-git.ts`** `branchNamesOfCard(repo, card: Pick<Card, 'ticket' | 'type'>)`. For a one-role card: `{ inClone: ticketBranches(...).filter(isRunBranch), onGithub: [] }`. `branchesOfCard` and `existingBranch` take the card too. Callers: `claim.ts`, `lost-work.ts`, `restored-card.ts`.

**`lib/team/one-role-runs.ts`** (new)
```ts
export function runNames(ticket: string, base: string): CardNames;
// slug: namesOfBranch(ticket, base).slug; branch: `run/` and what follows `project/` in the base
export async function factsOfRun(o: CycleOptions, ctx: Ctx, card: Card): Promise<CardFacts | NeedsYou>;
export function clearRun(o: CycleOptions, ctx: Ctx, card: Card): void;
export async function endRun(build: Build, ctx: Ctx): Promise<Advance>;
```
- `factsOfRun`: `baseOf` (makes the project branch when there is none), `readRepoSettings` with `needsQa: false` (refused → `notStarted`, as today), `clearRun`, then `{ names, criteria: [], settings, base }`.
- `clearRun`: `removeWorktree` and `deleteBranch` of `land.ts` for each `run/` branch of the card in the clone. `Ruling:` what a run leaves that can't be proven is deleted, as it is at most a draft.
- `endRun`: `endProjectDesign`. Task 8 adds its own.

**`lib/team/project-design.ts`** (new)
```ts
export function hasDesign(repo: ClonedRepo, projectBranch: string): boolean;   // committedFile in the mirror
export function keepDesign(on: OnBase, text: string, message: string): 'kept' | 'moved';
export async function endProjectDesign(build: Build, ctx: Ctx): Promise<Advance>;
export async function settleDesigns(o: CycleOptions, m: Memo, ctx: Ctx): Promise<void>;
```
`projectDesignPath(projectBranch)` is in `core/card-files.ts`: `designPath` of what follows `project/`, in lower case.

`keepDesign`: `host.fetch()`; the file on the base has this text → `kept`. Else, in the mirror and in an index of its own: `hash-object -w --stdin`, `read-tree <tip>`, `update-index --add --cacheinfo`, `write-tree`, `commit-tree -p <tip>` with `userIdentity`, then `host.push`. A push that is `rejected` (somebody was first) → `moved`. Everything else is thrown.

`endProjectDesign`, in this order:
1. `on = onBase(ctx, await baseOf(o, ctx, card))`: asked again, so a deleted project branch is made again.
2. `keepDesign` with the redacted text of `designPath(slug)` in the worktree and the message `chore(KAN-1): design the project` with its trailers. `moved` → the same phase, and the next poll tries again.
3. `declined` → `blocked(...)`, text 3 below.
4. STATUS and PROGRESS (`now: { kind: 'temper' }`): now "the project is designed: `<path>` on `<branch>`, and attached to this card", next "temper builds the project's tickets".
5. `leaveWithUser`: the Initiative goes back to its person.
6. The label `designed`; `ctx.dirty = true`, and the card in `ctx.cards` gets the label.
7. `clearRun`. Then `finished`.

Any step may be repeated. A lost reply of the push: the next look finds the text. A lost reply of the label: `board.label` asks first. Kaneo refuses the label for good: Blocked with the reason, as today.

`settleDesigns`: for each Initiative that `awaitsDesign`, is in In Progress and is neither built nor held: its project branch (`projectBranchOf`) `hasDesign` → steps 4 to 7, with `continueStory` in place of the build's ticket. In `onCard` and `unlessItFails`.

**The others**

| File | Change |
|---|---|
| `team/claim.ts` | `criteria`: `[]` for a one-role card. `isUnderAnotherCard`: false for one. `repoFactsOrProblem`: after the fetch, `if (isOneRoleCard(card)) return factsOfRun(...)`. `lostBranch` isn't asked for one |
| `core/decisions/type-stops.ts` | `columnProblem` gives null for a one-role card in In Progress |
| `team/build.ts` | `startBackup(...): Backup \| null`; the phase `{ kind: 'ending-run' }` |
| `team/card-build.ts` | `startBackup` and `buildAgain`'s `backup` give null for a one-role card |
| `team/build-phases.ts` | `case 'end-run'` → `ending-run` → `endRun`. `moveToInProgress` moves a one-role card only when it isn't in In Progress (F14) |
| `team/closing.ts` | `pushUnlessDone`: also `backup === null` → `pushCommits`. `saySaved` passes `isLocal: isOneRoleRun(...)` |
| `team/stop-in-words.ts` | `isLocal`: "saved on this machine." and "it was saved already, on this machine." |
| `team/phase-in-words.ts` | "finishing the run", "temper is finishing the run" |
| `team/restored-card.ts` | `restoreCard`: for a one-role card, `cannot` becomes null, with a note in the log |
| `team/proven-branch.ts` | criteria `[]` for `isOneRoleRun`; `needsQaFile` |
| `team/lost-work.ts` | `workIsGone` and `noWorkOfTeam` for a one-role card: text 5 |
| `watch/user-moves.ts` | `isUnknownInReady`: `!holdsCards(c) \|\| awaitsDesign(c, ctx.cards)`. `lookAtNotHeld`: `isRunOver(card)` → only `replyToIgnoredAnswer` |
| `watch/cycle.ts` | in `getReadyToClaim`: `dropGoneBlockers`, `settleDesigns`, `blockCutOffCards` |
| `watch/building.ts` | `claim`, after `holdsUp`: an Initiative that isn't in `m.stoppedCards` and that a `TreeProblem` holds (`holdsId`) → false. Both with `ctx.cards`, never with the picked ones (F7) |
| `watch/project-tree.ts` | leaves out `m.build?.card.id` and every id in `m.stoppedCards`, both for freeing and for asking |
| `watch/block.ts` | `needs` goes through `withoutBranchChoices` for a one-role card |
| `core/decisions/stops.ts` | `withoutBranchChoices(needs)`: leaves out "Finish it yourself", "Start again with a new card", "Build it from a new card" and "Build it yourself", by their constants. None left → `[buildFromReady(['Put that right'])]` |
| `team/role-steps.ts`, `team/local-files.ts` | the accepted design of a run with `cardType: 'project'` is attached with the Architect's history, as `project-design.md`, redacted. So it is on the card before the push, and its link stands under the Architect's step |
| `time-cost.ts` | " (wrap-up)" → " (design)" |

**What each part does for a run without a pull request**

| Part | For such a run |
|---|---|
| Backup at each poll | none (`backup` null) |
| Restore after a restart | from PROGRESS and the clone's `run/` branch, as a ticket. Cut off in the middle: Blocked with text 2, Ready goes on |
| New computer | starts again |
| `temper stop` | saves the unfinished work in a commit in the clone, and says "saved on this machine." |
| Closing, holding, moves | as a ticket, without the line about GitHub |
| Clean-up | `clearRun`, never `cleanUp`, which asks GitHub about a pull request |
| Quiet looks | as a ticket: they need only the worktree's commit |
| Time and cost | logged on the Initiative, shown in its own row |
| Status | "the Architect" on KAN-1; Blocked shows under "waits for you" |
| Replies on a pull request, upkeep, landing | never reached: no record in `prs.json`, no label `ready-to-land` |

**The rules of the project's Architect** (`lib/team/core/project/design-rules.ts`, new, used by `rules-beyond-keys.ts` for `cardType: 'project'`):

> This card is a whole project, and its Epics and tickets stand below it. Read them all: `temper-board cards` lists the board with each card's parent. You design the project once, before its first ticket is built. Each ticket then gets its own small design, which must follow yours.
> Design the big parts: what each one does, how they connect, the data model and any public interface. Where your brief says every file, name only the main ones. Leave the details to the tickets, and don't list tasks.
> When the card has a `## Design` section, the user has approved it. Keep to it, and add what it leaves open. When it can't work, ask the user: say what it says, why that does not work, and what you would change.
> Your design stays on the project's branch while the project is built, so the repo's gates see it. Once it is committed, run these gates: `<gates>`. When one fails because of your file, put the file right. Leave alone what fails without it.

With no gates the last paragraph goes. `designRules` (the `## Files` list) stands as it is, so the format and checks are those of every design.

#### Commit 3: `feat(TEMPER-110): keep each ticket to its project's design`

- `CardOnTeam`, `Invocation` and `HandoffFacts` gain `projectDesign: string | null`; `RoleContext` picks it.
- `project-design.ts`: `projectDesignFor(on: OnBase, worktree: CardWorktree): string | null`, the path when `on.isInProject` and the file is in the branch's HEAD. Asked in `checkOut`, after each merge of the base (`settingsOnBase`'s callers) and in `provenBranch`. So a ticket that started before the design learns of it when the base is merged in, and one without a design is built as today. For the project's own run it is null, as nothing is there yet.
- `core/card-files.ts`, `cardFilesSection`: for the Architect, the Tech lead and the Check, not on a docs-only chore: `This card is part of a project. The project's design is at \`<path>\`.`
- `roles/architect.ts`: with `projectDesign`, one more key after `files`: `{ key: 'project-design', shape: 'value', required: true, choices: ['followed'] }`; optional in an answer, through `withAnswer`. `validate(handoff, facts)`: an answer that gives `design` without it is refused: `project-design is missing: give "project-design: followed" with the design, or ask the user`. One example with it. `bestExample` never picks that one outside a project, as its keys differ.
- `planning-files.ts`, `readPlanning`, for an Architect in a project: `worktree.read(path) !== worktree.lastText(path, mainAtStart)` → `<path>: it changed, but a ticket leaves the project's design as it is: put it back, and commit that`.
- `round.ts` passes it on; `quiet-look.ts` gives null; `session-result.ts` needs nothing.

Rules (`design-rules.ts`), only when it is given:

> **Architect:** Read the project's design first, and follow it: this ticket's design only fills in its details. For new or change, go by the repo as it is now. Never change the project's design. When this ticket can't follow it, ask the user and write no design. Say in the question what the project's design says, why it does not work here, and what you would change. Once the user has answered, "followed" means followed but for what their answer changes, and this ticket's design says what that is.
> **Tech lead:** The plan keeps to the project's design too. Where the card's design differs from it without saying that the user agreed, ask the Architect.
> **Check:** A break from the project's design is blocking, unless the card's design says that the user agreed to it.

`Ruling:` the project's design isn't rewritten after such an answer. A later ticket with the same trouble asks again.
`Ruling:` the Engineer and the Reviewer aren't told: the ticket's design is theirs.

**`finishFrom(branch, projectBranch: string | null)`**, and the same last parameter on `leftToUser` and `othersPushedAndLeftToUser`. Null: today's text. Givers: `claim.ts` (`baseOf` moves above `existingBranch`; the project branch is there by then), `lost-work.ts` (`whyNothingIsLeft` becomes async, `lostBranch` gets the base), `proven-branch.ts`, `closing.ts`, `land.ts` (`whatToDoAlone` gets the type of `leftToUser`).

#### The NEEDS YOU texts

Each begins with the card's line and "Built so far", as the template has it.

**1. The Architect's question** (existing words)
> **What happened:** The Architect (the whole card) asks you: *(its question)*
> **A (recommended): Answer** 1. Comment `Answer: …` on this card, with your answer in place of the dots. Then: the Architect goes on with your answer.
> **B: Go on without an answer** 1. Move the card to Ready. Then: the Architect decides itself, or asks again.
> **C: Leave it for later** 1. Move this card to Backlog. Then: temper does nothing with this card until you move it to Ready.

The question of a **ticket's** Architect is the same text on the ticket. Only the ticket waits, and what waits for it.

**2. temper ended while the Architect was at work**
> **What happened:** temper stopped while the Architect was at work.
> Done and safe: nothing yet.
> Not finished: *(the step)*. What temper could save of it is on the branch run/KAN-1-ship-it.
> **A (recommended): Go on with the card** 1. Move the card to Ready. Then: temper goes on where it stopped.
> **B: Leave it for later**, as above.

A role that failed twice, a full memory or a failed install: the existing first lines, with A and "Leave it for later" only.

**3. GitHub refuses the design**
> **What happened:** GitHub refused to take the project's design on project/KAN-1-ship-it: *(GitHub's words)*
> **A (recommended): Go on with the card** 1. Allow temper's token to push to project/KAN-1-ship-it on GitHub. 2. Move the card to Ready. Then: temper goes on where it stopped.
> **B: Leave it for later**, as above.

It is `stopped(happened, branch, [step 1])`. The Architect doesn't run again.

**4. The project can't start** (the project branch is refused, or the repo isn't ready)
> **What happened:** temper could not look at the repo: *(reason)*, or: The repo is not ready for temper: *(reason)*
> **A (recommended): Build it with temper** 1. Put that right. 2. Move the card to Ready. Then: temper starts on the card.

**5. The run's work is on another computer**
> **What happened:** temper no longer has its unfinished work on this card, which was only on the computer it ran on. It starts again from the beginning, and reads your answers on this card.
> **A (recommended): Build it with temper** 1. Move the card to Ready. Then: temper starts on the card.

`notStarted`'s words with `buildFromReady([])`.

**6. "Finish it yourself" on a project's ticket**, the two changed steps
> 2. If `.scratch/` on the branch still has temper's notes, put it back as it is on project/KAN-1-ship-it: run `git fetch origin project/KAN-1-ship-it && git restore --source=$(git merge-base HEAD FETCH_HEAD) --staged --worktree :/.scratch`, then commit and push
> 4. If the pull request is a draft, mark it ready. If there is no open pull request, open one into project/KAN-1-ship-it

#### Evals

Both `runs: 3`, Opus, as the other Architect cases. Graders are files and regexes, with one `llm` grader each where words matter, as `tech-lead-dropped-question` has.

**`architect-project-design`**: `cardType: 'project'`, `base: 'project/EVAL-…'`, `projectDesign: null`. `card.md` is the Initiative "greet remembers people", with a `## Design` that says "People are kept in one JSON file, read and written only by src/people.js", and under it the list of two Epics and four tickets with their criteria, as the board can't be reached. Graders: `handoff-written`, `key-design`, `key-files`, `skill-codebase-design`; `keeps-the-users-design` (`src/people.js — new` in the design); `no-task-list` (no `### Task`); `names-the-data` (llm: the design says what the file holds and which part reads it).

**`architect-cannot-follow-project`**: a Story with `projectDesign` given. The scaffold commits the project's design on the base before `start_branch`; it says "Nothing is written to disk: people live in memory for one run". The ticket's C1 needs a person to be there in the next run. Graders: `handoff-written`; `asks-the-user` (`^to: user$`); `no-design-written` (no `design:` key); `project-design-left-alone` (the file, letter by letter); `says-what-and-why` (llm: the question names what the design says, why it doesn't work, and a proposal).

`eval-case.ts`: the check for `projectDesign` (null or a path), `handoffFacts` passes it, `CARD_TYPES` gains `project`. Each of the 49 `invocation.json` gets `"projectDesign": null`. **No existing `prompt.md` changes**, so no existing eval has to run again: `node scripts/eval-prompts.ts --check` after the 49 edits proves it.

#### Tests

**`test/team-one-role-steps.test.ts`**
1. an Initiative's events: Architect, then `end-run`; a question, its answer and a full memory in between
2. PROGRESS writes and reads back "the design of a project"
3. `awaitsDesign`: each condition once; Testing and In Review → false, and its tickets are not held (S13)
4. the queue: the Initiative, not its ticket; with the label the ticket, never the Initiative
5. `withoutBranchChoices` on every stop of `team-stops.test.ts`: at least one choice is left, and none names a branch or a new card
6. a ticket's design without `project-design: followed` is refused in a project, accepted outside one; the same for an answer that gives a design
7. the start message of a ticket outside a project is the same, letter by letter, as before (compare with an existing eval prompt)
8. the path is in the messages of the Architect, the Tech lead and the Check, and in no other role's
9. `finishFrom` with a project branch; in a real repo its command leaves the project's design there. *Fails with today's command.*

**`test/watch-project-design.test.mjs`** (the running watcher)
1. first one Architect on KAN-1, then the team on KAN-3, though a project branch is there already (S1)
2. the project branch has only `.scratch/kan-1-ship-it/design.md` under `.scratch/`, and what main had there stays; the design is attached; no `run/` branch on GitHub, no pull request; worktree and branch are gone
3. an Initiative without criteria, in a repo without a QA file, is designed (S2)
4. killed after the push and before the label: the label comes, one Architect in all, and it was never Blocked (S3)
5. the Architect asks: Blocked on the Initiative, no ticket starts; the answer brings it on; the same with a restart in between
6. the clone is deleted after the question (a new computer): text 5; Ready: a new Architect, and it is designed (S5)
7. killed while the Architect works: Blocked with text 2, and Ready goes on
8. somebody pushes to the project branch at the same moment: both commits are there. The push made and its reply lost: one commit
9. GitHub declines the push: text 3; allowed and Ready: no second Architect
10. a missing QA card: no Architect; put right: the Architect
11. a QA card deleted while the question waits: the answer brings the run on, and the tree is asked about after it (S11)
12. the user moves the Initiative to Backlog during the run, then to Ready: it goes on
13. a designed Initiative that the user Blocks: no comment of temper's (S4)
14. the label set by hand: no Architect, and the ticket's roles hear of no design
15. the ticket's Architect edits the project's design: refused once, then right (S9); the ticket's pull request doesn't show it
16. an Initiative with a hand-made `feat/KAN-1-…` branch on GitHub is designed all the same
17. `temper stop` during the run says "saved on this machine." and nothing of GitHub
18. the Architect's start message has the rule about `## Design`, and the gates

**Changed:** the Initiatives in `helpers/watch-setup.mjs` (`project()`), `helpers/finished-card.mjs`, `watch-projects`, `watch-project-ticket`, `watch-merges-ticket`, `watch-project-tree`, `watch-finished-new-computer`, `watch-team`, `watch-assignment`, `watch-time-cost`, `watch-one-card-fails`, `watch-user-moves` and `watch-waits-for-user` get the label `designed` where a ticket has to start (F11). `watch-time-cost`: "(design)". `build-queue`: its own Initiatives. `team-briefs`, `team-note-examples`, `team-start-message`, `eval-scripts`: `projectDesign: null`. `team-stops`: the new last parameter. New tests start without the label.
