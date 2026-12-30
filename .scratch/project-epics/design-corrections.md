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

