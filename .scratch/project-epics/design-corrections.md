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

