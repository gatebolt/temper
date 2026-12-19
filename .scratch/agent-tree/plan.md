# `temper tree` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `temper tree` command that draws a build's agents as a live terminal tree from Claude Code's session files, on the watcher VM and the Mac, and puts the final tree in the watcher's end-of-session comment.

**Architecture:** A read-only module (`lib/agent-tree.ts`) turns a session log, plus its `subagents/agent-*` files, into a tree of agents; a pure drawer turns that tree into lines. A build finder (`lib/vm/builds.ts`) lists card builds from the watcher's state on the VM, and local builds from Claude Code's projects folder on the Mac. The `tree` command (`lib/vm/tree-command.ts`) chooses a build and redraws every 2 s. `sessionComment` takes the drawn tree.

**Tech Stack:** TypeScript run by Node ≥ 22.21 with type stripping, `node:test`, no new dependencies.

**Spec:** `.scratch/agent-tree/spec.md`. Grill decisions: `.scratch/agent-tree/decisions.md`. Nested-agent facts: `.scratch/agent-tree/research/nested-agents.md`.

## Global Constraints

- Read only: nothing in this plan opens a Claude Code file for writing. Only regular files are read (lstat, as `lib/transcripts.ts` does).
- The Claude config dir is `env.CLAUDE_CONFIG_DIR`, or `<home>/.claude` when it isn't set; sessions live in `<config>/projects/<encoded folder>/`.
- Redraw every 2000 ms. Mark ✓ done, ⏳ running, ✗ error or stopped; `?` for any field the files don't carry.
- A local build counts as running if any of its files changed in the last 15 minutes, or a tool call is still waiting for its result (the second only for sessions written in the last 24 h; see Rulings).
- `--list` shows the 20 most recent builds, newest first; `temper tree <number>` uses that numbering (1-based).
- The card comment's tree is capped at 100 lines, ending with `… N more agents`.
- Commits: subject line only, with no body and no trailer; lowercase, at most 80 characters; one logical change per commit, each passing its gates.
- No new npm dependencies.

## Review Focus

1. **A background agent.** Its `Agent` call's result says "Async agent launched" at once; its real end is the parent's `<task-notification>` naming its `<tool-use-id>` and `<status>`. The expected behaviour: it stays ⏳ until that notification arrives. Pinned in Task 2 (`background agent ends at its task-notification`).
2. **The same message written once per content block.** A tool call must count once, by its id. Pinned in Task 2 (`calls count each tool call once`).
3. **A session dir with no `subagents/` folder** (a build that started no agents). It should draw the root alone. Pinned in Task 2 (`session without agents`).
4. **A card session whose Claude Code copy is gone but whose kept copy exists** under the watcher's `transcripts/<ticket>/`. `temper tree ROW-45` should still draw it. Pinned in Task 4 (`finished card read from the kept transcript`).
5. **A `now:` command that is long or multi-line** (a heredoc). It should show the first line, cut to 60 characters with `…`. Pinned in Task 3 (`now line is first line cut to 60`).

## Rulings made while planning (carry to the pull request)

- A background agent ends at the parent's `<task-notification>` (status `completed` ✓, any other status ✗), not at its `Agent` call's result.
- "A tool call still waiting" makes a local build running only if the session was written in the last 24 h. Otherwise a session killed mid-call would show as running for ever.
- An agent with no end in a finished build is drawn ✗ (it was stopped); in a running build it is ⏳.
- The Mac's branch on the top line is the `gitBranch` field of the session's last line that has one, else `?`.
- On the VM, the running build is the last session in the card state file of the ticket named by `status.json`'s `current`, while `sessions.jsonl` has no line for it.
- Ctrl-C ends a live tree with exit 0 and no "Cancelled." line: it is the normal way out.
- Two `Vm` fields are added: `cwd` (where the command was run) and `screen` (`isTTY` of stdout, `clear()`), because `vm.out` strips control characters, so it can't clear the screen.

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

### Task 1: Recorded fixtures from real agent files

**Files:**
- Create: `test/fixtures/agent-tree/<case>/<session>.jsonl`, `…/<session>/subagents/agent-<id>.jsonl`, `agent-<id>.meta.json` for the cases below
- Create: `test/helpers/agent-tree-fixtures.ts`
- Create: `test/agent-tree-fixtures.test.ts`
- The trimming script stays in `.scratch/agent-tree/trim-fixtures.mjs` (committed with the scratch folder, not shipped)

**Interfaces:**
- Produces: `installFixture(name: FixtureName, { configDir }: { configDir: string }): { sessionFile: string; dir: string }`. This copies the case into `<configDir>/projects/<case folder>/`. `FixtureName = 'nested' | 'older' | 'failed' | 'running'`.
- Produces mutations, each applied to an installed copy: `appendHalfLine(file)` (appends a JSON line cut in half, with no newline), `breakLineMidFile(file, lineIndex)`, `dropMetaKey(metaFile, key)`, `addDepth3(dir)` (adds a made-up agent started by the depth-2 agent: an `Agent` call in its log, plus a meta with `spawnDepth: 3` and `parentAgentId`).
- Produces `FIXTURE_FACTS`: an object per case listing the expected agent names, depths, statuses, models, call counts and start times (ISO). It is read from the real files when trimming, and the tests in Task 2 assert against it.

Pick the real sessions from `~/.claude/projects` on this Mac. Find candidates with `spawnDepth`, `stoppedByUser`, and missing `model`/`finished` in the meta files.
- `nested`: one session with a depth-2 agent whose depth-1 parent was a background agent. It holds at least one foreground and one background agent.
- `older`: a meta with no `model` and no `finished`.
- `failed`: an `Agent` call whose result has `is_error: true`, or a meta with `stoppedByUser: true` (both if one session has them).
- `running`: a copy of `nested` cut short. The parent log is cut before one agent's result, and that agent's log is cut after a `tool_use` with no result, so it is running with a `now:` call.

Trimming keeps only what the reader uses: `type`, `timestamp`, `version`, `gitBranch`, `isSidechain`, `agentId`, `uuid`, and `message.{id,role,model,content}`. Content keeps `tool_use {id,name,input}`, where `input` keeps only `description` and `subagent_type`, and `command` is replaced by a harmless one like `pnpm test`. It keeps `tool_result {tool_use_id,is_error}` with its content replaced by `"…"`. Text blocks become `"…"`, except a `<task-notification>`, which keeps only its `<tool-use-id>` and `<status>` tags. Lines that are neither messages nor task notifications are dropped, except the agent log's opening line, which is kept with its earlier timestamp. Every path becomes `/home/u/repo`. Ids and timestamps stay real.

- [ ] **Step 1: Write `test/agent-tree-fixtures.test.ts`.** It checks that every fixture file parses, that no fixture contains `/Users/`, `agent-zayaan`, `toolu_` inside a `command`, an email address, or a string matching `/sk-|ghp_|github_pat_|Bearer /`, and that each `meta.json` carries `toolUseId`, `description` and `spawnDepth`, except where a case drops them on purpose (none do).
- [ ] **Step 2: Run** `node --test test/agent-tree-fixtures.test.ts`. Expected: FAIL (no fixtures).
- [ ] **Step 3:** Write the trimming script, pick the sessions, write the fixtures, `FIXTURE_FACTS` and the helper.
- [ ] **Step 4: Run** `node --test test/agent-tree-fixtures.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `add trimmed real agent files as fixtures for the agent tree`

### Task 2: Read a session's tree

**Files:**
- Create: `lib/agent-tree.ts`
- Test: `test/agent-tree.test.ts`

**Interfaces:**
- Consumes: Task 1's `installFixture`, mutations and `FIXTURE_FACTS`.
- Produces:

```ts
export type AgentStatus = 'done' | 'running' | 'failed' | null;   // null: the files don't say
export type NowCall = { call: string; since: number };           // since: ms epoch of the waiting tool call
export type AgentNode = {
  id: string;                    // 'session' for the root, else the agent file id
  name: string;                  // meta.description; the root's name is the session id
  depth: number;                 // 0 for the root
  startedAt: number | null;      // root: its first line; agent: its parent's Agent call time
  endedAt: number | null;
  status: AgentStatus;
  model: string | null;          // meta.model; root: the last assistant message's model
  calls: number;                 // distinct tool_use ids in its own log
  now: NowCall | null;           // last tool_use in its own log with no tool_result yet
  children: AgentNode[];         // ordered by startedAt
};
export type Tree = { root: AgentNode; agents: number; lastWrite: number; waiting: boolean };
export class TreeFormatError extends Error { file: string; version: string | null }
export function readTree(sessionFile: string): Tree;   // throws TreeFormatError
```

How the reader decides (see the research note):
- **Parent:** index every `Agent` tool_use id across the session log and every agent log; an agent's parent is the log holding the id equal to its `meta.toolUseId`. If `meta.parentAgentId` is present, it must name that log's agent id.
- **End:** for a foreground agent, the parent's `tool_result` for that id (`is_error` → failed, else done). For a background agent (its result text starts `Async agent launched`), the first `<task-notification>` in the parent's log naming `<tool-use-id>` that id (`<status>completed</status>` → done, anything else → failed). `meta.stoppedByUser: true` → failed.
- **`waiting`:** true when any log, the root's included, has a tool_use with no result.
- **`lastWrite`:** the latest mtime among all the files read.
- **`version`** on an error: the `version` field of the last line in that file that has one, else null.
- **Format breaks** (throw `TreeFormatError` naming the file): a line before the last that isn't JSON or isn't an object; a meta file that isn't a JSON object; a meta missing `toolUseId`, `description` or `spawnDepth`; a `toolUseId` matching no `Agent` call; a `parentAgentId` that disagrees with the found parent; a path that isn't a regular file. The message reads: `can't read Claude Code's files: <file> <what> (written by Claude Code <version>|an unknown Claude Code version)`.
- An unparseable **last** line is ignored (a file still being written).

- [ ] **Step 1: Write the failing tests** in `test/agent-tree.test.ts`. Each installs a fixture into a temp `configDir` and calls `readTree(sessionFile)`:
  - `nested: depth 1 and 2 agents sit under their parents` — every name and depth equals `FIXTURE_FACTS.nested`; the depth-2 agent is a child of its depth-1 parent, not of the root.
  - `depth 3 links the same way` — after `addDepth3`, the made-up agent is a child of the depth-2 agent.
  - `an agent starts at its parent's Agent call, not its own first line` — for each agent, `startedAt === Date.parse(FIXTURE_FACTS.nested.agents[i].startedAt)` (the parent's call time), and that is later than the first line of the agent's own log.
  - `background agent ends at its task-notification`
  - `failed: error result and stopped by user are failed`
  - `older: no model and no finished give null model and the status from the parent's log`
  - `running: an agent with no result is running, with now from its last open call` — `status === 'running'`, `now.call` and `now.since` equal `FIXTURE_FACTS.running`, and `tree.waiting === true`.
  - `calls count each tool call once` — equals `FIXTURE_FACTS.nested` calls per agent.
  - `session without agents` — the root alone, `agents === 0`.
  - `a half-written last line is ignored and read whole once complete` — after `appendHalfLine`, `readTree` gives the same tree as before; after completing the line, the new line is counted.
  - `a broken line mid-file stops the tree` — `breakLineMidFile(agentLog, 1)` → throws `TreeFormatError`; `err.file` is that log; the message includes `Claude Code 2.1.`.
  - `a meta without toolUseId stops the tree`; `an agent whose toolUseId matches no call stops the tree`; `a parentAgentId that disagrees stops the tree`.
  - `never writes` — the sha256 and mtime of every fixture file are unchanged after `readTree`.
- [ ] **Step 2: Run** `node --test test/agent-tree.test.ts`. Expected: FAIL (no module).
- [ ] **Step 3:** Implement `readTree` in `lib/agent-tree.ts`.
- [ ] **Step 4: Run** `node --test test/agent-tree.test.ts test/agent-tree-fixtures.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `read a session's agent tree from claude code's files, read only`

### Task 3: Draw the tree

**Files:**
- Modify: `lib/agent-tree.ts` (add the drawer)
- Test: `test/agent-tree-draw.test.ts`

**Interfaces:**
- Consumes: `Tree`, `AgentNode` from Task 2.
- Produces: `drawTree(tree: Tree, opts: { now: number; header?: string; finished?: boolean; maxLines?: number }): string[]`

Line shapes (two spaces of indent per depth below 1; the root has no line of its own beyond the header and its own `now:`):

```
<header>
✓ Implement task 1 · 12 min · opus-5-5 · 48 calls
  ✓ Spec axis review · 1 min · opus-5-5 · 6 calls
⏳ Implement task 2 · 4 min · sonnet-5-5 · 20 calls
   now: docker pull node:24 (3 min)
? Old reviewer · 2 min · ? · 9 calls
```

- Mark: done ✓, running ⏳ (✗ when `finished`), failed ✗, null ?.
- Minutes: `Math.round((endedAt ?? now) - startedAt) / 60000)`, or `?` with no start.
- Model: `model` without its `claude-` prefix, or `?`.
- `now:` sits under its agent, indented one more space than the mark: `now: <call> (<n> min)`. `<call>` is the first line, cut to 60 characters with `…`; a Bash call shows its `command`, anything else `<tool name> <first string input>`. Task 2 stores the raw text in `NowCall.call`, and the drawer cuts it.
- `maxLines`: when the lines (the header excluded) pass it, keep `maxLines - 1` and end with `… <N> more agents`, where N counts the agents not shown.

- [ ] **Step 1: Write the failing tests:** `marks, minutes, model and calls per line` (built `Tree` objects, fixed `now`); `nesting indents two spaces per depth`; `now line is first line cut to 60` (a 3-line heredoc command); `missing fields show ?`; `a running agent is ✗ once the build is finished`; `cap keeps 99 lines and says how many agents are left` (150 agents, `maxLines: 100` → 100 lines, the last being `… 51 more agents`); `the real nested fixture draws without ?` (readTree + drawTree on `nested`, no `?` in any line).
- [ ] **Step 2: Run** `node --test test/agent-tree-draw.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `drawTree`.
- [ ] **Step 4: Run** `node --test test/agent-tree-draw.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `draw an agent tree as lines, with now lines and a line cap`

### Task 4: Find the builds

**Files:**
- Create: `lib/vm/builds.ts`
- Test: `test/vm-builds.test.ts`

**Interfaces:**
- Consumes: `readTree` (Task 2), `statePaths` (`lib/paths.ts`), `findTranscript` (`lib/transcripts.ts`), `readSession` (`lib/session-log.ts`).
- Produces:

```ts
export type Build = {
  label: string;            // the ticket on the VM; the branch on the Mac
  ticket: string | null;
  sessionFile: string;
  startedAt: number;        // the session file's first line timestamp, else its birthtime
  running: boolean;
};
export function cardBuilds(opts: { home: string; env: NodeJS.ProcessEnv }): Build[];
export function localBuilds(opts: { home: string; env: NodeJS.ProcessEnv; repoTop: string; now: number }): Build[];
export function recentBuilds(builds: Build[]): Build[];   // newest first by startedAt, at most 20
export const encodeFolder: (dir: string) => string;      // every char outside [A-Za-z0-9] becomes '-'
```

- `cardBuilds`: for each `<state>/cards/<ticket>.json`, each id in its `sessions`. The file is `findTranscript(home, id, env)`, else `<state>/transcripts/<ticket>/<id>.jsonl`; skip an id with neither. It is running when `status.json`'s `current.ticket` is the ticket, the id is the last in `sessions`, and `sessions.jsonl` has no line with `session === id`. A card file that isn't JSON is skipped.
- `localBuilds`: folders in `<config>/projects` named `encodeFolder(repoTop)` or starting with `encodeFolder(repoTop) + '--claude-worktrees-'`; every `*.jsonl` directly in them. It is running when any of the session's files changed within 15 min of `now`, or (when changed within 24 h) `readTree(...).waiting` is true. A `TreeFormatError` while finding builds makes that build not running, never an error here. The label is the last `gitBranch` in the session log, else `?`.

- [ ] **Step 1: Write the failing tests:** `card builds come from card state, running from status and sessions.jsonl`; `finished card read from the kept transcript` (no Claude copy, a kept copy exists → listed, not running); `a card session with no file anywhere is left out`; `local builds are this repo and its worktrees only` (one session in another repo's folder is not listed); `local build running by recent write` (mtime 14 min ago → running, 16 min → not); `local build running by an open tool call within a day` (`running` fixture, mtime 2 h ago → running; 25 h ago → not); `recent builds are the 20 newest first`.
- [ ] **Step 2: Run** `node --test test/vm-builds.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `lib/vm/builds.ts`.
- [ ] **Step 4: Run** `node --test test/vm-builds.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `find card builds on the vm and local builds in this repo`

### Task 5: The `temper tree` command

**Files:**
- Modify: `lib/vm/context.ts` (the `Vm` gains `cwd: string` and `screen: { isTTY: boolean; clear(): void }`; `realVm` sets `cwd: process.cwd()`, `screen.isTTY: Boolean(stdout.isTTY)`, and `clear` writes `\x1b[H\x1b[2J` to stdout)
- Modify: `test/helpers/fake-vm.ts` (options `cwd` and `screen?: boolean`, default false; `clear()` records the line `<clear>` in stdout). Fix any other `Vm` literal the typecheck finds.
- Modify: `lib/vm/main.ts` (`Command` gains optional `runsOnMac?: true`; dispatch skips `refusal(vm)` when `command.runsOnMac && vm.platform === 'darwin'`; register `tree` after `logs`)
- Modify: `lib/vm/limits-command.ts` (export `said`)
- Create: `lib/vm/tree-command.ts`
- Modify: `README.md` (the VM command list, after `temper logs`)
- Test: `test/vm-tree-command.test.ts`

**Interfaces:**
- Consumes: Tasks 2–4; `readWatchSettings` (`lib/watch.ts`); `said` (limits).
- Produces: `export const tree: Command`.

Behaviour:
- **Arguments:** none | `--list` | a ticket (`/^[A-Za-z][A-Za-z0-9]*-\d+$/`) | a positive whole number. Anything else, or more than one argument, throws `UsageError('say which build: temper tree, temper tree <ticket>, temper tree --list or temper tree <number>')`.
- **Where:** on `darwin` it uses `localBuilds`, with `repoTop` from `vm.run('git', ['rev-parse', '--show-toplevel'], { cwd: vm.cwd })`. A failure prints `temper tree: run it from inside a git repo: it shows the builds of the repo you're in` and exits 1. A ticket on `darwin` prints `card builds run on the watcher VM: run temper tree <ticket> there` and exits 1. On Linux it uses `cardBuilds`.
- **No argument:** no running build → `no build is running. temper tree --list lists recent ones.`, exit 0. One → show it. Several → print them numbered as in `--list`, then `temper tree <number> opens one.`, exit 0.
- **`--list`:** one row per `recentBuilds` entry: `<n>  <label>  <started, local time HH:MM, or date and time if not today>  <running|finished>`; with none, `no builds yet`.
- **`<number>`** out of range → `there is no build <n>: temper tree --list lists them`, exit 1.
- **Ticket:** that ticket's most recent build. None → `no build of <ticket> found`, exit 1.
- **Header:** VM `<ticket> · <min> min · <n> agents · stall <said> · cost <said>` (the limits from `readWatchSettings`; a settings error leaves the limits out). Mac `<branch> · <min> min · <n> agents`.
- **Show:** `readTree` → `drawTree({ now: vm.now(), header, finished: !build.running })`. If `vm.screen.isTTY` and the build is running: `clear()`, print, `vm.sleep(2000)`, find the build again (it may have finished), and repeat until it finishes; then print the final tree once more and exit 0. Otherwise print once, exit 0. `Cancelled` from `vm.sleep` → exit 0 with nothing more printed. A `TreeFormatError` → `vm.err(message)`, exit 1.
- **Help:** summary `Show a build's agents as a live tree.` The help text explains the four forms, the 2 s redraw and Ctrl-C, that it also runs on the Mac (builds of the repo you're in), and the ✓ ⏳ ✗ ? marks.
- **README:** a `temper tree` bullet in the VM command list, in the style of `temper logs`, covering the four forms, the Mac use, and that the end-of-session comment carries the final tree.

- [ ] **Step 1: Write the failing tests** (through `main(['tree', …], vm)` with `fakeVm`, installing fixtures into `<home>/.claude` and writing card state, `status.json` and `sessions.jsonl` with `statePaths`):
  - `no running build says so`; `one running card build is drawn with the limits on the top line` (`temper limits` values set in `watch.json`; stdout's first line ends `stall 30 min · cost $40.00`); `several running builds are listed to pick from`
  - `ticket shows that card's finished build`; `ticket with no build`; `--list numbers the recent builds`; `number opens the build from the list`; `number out of range`; `bad arguments are usage errors (exit 2)`
  - `on macOS tree runs while status still refuses` (`platform: 'darwin'`, `cwd` a git repo whose encoded folder holds the `running` fixture → exit 0, tree drawn; `main(['status'])` still exits 1 with the platform refusal)
  - `on macOS a ticket says to run it on the VM`; `on macOS outside a git repo`
  - `not a terminal prints once` (`screen: false`, running build → one tree, no `<clear>`, exit 0)
  - `a terminal redraws every 2 s until the build finishes` (`screen: true`; after the first sleep the test completes the fixture's open result → output has two `<clear>`s, ends with the ✓ tree, exit 0)
  - `Ctrl-C ends the live tree with exit 0` (`cancel()` during the sleep → exit 0, no `Cancelled.`)
  - `an unreadable tree is a clear error` (`breakLineMidFile` → exit 1, stderr names the file)
  - `temper --help lists tree`
- [ ] **Step 2: Run** `node --test test/vm-tree-command.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement the `Vm` fields, the main exemption, the command, the help and the README bullet.
- [ ] **Step 4: Run** `node --test test/vm-tree-command.test.ts test/vm-entry.test.ts test/vm-limits-command.test.ts`, plus any test file naming `context` or `fake-vm`. Expected: PASS. Run `pnpm typecheck`. Expected: no errors.
- [ ] **Step 5: Commit** `add temper tree, which draws a build's agents live, also on the mac`

### Task 6: The final tree in the end-of-session comment

**Files:**
- Modify: `lib/session-comment.ts`
- Modify: `lib/watch.ts` (`postSessionComment`)
- Test: `test/session-comment.test.mjs`, `test/watch.test.mjs`

**Interfaces:**
- Consumes: `readTree`, `drawTree`, `TreeFormatError` (Tasks 2–3); `findTranscript`.
- Produces: `sessionComment({ …, tree?: { lines: string[] } | { note: string } | null })`.

- The comment puts the tree right after the `Time …` line: `Agents:`, then a fenced code block of `lines`. With `{ note }`, a single line `Agents: tree not drawn — <note>`. With `null` or undefined, nothing (as today).
- In `postSessionComment`, the watcher finds the session's file with `findTranscript(o.env.HOME ?? o.home, run.sessionId, o.env)`. With a file it uses `drawTree(readTree(file), { now: o.now(), finished: true, maxLines: 100 })`; with none, `null` (the sandbox case). A `TreeFormatError`, or any other error, becomes `{ note: <first line, redacted> }`. It never throws.

- [ ] **Step 1: Write the failing tests:** in `session-comment.test.mjs`, `the tree follows the time line in a code block`, `a tree note is one line`, `no tree adds nothing`. In `watch.test.mjs`, `the end-of-session comment carries the session's agent tree` (install the `nested` fixture as the fake session's transcript, and assert the posted comment contains `Agents:` and a known agent name), and `an unreadable tree is a note, and the comment is still posted`.
- [ ] **Step 2: Run** `node --test test/session-comment.test.mjs test/watch.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement both changes.
- [ ] **Step 4: Run** `node --test test/session-comment.test.mjs test/watch.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `put the final agent tree in the end-of-session comment`
