# Readable session record Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a watcher card session ends, attach a readable, redacted record of the session (main session and every agent) to the card with a summary in the end-of-session comment, and add `temper session` to view the same record live or afterwards, on the VM and the Mac.

**Architecture:** TEMPER-86's `lib/agent-tree.ts` already reads a session's files into a tree of agents. It gains an exported per-log event reader that shares its line parsing and fork handling. A new `lib/session-record.ts` turns the tree plus each agent's events into a record (summary + sections), renders it as text, and splits it into redacted upload parts. The watcher uploads those parts beside the raw transcript and puts the summary into `sessionComment`, which now fits tree and summary under Kaneo's comment limit. `lib/vm/session-command.ts` reuses `temper tree`'s build choice and follows the record live.

**Tech Stack:** TypeScript on Node 22/24 (type stripping, `.ts` imports), `node:test`, pnpm.

**Spec:** `.scratch/session-record/spec.md` (grill decisions: `.scratch/session-record/decisions.md`)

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

## Global Constraints

- Read only: never write to Claude Code's files (`~/.claude/projects/...`).
- Regular files only (lstat), as `agent-tree.ts` and `transcripts.ts` do: a link or FIFO is refused, never followed.
- One reader: no second parser of Claude Code's session files. Event parsing lives in `lib/agent-tree.ts` beside the tree reader.
- Line format: `HH:MM:SS <mark> <text>` (UTC on the VM card files, local time on the Mac, as `temper tree` does for times); marks `💬` (text, whole), `▶` (tool call, cut at 200 chars), `↳` (result, one line, cut at 200 chars, `↳ ✗` when `is_error`), `🧠` (only when the `thinking` string is non-empty after trim). Cuts end in `…`.
- Summary: the 5 slowest commands (`▶` to its `↳`), silences over 3 minutes (gap between consecutive events in one agent's log), a timeline of progress lines (`<phase>: <step> — …` found in `💬` text or Bash `echo`ed output) and commits (`git commit` calls whose result shows `[branch sha] subject`).
- Redaction: `redact` from `lib/events.ts` with each secret and its JSON-escaped form (`withJsonForms` in `lib/transcripts.ts`), replacement `[redacted]`.
- Upload names: `<session>.log.md`; when split, `<session>.log.part<i>of<n>.md`. Split only at line boundaries; the summary leads part 1; past 5 parts keep part 1 and the last part and note in part 1 which line range was dropped.
- Kaneo comment limit: `COMMENT_MAX` = 10,000 characters in `lib/board.ts`, including the `🔧 temper: ` marker. `postComment` cuts blindly past it; `sessionComment` must never rely on that cut.
- A failure to build or upload the readable record never stops the raw transcript upload, the comment, or anything else at a session's end: it becomes a note on the Transcript line.
- `temper session` live view on the VM redacts with the stored secrets; on the Mac it does not redact.
- Commits: subject line only, lowercase, at most 80 characters, no body, no trailer.

## Review Focus

1. A session still being written: a half-written last line, an agent whose meta exists but whose log doesn't yet — the live view must skip and pick it up on the next poll, never print a line twice or crash (Task 6 test).
2. A huge session (100+ MB, thousands of events): building the record must not read files over the watcher's `treeLimitBytes` guard; it gives a note instead (Task 4 test).
3. A result or text containing a secret only in JSON-escaped form, or split across a part boundary: redaction happens before splitting, so a secret is never cut in two (Task 3 test).
4. Multi-line `💬` text and commands with newlines: each record line stays one line per event in the split and the interleaved view; continuation lines are indented under their event so the split never separates an event's lines (Task 2/3 test).
5. A card with several sessions where only an older one has a readable attachment (pre-upgrade sessions have only `.jsonl.gz`): the fallback lists what exists and says plainly when a session has no readable record (Task 6 test).

---

### Task 1: The watcher's kept copy includes the agents' meta files

The kept copy under `~/.local/state/temper-watch/transcripts/<ticket>/` today copies only `agent-*.jsonl`, so `readTree` on it finds no agents (a meta makes an agent). Both the record and `temper tree`/`temper session` read that copy once Claude Code's own copy is gone.

**Files:**
- Modify: `lib/transcripts.ts` (`keepTranscript`, `subagentFiles`)
- Test: `test/transcripts.test.mjs`

**Interfaces:**
- Produces: `keepTranscript(...)` unchanged in signature; it now also copies each regular `agent-*.meta.json`. `transcriptUsage` and `uploadParts` still read only `.jsonl` files.

- [ ] **Step 1: Write the failing test** `keepTranscript copies the agents' meta files, so the kept copy reads as the same tree`: install the `nested` fixture (`installFixture` from `test/helpers/agent-tree-fixtures.ts`), keep it, then `assert.deepEqual(readTree(kept).agents, readTree(original).agents)` and assert a `.meta.json` exists beside each kept `agent-*.jsonl`. Add: a meta that is a symlink is not copied.
- [ ] **Step 2: Run** `node --test test/transcripts.test.mjs` — expect FAIL (kept tree has 0 agents).
- [ ] **Step 3: Implement**: copy regular `agent-*.meta.json` files beside the logs; keep `subagentFiles` (logs only) for usage and upload.
- [ ] **Step 4: Run** `node --test test/transcripts.test.mjs` — expect PASS.
- [ ] **Step 5: Commit** `keep the agents' meta files with a card's transcript`

---

### Task 2: Per-log events from the tree reader

**Files:**
- Modify: `lib/agent-tree.ts`
- Test: `test/agent-tree.test.ts` (the existing reader test file; find it with `grep -l readTree test/`)

**Interfaces:**
- Produces:
  ```ts
  export type SessionEvent =
    | { kind: 'say'; at: number | null; text: string }
    | { kind: 'think'; at: number | null; text: string }
    | { kind: 'call'; at: number | null; id: string; name: string; text: string } // text: describeCall's output
    | { kind: 'result'; at: number | null; id: string; text: string; isError: boolean };
  export function readEvents(sessionFile: string, agentId: string): SessionEvent[]; // agentId 'session' for the root
  export function agentLogFile(sessionFile: string, agentId: string): string;
  ```
  `AgentNode` gains `isFork: boolean`. `readEvents` reads the log the node names, skips a fork's replayed lines exactly as `addLine` does (same `forkId` rule), ignores a half-written last line, and throws `TreeFormatError` for the same broken lines `readTree` does. It uses the same `parseLine`, `blocks`, `describeCall`, `resultText` helpers — no copies.

- [ ] **Step 1: Write failing tests**: on the `nested` fixture, `readEvents(session, 'session')` returns events in file order; the count of `call` events equals the root's `calls`; every `result.id` matches an earlier `call.id`; a `think` event appears only for a non-empty thinking string (count them in the fixture and pin the number); for a fork agent (find or build one with `isFork: true` from the existing fork fixture case), no replayed parent line appears. A half-written last line (`appendHalfLine`) is not returned; a broken mid-file line (`breakLineMidFile`) throws `TreeFormatError`.
- [ ] **Step 2: Run** the test file — expect FAIL (`readEvents` not exported).
- [ ] **Step 3: Implement** `readEvents` and `agentLogFile`; set `isFork` on nodes from `meta.isFork`. Read the whole file each call (the live view polls only one build; no cache needed here).
- [ ] **Step 4: Run** the agent-tree tests — expect PASS, including the existing ones.
- [ ] **Step 5: Commit** `read a log's events with the tree reader's parsing`

---

### Task 3: The readable record, its text and its upload parts

**Files:**
- Create: `lib/session-record.ts`
- Test: `test/session-record.test.ts`

**Interfaces:**
- Consumes: `readTree`, `readEvents`, `drawTree`, `AgentNode` (Task 2); `redact` (`lib/events.ts`); `withJsonForms` (export it from `lib/transcripts.ts`).
- Produces:
  ```ts
  export type RecordLine = { at: number | null; agent: string; text: string }; // agent: node id; text without time
  export type Section = { agent: AgentNode; heading: string; lines: RecordLine[] }; // heading: the node's drawTree line
  export type Summary = { slowest: { call: string; ms: number; agent: string }[]; silences: { from: number; ms: number; agent: string }[]; timeline: { at: number; text: string }[] };
  export type SessionRecord = { sessionId: string; summary: Summary; sections: Section[] }; // main session first, then tree order
  export function buildRecord(sessionFile: string, opts: { now: number }): SessionRecord;
  export function summaryLines(summary: Summary, opts: { timeZone?: string; maxTimeline?: number; maxSilences?: number }): string[];
  export function recordText(record: SessionRecord, opts: { timeZone?: string; agent?: string; interleaved?: boolean }): string[];
  export function recordParts(record: SessionRecord, opts: { secrets: string[]; limit: number; timeZone?: string }): { name: string; bytes: Buffer }[];
  ```
  `recordText` by default is the file layout: summary, then each section under `## <heading>`. `interleaved: true` merges all sections by time, each line prefixed with the agent's short name (first word of its name, max 12 chars; `main` for the root). `agent` restricts to one node id.

- [ ] **Step 1: Write failing tests** on the `nested` fixture with `timeZone: 'UTC'`:
  - `sections[0].agent.id === 'session'`, and the remaining section order equals a depth-first walk of `readTree(...).root.children`; each heading equals that node's `drawTree` line.
  - A `▶` line for a 300-char command is 200 chars ending in `…`; a `↳` line is one line; an error result renders `↳ ✗`; `💬` text is not cut; multi-line `💬` text renders continuation lines indented by two spaces under its line.
  - `summary.slowest` has at most 5 entries, sorted by `ms` descending, each ending at its matching result; `summary.silences` holds only gaps over 180,000 ms (add a synthetic 4-minute gap to a copy of the fixture and assert it is found, and a 2-minute one is not).
  - `recordParts` with a secret in a result and its JSON-escaped form: neither appears in any part; `[redacted]` does.
  - `recordParts` with a small `limit`: parts are named `<id>.log.part<i>of<n>.md`; joined they equal the unsplit text; no part starts mid-line or splits an event from its continuation lines; part 1 starts with the summary.
  - With a `limit` forcing 7 parts: exactly 2 parts are returned (`part1of2`, `part2of2`), part 1 says `lines <a>–<b> were cut` with the right range.
  - Under the limit: one part named `<id>.log.md`.
- [ ] **Step 2: Run** `node --test test/session-record.test.ts` — expect FAIL (module missing).
- [ ] **Step 3: Implement** `lib/session-record.ts`. Redact the whole rendered text first, then split by bytes at line boundaries using the same `HEADROOM` rule as `uploadParts` (export it, or the computed part size, from `lib/transcripts.ts`).
- [ ] **Step 4: Run** the test — expect PASS.
- [ ] **Step 5: Commit** `build a readable record of a session from the tree reader`

---

### Task 4: The watcher attaches the record and fits the summary into its comment

**Files:**
- Modify: `lib/watch.ts` (`uploadTranscript`, `sessionTree`, `postSessionComment`), `lib/session-comment.ts`, `lib/board.ts` (`upload` takes a content type)
- Test: `test/watch.test.mjs` (beside `a session's transcript is kept on the VM and linked from its comment`), `test/session-comment.test.mjs`

**Interfaces:**
- Consumes: `buildRecord`, `summaryLines`, `recordParts` (Task 3).
- Produces: `board.upload(ref, { name, bytes, contentType? })` defaulting to `application/gzip`; readable parts upload as `text/markdown`. `sessionComment({..., summary?: string[] | { note: string } | null })`: a `Summary:` block after the tree. `sessionComment` budgets its output to `COMMENT_MAX` minus the marker: when over, it drops summary timeline lines first, then silences, adding `(more in the readable record)`; only then does it cut the tree with `drawTree`'s own `maxLines` (redraw with fewer lines). Export `COMMENT_MAX` and `MARKER` lengths as needed from `lib/board.ts`.
- The Transcript line links the raw parts and then the readable parts: `Transcript: [<id>.jsonl.gz](…), [<id>.log.md](…)`. A readable record that couldn't be built or uploaded adds `; readable record not attached — <reason>`.
- The record is built from the kept copy (`kept.file`), inside the same `treeLimitBytes` guard as `sessionTree`, and `clearTreeCache()` runs after it.

- [ ] **Step 1: Write failing tests**:
  - Extend the transcript test: uploads are `[<id>.jsonl.gz, application/gzip]` then `[<id>.log.md, text/markdown]`; the Transcript line links both; the readable upload contains `💬`/`▶` lines from the scripted session and no secret.
  - `a readable record that can't be built leaves the raw upload and the comment intact` (make the kept session's meta unreadable, or force the guard).
  - In `test/session-comment.test.mjs`: **`a 60+ agent build keeps the end-of-session comment under 10,000 characters with both the tree and the summary`** — build a tree of 65 agents with long names (generate with the fixture helpers or a synthetic session), a summary with 5 slowest, 10 silences and 40 timeline lines, long commits and files lists; assert `(MARKER + ' ' + text).length <= 10_000`, the text contains `Agents:` and `Summary:` and at least one slowest-command line, and does not contain `[… cut to fit]`.
- [ ] **Step 2: Run** both test files — expect FAIL.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** both test files — expect PASS, including existing transcript tests.
- [ ] **Step 5: Commit** `attach a readable record to the card and put its summary in the comment`

---

### Task 5: Kaneo accepts the readable file (live check)

The fake board accepts any content type; Kaneo's `/task/image-upload` may not. This is checked once, live, by the controller (not an implementer), before Task 6.

- [ ] **Step 1:** With the user's agreement given at plan review, upload a 3-line `session-record-check.log.md` as `text/markdown` to TEMPER-88 with `temper-board` (or a short node script using `createBoard(...).upload`), then download its URL with the Kaneo bearer token and compare bytes.
- [ ] **Step 2:** If refused, retry as `text/plain`; if that is refused too, upload as `application/octet-stream`. Record the content type that works as a ruling and change Task 4's constant if needed (one commit: `upload the readable record as <type>`).
- [ ] **Step 3:** Post the result on TEMPER-88.

---

### Task 6: `temper session`

**Files:**
- Create: `lib/vm/session-command.ts`
- Modify: `lib/vm/tree-command.ts` (move the shared build choice out), `lib/vm/builds.ts` (the shared choice lives here: `chooseBuild`), `lib/vm/main.ts` (register `session`), `lib/board.ts` (`download(url): Promise<Buffer>` with the bearer token), `README.md` (VM command list, after `temper tree`)
- Test: `test/vm-session-command.test.ts`; `test/vm-tree-command.test.ts` must still pass unchanged.

**Interfaces:**
- Consumes: `buildRecord`, `recordText` (Task 3); `cardBuilds`, `localBuilds`, `recentBuilds`, `isCardRunning`, `isLocalRunning` (`lib/vm/builds.ts`); `kaneoCheck` (`lib/vm/checks.ts`) for a Kaneo session on the VM; stored secrets via `SECRETS.kaneo.stored`, `SECRETS.github.stored` and `readBotLogin` (`lib/vm/secrets.ts`, `lib/keyfile.ts`).
- Produces: `chooseBuild(vm, ask, all): Promise<Build | number>` shared by `tree` and `session` (returns an exit code when it printed a list or an error). Usage: `temper session [<ticket> | --list | <number>] [--agent <n>]`, `runsOnMac: true`.
- Behaviour:
  - The build choice and messages are `temper tree`'s, with `temper session` in place of `temper tree`.
  - A ticket shows its latest session; when the card has several, it first prints `other sessions: 2 <id> <start>, 3 …` and `temper session <number>` opens one (numbers from `--list`).
  - `--agent <n>`: `<n>` is the agent's 1-based line among the agent lines `temper tree` draws for that build (depth-first). Out of range: `there is no agent <n>: temper tree <build> numbers them` and exit 1.
  - Default view is interleaved; with `--agent`, that agent's lines without prefix.
  - Live: when `vm.screen.isTTY` and the build is running, print every line so far, then every 2 s print only lines not yet printed (key by event identity: agent id + event index), until the build ends or Ctrl-C (`Cancelled` → exit 0). Otherwise print once and exit 0.
  - VM redaction: every printed line passes through `redact` with the stored secrets (bot password, Kaneo key, GitHub token), each with its JSON-escaped form. Per-card Kaneo keys live only in the watcher's memory and are deleted when the session ends: note this in the help.
  - Fallback (VM only): a ticket with no session files left asks Kaneo for the card (the watched board whose slug matches the ticket's prefix), reads its comments, takes each `Session <id>` comment's `.log.md` / `.log.part*.md` links, downloads the latest session's parts in order and prints them (with `--agent`, only that agent's `## ` section). A session whose comment has no readable link: `<id> has no readable record on the card (it ended before temper <version>)`.
  - Mac: `temper session <ticket>` says `card builds run on the watcher VM: run temper session <ticket> there` (exit 1), as `tree` does.

- [ ] **Step 1: Write failing tests** through `main()` with `fakeVm` (prior art: `test/vm-tree-command.test.ts`):
  - a finished card build prints the file layout once (summary first) and exits 0; `--agent 2` prints only that agent's lines.
  - a running build in a TTY prints, then after a fake 2 s sleep prints only the new lines appended to an agent log (no line twice), then stops on `Cancelled` with exit 0.
  - a half-written line appended mid-follow is not printed until it is whole.
  - **`the live view on the VM redacts the watcher's secrets in what it prints`**: write the stored Kaneo key and bot password where `SECRETS`/`readBotLogin` read them, put both (one JSON-escaped) in a running build's result lines; assert no printed line contains either and `[redacted]` appears; on the Mac (`platform: 'darwin'`) the same session prints unredacted.
  - `--list`, `<number>`, no-argument with one and with two running builds: same outputs as `temper tree` with the name changed.
  - fallback: no session files, fake Kaneo serving a `Session <id>` comment with two `.log.part` links → the parts are downloaded with the bearer token and printed in order; a session with only `.jsonl.gz` prints the "no readable record" line.
  - Mac with a ticket: the VM message, exit 1.
- [ ] **Step 2: Run** `node --test test/vm-session-command.test.ts` — expect FAIL.
- [ ] **Step 3: Implement**; move the build choice into `chooseBuild` and switch `tree` to it; add `download` to the board; register the command; write the README entry (what it shows, live/once, `--agent`, the fallback, the Mac, redaction).
- [ ] **Step 4: Run** `node --test test/vm-session-command.test.ts test/vm-tree-command.test.ts test/vm-entry.test.ts` — expect PASS.
- [ ] **Step 5: Commit** `add temper session, which shows a build's readable record live`
