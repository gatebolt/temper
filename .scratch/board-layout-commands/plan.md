# Board Layout Commands Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/temper:board check [workspace]` says what is off on every board in a workspace and offers to fix it; `/temper:board fix` arranges the current repo's linked board.

**Architecture:** One new module, `lib/board-layout.mjs`, holds check and fix. Both run the existing `arrangeColumns`; check runs it against a client that records writes instead of sending them. Two new `temper-board` verbs expose them, and one slash command with two modes does the asking.

**Tech Stack:** Node 22.21+ ES modules with no dependencies, `node:test`, the fake Kaneo in `test/helpers/fake-kaneo.mjs`, Docker for the live check.

**Spec:** `.scratch/board-layout-commands/spec.md`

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

## Global Constraints

- `COLUMNS` in `lib/workflow.mjs` is the only place the column list is written. New code, tests, commands and README text import or refer to it; none writes the eight names out as a list.
- `lib/board.mjs` changes by one thing only: `arrangeColumns` joins the object `createBoard` returns. TEMPER-36 has to carry every change there into TypeScript. New code goes in new files.
- Never move, change or delete a card. Never write a label, a project description, a member, a role or an invitation.
- `columns-ensure`, `column-delete-todo`, `project-link` and `/temper:setup` behave exactly as today. No existing test is removed.
- No real Kaneo address or key in code, docs, tests or commit messages. Never read `~/.config/temper/` and never contact a real Kaneo server: only the fake one, or the live check's containers.
- Commits: subject line only, no body and no trailer (not even Co-Authored-By); lowercase, at most 80 characters, saying what changed; one logical change per commit, and each commit passes its gates.
- Gates: `claude plugin validate .` and `node --test 'test/*.test.mjs'`.

## Review Focus

1. A board with two columns of one name ("Blocked" and "blocked "): the first is temper's, the second is the user's own, and the board is right once fixed. (Task 2)
2. Positions with a gap, as after a column is deleted: the order is right, so check says so and fix writes nothing. (Task 2)
3. Temper's columns in another case ("in progress "): not missing. (Task 1)
4. A board with no columns at all: all are missing and the order is not called wrong. (Task 1)
5. A workspace with no boards: an empty list, not an error. (Task 1)

---

### Task 1: Check every board in a workspace

**Files:**
- Create: `lib/board-layout.mjs`, `test/board-layout.test.mjs`
- Modify: `lib/board.mjs` (the `return {` of `createBoard`), `bin/temper-board`, `lib/guard/board.mjs:6`, `test/guard.test.mjs:395`, `test/helpers/fake-kaneo.mjs`

**Interfaces:**
- Consumes: from `lib/board.mjs`: `createBoard({ client, projectId, workspaceId })` with `arrangeColumns()`, `columns()`, `listCards()`; `listProjects(client, workspaceId)`; `githubOf(description)`; `sameColumn(a, b)`; `columnName(name)`. From `lib/workflow.mjs`: `COLUMN`, `COLUMNS`.
- Produces: `checkBoards(client, workspaceId): Promise<Entry[]>` and `checkBoard(client, project): Promise<Entry>`, and the verb `temper-board columns-check --workspace <id>`, which prints `checkBoards`' result.

```js
// Entry
{ id, name, github,          // github: 'owner/repo' or null
  renameTodo,                // { cards: n } when To Do would become Backlog, else null
  missing,                   // names of temper columns it lacks, in COLUMNS order; excludes Backlog when renameTodo
  wrongOrder,                // boolean, judged only on the columns it has
  wrongFinal,                // names of temper columns whose final flag is wrong
  todo,                      // { cards: n } for a To Do beside a Backlog, else null
  ownFinal,                  // names of the user's own final columns
  needsFix,                  // renameTodo || missing.length || wrongOrder || wrongFinal.length
  ok }                       // !needsFix && !(todo && todo.cards === 0)
// or, when a board can't be read
{ id, name, github, error }  // error: the message
```

- [ ] **Step 1: Give the fake Kaneo a way to fail one board's columns**

In its `state`, add `refuseColumns: null`, with the comment `// (method, projectId) => true answers 500 to that column request.` At the top of `route`, for `head === 'column'`, work out the project id (`a` for GET and POST, `b` for `reorder`, else the column's own project) and, when `state.refuseColumns?.(method, projectId)`, return `[500, { message: 'columns are down', code: 'INTERNAL' }]`.

- [ ] **Step 2: Write the failing tests in `test/board-layout.test.mjs`**

Drive the real command, as `run`/`ok` in `test/board.test.mjs` do, with its own small copies of `boot`, `run` and `ok`. Import `COLUMNS` from `lib/workflow.mjs`. Add a helper `boardWith(names, { final = ['Done'], positions } = {})` that adds a project and replaces its columns. Tests:

- `a board with Kaneo's default columns`: with 2 cards in To Do, the entry has `renameTodo: { cards: 2 }`, `missing: ['Grilling', 'Ready', 'Testing', 'Blocked']`, `wrongOrder: false`, `wrongFinal: []`, `todo: null`, `needsFix: true`, `ok: false`.
- `the right columns in an old order`: `[...COLUMNS].reverse()` gives `missing: []`, `wrongOrder: true`.
- `an empty To Do beside a Backlog`: `[...COLUMNS, 'To Do']` gives `todo: { cards: 0 }`, `needsFix: false`, `ok: false`; with a card in To Do, `todo: { cards: 1 }` and `ok: true`.
- `the user's own columns`: `[...COLUMNS, 'Doing', 'Shipped']` with Done and Shipped final gives `ok: true`, `ownFinal: ['Shipped']`; with 'Doing' first instead, `wrongOrder: true`.
- `a wrong final flag`: COLUMNS with Done and Ready final gives `wrongFinal: ['Ready']`; with none final, `['Done']`.
- `a column in another case is temper's`: COLUMNS with In Progress spelled `'in progress '` gives `ok: true`.
- `a board with no columns`: `missing` deep-equals `COLUMNS`, `wrongOrder: false`.
- `a workspace with no boards`: prints `[]`.
- `one unreadable board`: with `refuseColumns` true for one of two boards, its entry is `{ id, name, github, error }` with `error` matching `/columns are down/`, the other is checked, and the exit code is 0.
- `check only reads, and only the workspace it is given`: with a second workspace `ws2` (owner a member) holding a board, every request in `fake.requests` made by the run is a GET, none mentions the `ws2` board's id, and `fake.state.columns` is unchanged.
- `columns-check needs --workspace`: exit code 2.

In `test/guard.test.mjs`, add `'columns-check'` to the denied list.

- [ ] **Step 3: Run them to see them fail**

Run: `node --test test/board-layout.test.mjs test/guard.test.mjs`
Expected: FAIL with `unknown verb columns-check`, and the guard test failing on `columns-check`.

- [ ] **Step 4: Implement**

- `lib/board.mjs`: add `arrangeColumns` to the returned object, nothing else.
- `lib/board-layout.mjs`: the recording client, which is what keeps check and fix from disagreeing:

```js
// Lets reads through and records column writes instead of sending them, so check can run arrangeColumns itself.
function dryClient(client) {
  const writes = [];
  let made = 0;
  return {
    writes,
    async request(method, path, body) {
      if (method === 'GET') return client.request(method, path);
      if (!path.startsWith('/column/') || !['POST', 'PUT'].includes(method)) throw new Error(`a check never sends ${method} ${path}`);
      writes.push({ method, path, body });
      return method === 'POST' ? { id: `new-${made += 1}`, ...body } : {};
    },
  };
}
```

  `checkBoard` reads `columns()` once, sorted by position, then calls `arrangeColumns()` on a board built with the dry client. `renameTodo` and `missing` come from its `renamedColumns` and `addedColumns`, `todo` from its `todo.tasks`, `ownFinal` from `otherFinalColumns`, and `wrongFinal` from the recorded `PUT /column/<id>` writes whose body has `isFinal`, mapped to `columnName(name)` of that column. Count `renameTodo.cards` with `listCards()` only when there is a rename. `wrongOrder` compares the columns as read with the same ones put in standard order: the first match of each `COLUMNS` name (To Do standing for Backlog when it would be renamed), then the rest as they were.
  `checkBoards` takes the boards from `listProjects`, checks them one after another, and turns a board's thrown error into its `error` entry.
- `bin/temper-board`: load `board-layout.mjs` and add `'columns-check': async () => layout.checkBoards(client, need(workspace, 'workspace'))`.
- `lib/guard/board.mjs`: add `'columns-check'` to `BOARD_NOT_FOR_CARDS`.

- [ ] **Step 5: Run the tests for every file changed**

Run: `node --test test/board-layout.test.mjs test/guard.test.mjs test/board.test.mjs` and any other test file that names a changed file.
Expected: PASS

- [ ] **Step 6: Commit** — `add temper-board columns-check, which says what is off on each board`

---

### Task 2: Fix the boards that are named

**Files:**
- Modify: `lib/board-layout.mjs`, `bin/temper-board`, `lib/guard/board.mjs`, `test/board-layout.test.mjs`, `test/guard.test.mjs`

**Interfaces:**
- Consumes: Task 1's `checkBoard`, `Entry` and test helpers; `createBoard(...).arrangeColumns()`.
- Produces: `fixBoards(client, workspaceId, projectIds): Promise<Result[]>` and the verb `temper-board columns-fix --workspace <id> --json '{"projects":["<id>"]}'`. A `Result` is the board's `Entry` from before the fix plus `changed: boolean`, or `{ id, name, github, error }`. Order follows the ids given; a repeated id is fixed once.

- [ ] **Step 1: Write the failing tests**

- `columns-fix arranges a default board and reports what was off`: the result has `changed: true` and the `Entry` values from before; the board's names by position deep-equal `COLUMNS`; only Done is final; the old To Do keeps its id and its cards.
- `after a fix, check finds the board right and a second fix writes nothing`: for a default, a reversed and a duplicate-named board (`[...COLUMNS].reverse()` plus `'blocked '`), `columns-check` gives `ok: true`, and the second `columns-fix` gives `changed: false` and sends only GETs.
- `a gap in the positions is not a wrong order`: COLUMNS then `'Doing'` at position 9 gives `ok: true`, and a fix sends only GETs.
- `a fix touches nothing but columns`: tasks, comments, activity, labels, taskLabels, projects, members, roles and invitations are deep-equal before and after, and every non-GET request path starts with `/api/column/`, with no DELETE.
- `the user's columns stay after temper's`: `['Doing', 'To Do', 'QA', 'Done']` ends as `[...COLUMNS, 'Doing', 'QA']`.
- `an empty To Do beside a Backlog is kept`: the result has `todo: { cards: 0 }` and the column is still there.
- `one failing board doesn't stop the others, and a second run finishes it`: with `refuseColumns` true for the first board's PUTs, it gets an `error` entry and the second gets `changed: true`; once cleared, a second run leaves both `ok`.
- `a board outside the workspace is refused before any write`: given a `ws1` board and a `ws2` board, exit code 1, stderr names the `ws2` id, and every request is a GET.
- `columns-fix needs a list of projects`: no `--json`, `{"projects":[]}` and `{"projects":"x"}` each exit 2 with no write.
- `AI Snr Dev is refused`: as `asBot()` in `test/board.test.mjs` sets it up, the entry's `error` matches `/permission/` and `fake.state.columns` is unchanged.

Add `'columns-fix'` to the guard's denied test list.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/board-layout.test.mjs test/guard.test.mjs`
Expected: FAIL with `unknown verb columns-fix`

- [ ] **Step 3: Implement**

`fixBoards` lists the workspace's projects once and throws, naming the ids, if any given id isn't among them. Then for each board in turn it runs `checkBoard`, runs the real `arrangeColumns` only when `needsFix`, and turns a thrown error into an `error` entry. `bin/temper-board` raises the `UsageError` for a `projects` that isn't a non-empty list of strings. Add the verb to `BOARD_NOT_FOR_CARDS`.

- [ ] **Step 4: Run the tests for every file changed**

Run: `node --test test/board-layout.test.mjs test/guard.test.mjs test/board.test.mjs` and any other test file that names a changed file.
Expected: PASS

- [ ] **Step 5: Commit** — `add temper-board columns-fix, which arranges the boards it is given`

---

### Task 3: The command, the README and the version

**Files:**
- Create: `commands/board.md`
- Modify: `README.md`, `.claude-plugin/plugin.json`, `test/skills-text.test.mjs`

**Interfaces:**
- Consumes: `columns-check` and `columns-fix` with Task 1's `Entry` and Task 2's `Result`; existing verbs `workspaces`, `projects-linked` (`[{ id, name, slug, workspaceId, github }]`) and `column-delete-todo --project <id>`; `temper-preflight creds`.

- [ ] **Step 1: Write the failing tests in `test/skills-text.test.mjs`**

Split `commands/board.md` at its `## Check`, `## Fix` and `## Empty To Do columns` headings.

- `board picks its mode from the first word and explains itself otherwise`: the text before `## Check` names `/temper:board check [workspace]` and `/temper:board fix`, says that nothing or any other word explains the two modes, changes nothing and runs no command, and comes before the first `temper-preflight creds`.
- `board check changes nothing before the user answers`: in the Check section, `columns-check` comes before `Fix all of them, some, or none?`, which comes before `columns-fix`; it says it never opens another workspace's boards.
- `board fix arranges only the linked board`: the Fix section names `projects-linked`, `columns-fix`, `/temper:setup` and `/temper:board check`, and the whole file contains neither `project-link ` nor `bot-role`.
- `board asks before deleting an empty To Do`: the last section contains `Delete the empty To Do column` and `without a status`, and the question comes before `column-delete-todo`.
- `board does not write the column list out`: the file doesn't match `/Grilling[^]{0,20}Backlog[^]{0,20}Ready/`.
- `the README documents both board modes`: it contains `/temper:board check` and `/temper:board fix`, and neither `/temper:board-check` nor `/temper:board-fix`.
- In the existing version test, expect `0.18.0`.

Run: `node --test test/skills-text.test.mjs`. Expected: FAIL, no such file.

- [ ] **Step 2: Write `commands/board.md`**

Match `commands/cleanup.md` and `commands/setup.md` in shape: `description` frontmatter, then passes, each ending in a "Done when".

*Opening: pick the mode.* The mode is the first word of `$ARGUMENTS`, ignoring case. `check`: the rest is the workspace's name; go to Check. `fix`: go to Fix. Nothing, or any other word: explain the two modes in a line each, change nothing, run no command, and stop. Then, for either mode: run `temper-preflight creds`, stopping with its message if it fails; the key never goes into chat or a command. Give `columns-check` and `columns-fix` a 10-minute timeout, because the client waits to stay inside Kaneo's request limit. Neither mode touches cards, labels, the `GitHub:` line or the bot.

`## Check`:
1. *Pick the workspace.* `temper-board workspaces`. Match the name given, ignoring case; no match → list the names and stop. None given: use the only one, or ask which. Never open another workspace's boards.
2. *Check.* `temper-board columns-check --workspace <id>`. Show one line per board, in plain words: what is off; a To Do to be renamed, with its card count (the cards stay in it); an empty To Do beside a Backlog; a To Do kept because it holds cards; own final columns as a note; `error` boards by name with the message; right boards as right. No boards, or all right → say so and stop.
3. *Offer.* When any entry has `needsFix`, ask once: *Fix all of them, some, or none?* None → change nothing and stop. Then run `columns-fix` once with every chosen id, and report each board's result, errors included; running it again finishes a board that failed.
4. Go to Empty To Do columns with the chosen boards, and any board whose only problem it is.

`## Fix`:
1. *Find the board.* Take `<owner>/<repo>` from `git remote get-url origin`, as setup does; no GitHub `origin` → say why and stop. `temper-board projects-linked`, keeping those whose `github` matches, ignoring case. None → change nothing, say no board is linked, and point to `/temper:setup`, which links one, or `/temper:board check`, which fixes a board without linking it. Several → ask which.
2. *Fix.* Running the command is the go, so don't ask. `columns-fix` with that board's `workspaceId` and id. Report what changed, or that it was already right.
3. Go to Empty To Do columns with this board.

`## Empty To Do columns`, shared by both modes: for boards with `todo.cards === 0`, ask once, listing them: *Delete the empty To Do column on these boards?*, with the risk in setup's words (Kaneo files a task created without a status under `to-do`, so with To Do gone it belongs to no column). Run `temper-board column-delete-todo --project <id>` for each one the user names. If it refuses, show its message, say To Do is kept, and carry on. With none, ask nothing.

- [ ] **Step 3: README and version**

- Under `## Board work`, after `/temper:project`, add a `/temper:board` section: both modes, when to use each, what the command does with no mode, and what it never touches. Say the columns are those `/temper:setup` gives a board; don't list them.
- In `## How to use it`, say `/temper:board` runs from anywhere, on any branch, and makes no worktree; `fix` needs to be inside the repo.
- In `## Requirements`, add `/temper:board` to the line that says what `/temper:ticket` and `/temper:project` need, saying it needs the key file and no watcher.
- `.claude-plugin/plugin.json`: `0.18.0`.

- [ ] **Step 4: Run the tests and validate**

Run: `node --test test/skills-text.test.mjs` and any other test file that names `README.md` or `plugin.json`, then `claude plugin validate .`
Expected: PASS

- [ ] **Step 5: Commit** — `add /temper:board with check and fix modes, and release 0.18.0`

---

### Task 4: Prove it on a real Kaneo

**Files:**
- Modify: `test/live/kaneo.live.mjs`

**Interfaces:**
- Consumes: `checkBoards(client, workspaceId)`, `fixBoards(client, workspaceId, projectIds)`; the file's `live.owner`, `live.workspaceId`, `live.manager.client()`.

- [ ] **Step 1: Write the test**, placed after `as the bot: adding, renaming, reordering and deleting columns are refused` and before the key swap test, which stops the bot's key manager

`columns-check reports and columns-fix arranges real boards, without touching a card`:
- Make two projects in `live.workspaceId` with `live.owner.request('POST', '/project', { name, workspaceId, icon: 'Layout', slug })`. Leave the first on Kaneo's defaults with one card in To Do and one in In Progress. Give the second temper's columns with `ensureColumns()`, then reverse them with `PUT /column/reorder/<id>`, and add one card.
- Keep each board's columns and its cards (`listCards()`).
- `checkBoards` as the owner: the first has `renameTodo: { cards: 1 }` and four `missing`; the second has `missing: []` and `wrongOrder: true`. Both boards' columns are deep-equal to before.
- `fixBoards` as the bot: both entries have an `error`, and the columns are still unchanged.
- `fixBoards` as the owner: both `changed: true`. A second `checkBoards` gives `ok: true` for both, and column names by position deep-equal `COLUMNS`.
- Each card has the same id, title, description and labels, and its column is the same but for To Do, now named Backlog.

- [ ] **Step 2: Run it**

Run: `node --test test/live/kaneo.live.mjs` (Docker is running; allow 10 minutes)
Expected: PASS, every test. Then `docker ps -a --filter name=temper-live` lists nothing.

- [ ] **Step 3: Commit** — `check and fix real boards in the live check`
