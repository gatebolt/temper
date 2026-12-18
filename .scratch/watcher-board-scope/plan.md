# Watch list: limit a watcher to some workspaces or boards — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `watch` list in `~/.config/temper/watch.json` limits a watcher to the linked boards it names. The list is set with `temper boards` and shown by `temper status`. `/temper:setup` stops lower-casing new keys.

**Architecture:** One pure module, `lib/watch-list.ts`, parses entries and resolves them against what the bot can see. The watcher's board-opening step, the new `temper boards` command and `temper status`/`install` all go through that resolver, so they always agree. With no `watch` key, every path behaves as today.

**Tech Stack:** TypeScript on Node (type stripping), `node:test`, the fake Kaneo (`test/helpers/fake-kaneo.mjs`), the fake VM (`test/helpers/fake-vm.ts`) and fake web (`test/helpers/fake-web.ts`).

**Spec:** `.scratch/watcher-board-scope/spec.md`

## Global Constraints

- With no `watch` key, behaviour is exactly as today: same boards, same requests, same output, apart from status's new `Builds from: all boards` line.
- Strict: a `watch` that is not a non-empty array of `<workspace>/<board>` strings is refused. It is never treated as "all".
- Matching is case-sensitive. The board side is the Kaneo project slug exactly as stored (`row`, `TEMPER`). The workspace side is the workspace name exactly as Kaneo has it. `*` is only ever a whole side.
- No secrets in watch.json.
- Commits: subject line only, with no body and no trailer (not even Co-Authored-By); lowercase, at most 80 characters, saying what changed; one logical change per commit, and each commit passes its gates.
- Out of scope: claiming cards, ticket-case changes in logs/branches/prune, prune behaviour, sandbox.

## Review Focus

- **Two workspaces with the same name:** `Same/*` matches the linked boards in both, and `Same/KEY` matches KEY in either. No error. (Task 1 test.)
- **A board slug that exists only in another case** (`GateBolt/ROW` when Kaneo has `row`): this is the "no board" problem, and the message names the board as given. It never matches. (Task 1 test.)
- **A malformed watch.json mid-run** (a hand edit leaves `"watch": []`): the next cycle's settings read throws, and the watcher stops rather than building everything. (Task 2 test.)
- **The current card finishing before a mismatch is seen:** the list is resolved only when boards are opened at the start of a cycle, so a card in progress is never cut off. (Task 2 test, where an entry breaks between cycles.)
- **`temper boards` with watch.json as a link, or unreadable:** it refuses and writes nothing, as `temper sandbox` does. (Task 3 test.)

---

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:feature`, which checks the branch and opens the pull request. temper's
finish takes the place of `superpowers:finishing-a-development-branch` here.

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

---

### Task 1: The watch list: parse, read and resolve

**Files:**
- Create: `lib/watch-list.ts`
- Modify: `lib/board.ts` (`listLinkedProjects`, near line 591), `lib/watch.ts` (`DEFAULT_SETTINGS`, `readWatchSettings`, near lines 184 and 258)
- Test: `test/watch-list.test.mjs` (new), `test/watch.test.mjs` (the `readWatchSettings` tests near line 750)

**Interfaces:**
- Produces, in `lib/board.ts`:
  - `export type SeenProject = { id: string; name: string; slug: string; workspaceId: string; github: string | null }`
  - `export type SeenWorkspace = { id: string; name: string; projects: SeenProject[] }`
  - `export async function listSeen(client: Client): Promise<SeenWorkspace[]>`: every workspace the caller has joined, with all its projects, linked or not.
  - `listLinkedProjects(client)` is rebuilt on `listSeen`, with the same return shape and order as today.
- Produces, in `lib/watch-list.ts`:
  - `export type WatchList = string[] | null`, where null means no `watch` key (all boards)
  - `export function parseWatchList(given: unknown): WatchList`: `undefined` → null; otherwise throws `Error` with messages starting `~/.config/temper/watch.json: watch` (see the test)
  - `export function resolveWatchList(list: WatchList, seen: SeenWorkspace[]): { boards: LinkedBoard[]; problems: string[] }`, where `LinkedBoard = { id, name, slug, workspaceId, github: string }`, the same shape as `listLinkedProjects` items. With a null list, `boards` is every linked board in `seen` order and `problems` is empty. Otherwise `boards` is the union of the matches, deduplicated by id in `seen` order, plus one problem per entry that matched no linked board.
  - `export function watchListText(list: WatchList): string`: `'all boards'` or the entries joined with `', '`
- Produces, in `lib/watch.ts`: `readWatchSettings()` returns a `watch: WatchList` field (null by default).

- [ ] **Step 1: Write the failing resolver and parser tests** in `test/watch-list.test.mjs`, using this `seen`:

```js
const seen = [
  { id: 'w1', name: 'GateBolt', projects: [
    { id: 'p1', name: 'temper', slug: 'TEMPER', workspaceId: 'w1', github: 'o/temper' },
    { id: 'p2', name: 'rowember', slug: 'row', workspaceId: 'w1', github: 'o/rowember' },
    { id: 'p3', name: 'notes', slug: 'NOTE', workspaceId: 'w1', github: null },
  ] },
  { id: 'w2', name: 'temper-rig', projects: [
    { id: 'p4', name: 'rig', slug: 'rig', workspaceId: 'w2', github: 'o/rig' },
    { id: 'p5', name: 'empty', slug: 'EMP', workspaceId: 'w2', github: null },
  ] },
];
```

Tests and their assertions:
- `null list resolves to every linked board`: board ids `['p1','p2','p4']`, no problems.
- `entries are unioned and deduplicated`: `['GateBolt/*','*/TEMPER','temper-rig/rig']` → `['p1','p2','p4']`.
- `star on the board side`: `['GateBolt/*']` → `['p1','p2']`. `star on the workspace side`: `['*/rig']` → `['p4']`. `['*/*']` → `['p1','p2','p4']`.
- `matching is case-sensitive`: `['GateBolt/ROW']` → no boards, problems `['GateBolt/ROW: no board ROW in GateBolt']`. `['gatebolt/*']` → `["gatebolt/*: the bot hasn't joined a workspace named gatebolt"]`.
- `each kind of bad entry has its own reason`, in one call with `['GateBolt/TEMPR','Nowhere/X','GateBolt/NOTE','temper-rig/*','*/NOPE']`. Problems, exactly, in entry order:
  - `'GateBolt/TEMPR: no board TEMPR in GateBolt'`
  - `"Nowhere/X: the bot hasn't joined a workspace named Nowhere"`
  - `"GateBolt/NOTE: board NOTE in GateBolt isn't linked (no GitHub: line)"`
  - `'temper-rig/*: no linked board in temper-rig'` (a fixture variant without p4, so temper-rig has only the unlinked EMP)
  - `"*/NOPE: no board NOPE in any workspace the bot has joined"`
  
  Put the `temper-rig/*` case in its own call on a `seen` copy without p4.
- `two workspaces with one name both match`: add `{ id: 'w3', name: 'GateBolt', projects: [{ id: 'p6', slug: 'GAT', github: 'o/gat', ... }] }`, then `['GateBolt/*']` → `['p1','p2','p6']`, and `['GateBolt/GAT']` → `['p6']` with no problems.
- `parseWatchList` accepts `['GateBolt/*']`, returns null for `undefined`, and throws for each of: `[]` (`/watch must list at least one entry/`), `'*/*'` and `{}` (`/watch must be a list/`), `[3]` (`/watch entries must be strings/`), `['GateBolt']`, `['a/b/c']`, `['/x']`, `['x/']` (each `/watch entry "…" must be <workspace>\/<board>/`), and `['Gate*/x']` (`/\* must be a whole side/`).
- `watchListText`: null → `'all boards'`; `['GateBolt/*','temper-rig/rig']` → `'GateBolt/*, temper-rig/rig'`.

In `test/watch.test.mjs`, extend the `readWatchSettings` tests: the default object gains `watch: null`. `{"watch":["GateBolt/*"]}` reads back as `['GateBolt/*']`. `{"watch":[]}` throws `/watch must list at least one entry/`.

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `node --test test/watch-list.test.mjs test/watch.test.mjs`
Expected: FAIL. `lib/watch-list.ts` is missing, and the default settings have no `watch` field.

- [ ] **Step 3: Implement `listSeen` in `lib/board.ts`, rebuild `listLinkedProjects` on it, write `lib/watch-list.ts`, and add `watch: parseWatchList(given.watch)` in `readWatchSettings`.**

`listSeen` uses `listWorkspaces` and the existing `/project?workspaceId=` call, with `githubOf(description)` (null when absent). Board-side matching compares `slug` exactly. Workspace-side matching compares `name` exactly.

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `node --test test/watch-list.test.mjs test/watch.test.mjs test/board.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/watch-list.ts lib/board.ts lib/watch.ts test/watch-list.test.mjs test/watch.test.mjs
git commit -m "add the watch list setting and resolve it against what the bot sees"
```

### Task 2: The watcher builds only from the watch list

**Files:**
- Modify: `lib/watch.ts` (`Options`/`resolveOptions` near line 318, `openBoards` near line 819)
- Test: `test/watch.test.mjs`

**Interfaces:**
- Consumes: `listSeen`, `resolveWatchList` and `watchListText` from Task 1, plus `readWatchSettings().watch`.
- Produces: `o.watch: WatchList` on the watcher's options, read every cycle as the other settings are.

- [ ] **Step 1: Write the failing tests** in `test/watch.test.mjs`. Use the existing `setup({ appIn: 'ws2', cards, other, ... })` helper, which makes boards in `ws1` ("Home") and `ws2` ("Other"). Write watch.json in the test's home the way the existing `readWatchSettings` tests do.
- `a watch list keeps the watcher off other boards`: with `watch: ['Other/<app slug>']` and a Ready card on each board, the card on the listed board is built. The other board's card stays in Ready. The fake Kaneo records no request to the other board's tasks or columns, and no rights check for ws1 (assert on the fake's request log, as the rights tests do).
- `no watch key builds every board as today`: the same setup without the key builds both cards.
- `a bad entry stops the watcher at start-up`: with `watch: ['Home/NOPE', 'Nowhere/*']`, `runWatcher` posts `watch: bad entry — Home/NOPE: no board NOPE in Home` and `watch: bad entry — Nowhere/*: the bot hasn't joined a workspace named Nowhere`, then `watch: refused — …` (the refusal message says the watch list in ~/.config/temper/watch.json has 2 bad entries; fix it with temper boards). It throws `WatchRefused`. No card is moved.
- `an entry that stops matching mid-run stops the watcher after the current card`: the first cycle builds a card on the listed board. Before the second cycle, change that project's slug in `fake.state.projects`. The second cycle refuses with the bad-entry line, and the first card's build is complete (it moved to its next column).
- `a watch list made malformed mid-run stops the watcher`: write `{"watch": []}` between cycles. The next cycle stops with the settings error, and nothing is built from any board.

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `node --test --test-name-pattern="watch list|bad entry|stops matching|watch key" test/watch.test.mjs`
Expected: FAIL. The other board's card gets built, and there's no refusal.

- [ ] **Step 3: Implement.** In `resolveOptions`, set `o.watch = settings.watch`. In `openBoards`, replace `listLinkedProjects(o.client)` with `listSeen(o.client)` and then `resolveWatchList(o.watch, seen)`. When there are problems, post `watch: bad entry — <problem>` for each, then `throw new WatchRefused(\`the watch list in ~/.config/temper/watch.json has ${n} bad ${n === 1 ? 'entry' : 'entries'}; fix it with temper boards\`)`. `runWatcher`'s existing catch refuses and stops. Iterate `boards` where the loop iterated linked projects. The `seen` set used to prune `m.waiting`/`m.skipped` covers only the resolved boards. Then grep `lib/watch.ts` and `lib/keys.ts` for any other call that walks every workspace's projects (`listLinkedProjects`, `listWorkspaces`). Anything that touches a board (cards, comments, rights checks) must use the resolved boards. Accepting workspace invites stays as it is.

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `node --test test/watch.test.mjs`
Expected: PASS, the existing tests included.

- [ ] **Step 5: Commit**

```bash
git add lib/watch.ts test/watch.test.mjs
git commit -m "build only from the boards in the watch list, and stop on a bad entry"
```

### Task 3: `temper boards`

**Files:**
- Create: `lib/vm/watch-file.ts`, `lib/vm/boards-command.ts`, `test/vm-boards-command.test.ts`
- Modify: `lib/vm/sandbox-command.ts` (move `writeSetting` and `settingsFile` out), `lib/vm/main.ts` (register the command), `lib/vm/checks.ts` (`kaneoCheck` near line 560)
- Test: `test/vm-boards-command.test.ts`, `test/vm-sandbox-command.test.ts` (must still pass unchanged)

**Interfaces:**
- Consumes: `parseWatchList`, `resolveWatchList`, `watchListText`, `listSeen`, `readWatchSettings`.
- Produces:
  - `lib/vm/watch-file.ts`: `export const watchFile = (home: string) => string` and `export function writeWatchKey(home: string, key: string, value: unknown | undefined): void`. Writing `undefined` removes the key. Other keys and the file's mode are kept, and a missing file is made `0o600` in a `0o700` folder, exactly as `writeSetting` does today. `sandbox-command.ts` uses it.
  - `KaneoCheck` gains `seen: SeenWorkspace[] | null`, read inside the same session as `projects`. It's null when Kaneo couldn't be read. `projects` keeps its meaning (all linked boards), so prune is unchanged.
  - `export const boards: Command` in `lib/vm/boards-command.ts`.

Behaviour (the copy is fixed here; tests assert it):
- `temper boards`: prints `Builds from: <watchListText>`, then each workspace in `seen` order as `<name>:` followed by its linked boards, one per line, as `  * <ws>/<slug>` when that board is in the resolved list, or `    <ws>/<slug>` otherwise. A workspace with no linked boards prints `  (no linked boards)`. Exit 0. When Kaneo can't be read, it prints the Kaneo check's problem and exits 1. When watch.json can't be read, it prints its error and exits 1.
- `temper boards <entry>...`: parses the entries (a parse error is printed, `Nothing was changed.`, exit 1). It signs in with `kaneoCheck` and resolves; problems are printed one per line, then `Nothing was changed.`, exit 1. If the new list equals the current one as a set, it prints `The watch list is already that.` and exits 0. Otherwise it resolves the current list too (a current list with problems counts as covering only the boards it does resolve). For each board in the current set but not the new one, it lists cards with `createBoard({...}).listCards()` inside the session, counting `In Progress` and `In Review`. Each board with any unfinished cards gets `<ws>/<slug> has <n> unfinished card(s) (In Progress or In Review) that this watcher will stop looking after.`. When there's at least one, it asks `Save the new list?`. `--yes` answers it. With no terminal and no `--yes`, it prints `There's no terminal to ask in: run it in a terminal, or pass --yes.` and `Nothing was changed.`, exit 1. A no prints `Nothing was changed.`, exit 1. Then `writeWatchKey(home, 'watch', entries)` under `lockedInTurn(vm, 'boards', …)`, as the sandbox command locks, and `Saved: builds from <watchListText>. A running watcher uses it after the card it's building.`, exit 0.
- `temper boards --all`: with no `watch` key, it prints `It already builds from all boards.`, exit 0. Otherwise it removes the key and prints `Saved: builds from all boards. A running watcher uses it after the card it's building.` No Kaneo sign-in. `--all` with entries is a `UsageError`.
- Refusals before anything else, as the sandbox command does: watch.json is a link → `~/.config/temper/watch.json is a link; nothing was changed.`, exit 1. watch.json is unreadable → its error, then `Nothing was changed.`, exit 1.
- It never restarts the watcher: no `systemctl` restart in its calls.
- The help text, in the sandbox command's style, explains the entry form, `*`, case-sensitivity ("as Kaneo shows them on cards"), `--all`, `--yes`, and that a running watcher picks it up after its current card.

- [ ] **Step 1: Write the failing tests** in `test/vm-boards-command.test.ts`. Model the harness on `test/vm-sandbox-command.test.ts`, with Kaneo answered by `test/helpers/fake-web.ts`: extend its Kaneo routes so that `/api/workspace` returns workspaces with names, `/api/project?workspaceId=` serves any listed workspace, and the task-list route serves cards by column, keeping the existing defaults so the current tests still pass. Tests:
  - `with no argument it lists what the bot can see and what is watched`: the exact output for no key, then for `["GateBolt/TEMPER"]`.
  - `it saves a list and keeps other settings`: from `{"cardCostLimitUsd": 40, "sandbox": "off"}`, running `boards GateBolt/TEMPER temper-rig/*` leaves the file as those two keys plus the `watch` list. Mode is unchanged, there's no restart, and the output is the saved line.
  - `a bad entry is refused and nothing is written`: the problem line, then `Nothing was changed.`, exit 1, and the file is byte-identical.
  - `a malformed entry is refused`: `boards GateBolt` → the parse error, exit 1.
  - `dropping a board with unfinished cards warns and asks`: answers `y` saves, and `n` doesn't. `tty: false` without `--yes` refuses, and `--yes` saves without asking.
  - `dropping a board with no unfinished cards does not ask`.
  - `the same list again changes nothing`.
  - `--all removes the key`, and `--all when nothing is set says so`.
  - `a linked watch.json is refused`.
  - `Kaneo unreadable is said and nothing is written`.

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `node --test test/vm-boards-command.test.ts`
Expected: FAIL (unknown command `boards`)

- [ ] **Step 3: Implement** `watch-file.ts`, move the sandbox command onto it, add `seen` to `kaneoCheck`, write `boards-command.ts`, and register `boards` in `main.ts` next to `sandbox`.

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `node --test test/vm-boards-command.test.ts test/vm-sandbox-command.test.ts test/vm-status.test.ts test/vm-prune.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/vm test/vm-boards-command.test.ts test/helpers/fake-web.ts
git commit -m "add temper boards to show and set the watch list"
```

### Task 4: `temper status` and `temper install` check only the watched boards

**Files:**
- Modify: `lib/vm/checks.ts` (new `watchListCheck`, `fineLines` near line 857), `lib/vm/status.ts` (`webChecks` near line 42), `lib/vm/secrets.ts` (near line 77), `lib/vm/install.ts` (near lines 165, 336, 372)
- Test: `test/vm-status.test.ts`, `test/vm-install.test.ts`

**Interfaces:**
- Consumes: `KaneoCheck.seen` (Task 3), `resolveWatchList`, `watchListText`, `readWatchSettings`.
- Produces: `export function watchedBoards(vm: Vm, kaneo: KaneoCheck): { boards: LinkedProject[] | null; checks: Check[] }` in `checks.ts`.
  - With watch.json unreadable, it returns `{ boards: null, checks: [] }`, because the existing `settings` check already reports it.
  - With Kaneo unread, it returns `{ boards: null, checks: [] }`.
  - Otherwise `checks` holds one `ok('boards', 'Builds from: <watchListText>')`, plus one `broken('watch <entry>', <problem>, 'correct the watch list with temper boards')` per problem, and `boards` is the resolved boards.

- [ ] **Step 1: Write the failing tests**
  - In `test/vm-status.test.ts`, `status says what the watcher builds from`: with no key, the output has a line `Builds from: all boards`. With `{"watch":["GateBolt/TEMPER"]}` it has `Builds from: GateBolt/TEMPER`.
  - `status checks GitHub only for watched boards`: with two linked boards on different repos and the list naming one, GitHub is asked about only that repo (assert on the fake web's requests), and the other repo doesn't appear in the output.
  - `a bad entry is a broken check in status`: `{"watch":["GateBolt/NOPE"]}` → the output shows `GateBolt/NOPE: no board NOPE in GateBolt` with the fix `correct the watch list with temper boards`, and status exits non-zero as it does for any broken check.
  - In `test/vm-install.test.ts`, `install checks GitHub only for watched boards`: the same two-repo setup, and only the listed repo is checked.

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `node --test test/vm-status.test.ts test/vm-install.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement.** Add `watchedBoards`. In `webChecks`, add its checks after the Kaneo check and pass `boards` to `githubChecks` instead of `kaneo.projects`. Add `found('boards')` to `fineLines` right after the kaneo/github lines. In `secrets.ts` and `install.ts`, wherever Kaneo's projects are handed to the GitHub token checks, hand `watchedBoards(vm, check).boards` instead. Prune keeps `projects`.

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `node --test test/vm-status.test.ts test/vm-install.test.ts test/vm-prune.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/vm test/vm-status.test.ts test/vm-install.test.ts
git commit -m "show the watch list in temper status and check github only for its boards"
```

### Task 5: Setup keeps a new key's case, and the docs

**Files:**
- Modify: `commands/setup.md:181`, `README.md` (new short section near the watcher settings around line 717, and the watch.json row of the settings table near line 1162)
- Test: `test/skills-text.test.mjs`

- [ ] **Step 1: Write the failing test** `setup creates a new project with the key as typed`: read `commands/setup.md` and assert it has no `lowercase` in the `project-create` line, and that the line has `"slug":"<key>"`.

- [ ] **Step 2: Run it and confirm it fails**

Run: `node --test --test-name-pattern="key as typed" test/skills-text.test.mjs`
Expected: FAIL

- [ ] **Step 3: Change** `"slug":"<key, lowercase>"` to `"slug":"<key>"` in `commands/setup.md`. Add a README section, `### Limit a watcher to some boards`, of at most about 12 lines: the `watch` list with the example `["GateBolt/*", "temper-rig/rig"]`; `*`; boards written as Kaneo shows them on cards, case-sensitive; no key means all boards; a bad entry stops the watcher; `temper boards`, `temper boards <entry>...` and `temper boards --all`; and that a running watcher picks it up after its current card. Add `watch` to the settings table row's list of optional keys, linking the section. Add `temper boards` wherever the README lists the `temper` commands.

- [ ] **Step 4: Run it and confirm it passes**

Run: `node --test test/skills-text.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add commands/setup.md README.md test/skills-text.test.mjs
git commit -m "keep a new board's key as typed in setup, and document the watch list"
```
