# Spec: `temper tree` — a live tree of a build's agents (TEMPER-86)

Status: ready-for-agent
Card: TEMPER-86 on the TEMPER Kaneo board. The grill record is on the card and in `decisions.md` beside this file. The nested-agent research is in `research/nested-agents.md`.

## Problem Statement

A temper build starts many agents: an implementer and a reviewer per task, fix rounds, the review panel, and the agents those agents start. While a build runs, nothing shows them. `temper logs` gives one line per progress step, so a 10-minute `docker pull` inside an implementer (ROW-45, TEMPER-82) went unseen until someone read the transcript afterwards. The person running temper can't see, while it happens, which agents are running, which are done, which failed, how long each took, or what a running one is doing right now.

## Solution

A new `temper tree` command draws a build's agents as a tree in the terminal and redraws it every 2 seconds until Ctrl-C. It works on the watcher VM (card builds) and on the Mac (local builds), and reads only Claude Code's own session files. Each agent gets one line: ✓ done, ⏳ running or ✗ failed, then its name, minutes, model and tool-call count. A running agent also gets a `now:` line with the command it is running and for how long. Agents started by agents are nested beneath them, at any depth. The top line names the build (the card on the VM, the branch on the Mac), the total time and the agent count, plus the watcher's limits on the VM.

`temper tree` shows the build running now, or lists the running ones to choose from when there are several. `temper tree ROW-45` shows that card's build, running or finished. `temper tree --list` lists the 20 most recent builds, and `temper tree <number>` opens one from that list. A finished build prints its final tree once. When a watcher session ends, its final tree goes into the card's end-of-session comment.

## User Stories

1. As someone running temper builds, I want `temper tree` to show the agents of the build running now, so that I can see where its time goes while it happens.
2. As someone running temper builds, I want the tree to redraw every 2 seconds until I press Ctrl-C, so that I can leave it open and watch.
3. As someone running temper builds, I want each agent to show ✓, ⏳ or ✗, so that I can see at a glance what is done, running or failed.
4. As someone running temper builds, I want each agent line to show its name (its description), minutes, model and number of tool calls, so that I can tell slow or busy agents apart.
5. As someone running temper builds, I want a running agent to show a `now:` line with the command it is running and for how long, so that I can spot a long `docker pull` or a stuck test run.
6. As someone running temper builds, I want agents started by agents nested beneath their parent at any depth, so that a review panel's reviewers sit under the panel, not beside it.
7. As someone running temper builds, I want an agent's start time to come from the moment its parent started it, so that minutes aren't inflated by the earlier-stamped note each agent log opens with.
8. As someone running temper builds, I want ✗ to mean the agent ended with an error or was stopped, so that failures stand out from finished work.
9. As someone running temper builds, I want a field the files don't carry (an older agent with no model, or no finished flag) to show `?`, so that the tree never guesses.
10. As someone running the watcher on a VM, I want the top line to show the card, the total time and the watcher's limits, so that I can see how close the session is to its stall or cost limit.
11. As someone building locally on the Mac, I want the top line to show the branch, total time and agent count, so that I know which local build I'm looking at.
12. As someone running the watcher, I want `temper tree ROW-45` to show that card's build, running or finished, so that I can look at one card directly.
13. As someone with several builds running, I want plain `temper tree` to list them and let me pick one, so that I don't have to look up ids.
14. As someone running temper builds, I want `temper tree --list` to show the 20 most recent builds, newest first, finished ones included, so that I can go back to one that ended.
15. As someone running temper builds, I want `temper tree <number>` to open a build from that list, so that picking one takes a single short command.
16. As someone looking at a finished build, I want its final tree printed once, so that I get a record without a redraw loop.
17. As someone piping or redirecting the output, I want the tree printed once with no redraw, so that I can save it or grep it.
18. As someone building on the Mac, I want `temper tree` to run there, even though the other `temper` commands refuse to run off Linux, so that local builds can be watched too.
19. As someone building on the Mac, I want it to show builds from the repo I'm in and its `.claude/worktrees/*`, so that other projects' sessions don't crowd the list.
20. As someone on the Mac outside a git repo, I want to be told to run it from inside one, so that I know why nothing is shown.
21. As someone on the Mac, I want `temper tree ROW-45` to tell me that card builds run on the watcher VM and to run it there, so that I'm not left wondering why the card isn't found.
22. As someone on the Mac, I want a local build to count as running when its logs changed in the last 15 minutes, or a tool call is still waiting for its result, so that a long silent command doesn't make a live build look finished.
23. As someone watching a live build, I want a half-written last line in a log that is still being written to be ignored and read whole on the next redraw, so that a busy agent never breaks the tree.
24. As someone whose Claude Code changed its file format, I want the tree to stop with a message naming the file and the Claude Code version that wrote it, so that I never act on a wrong tree.
25. As a card's reader on Kaneo, I want the end-of-session comment to carry the session's final tree, beside time and tokens, so that the card keeps a record of where the time went.
26. As a card's reader on Kaneo, I want a large tree cut off after 100 lines with "… N more agents", so that the comment stays readable.
27. As someone running the watcher, I want a tree that can't be read to become a one-line note in the end-of-session comment, so that it never holds up the comment or the card.
28. As someone running temper, I want the tree never to write to Claude Code's files, so that watching a build can't disturb it.
29. As someone reading the README, I want `temper tree` documented in the VM command list, so that I know it exists and how to choose a build.
30. As someone running `temper --help`, I want `tree` listed with a one-line summary, and `temper tree --help` to explain the build choice, so that I don't need the README at hand.

## Implementation Decisions

**Where the data comes from** (checked against the real files; see the card and the research note):

- A session is `<config>/projects/<encoded folder>/<session>.jsonl`, and its agents are `<session>/subagents/agent-<id>.jsonl` plus `agent-<id>.meta.json`. The config is `CLAUDE_CONFIG_DIR`, or `~/.claude` when that isn't set, the same lookup the transcript code already uses. The layout is the same on the Mac and the VM.
- All agents are stored flat in one `subagents/` folder, whatever their depth.
- **Parent link:** a child's `meta.toolUseId` equals the id of an `Agent` tool call in its parent's log. That parent is the main session log for depth 1, or another agent's log for depth 2 and below. Links are found by indexing every `Agent` call id across all the session's logs, so any depth works the same way. `meta.parentAgentId` (present only at depth ≥ 2) is checked against the found parent; a disagreement is a format break.
- **Start time:** the timestamp of the parent's `Agent` call, never the first line of the agent's own log, which is a copied note stamped earlier. The main session starts at its first line.
- **End and status:** an agent is done when its parent's log holds the result of its `Agent` call. It is ✗ when that result is an error, or when the meta says it was stopped by the user. It is ⏳ while there is no result. When `finished` or `model` is missing (about 190 older meta files), the field shows `?` and nothing is guessed.
- **`now:`** is the last tool call in a running agent's own log that has no result yet. It shows the call (the Bash command, or the tool name and its main argument, cut short) and how long it has waited.
- **Calls** counts an agent's tool calls in its own log. **Model** is the meta's `model`, shown short.

**Modules:**

- **Agent tree reader (new, deep):** given a session log path and a clock, it returns either a tree (the session root and nested agents, each with name, start, end or running, status, model, calls, and `now`) or a format error naming the file and the Claude Code version from that file's lines. It only reads; it opens no file for writing. Tolerance: in a file still being written, an incomplete final line is skipped (the next redraw reads it whole). These stop the tree: a line that isn't JSON before the last one, a meta file that isn't JSON, a meta with no `toolUseId`, an agent whose `toolUseId` matches no `Agent` call, a `parentAgentId` disagreement, or a log shape it doesn't recognise. Only regular files are read, as in the existing transcript code.
- **Tree drawing (new):** turns a tree into lines. It takes a top-line header (card or branch, total minutes, agent count, and limits when given) and an optional line cap. With a cap it ends with "… N more agents". Indentation shows nesting. Pure, with no I/O.
- **Build finder (new):** finds the builds `temper tree` can show.
  - On the VM: a card's sessions come from the watcher's state: the card state file's session list, `sessions.jsonl` for finished sessions, and the kept transcript copies under the watcher's transcripts folder when Claude Code's own copy is gone. The running card build is the card session that has no `sessions.jsonl` line yet.
  - On the Mac: sessions whose encoded folder is the current repo's top level or one of its `.claude/worktrees/*`. A session is running when any of its logs changed in the last 15 minutes or a tool call is still waiting for its result.
  - Recent builds are sorted newest first, 20 at most, and numbered for `temper tree <number>`.
- **`temper tree` command (new):** a VM command alongside `limits` and `logs`, with `--list`, a ticket, or a number.
  - Choosing a build: with no argument, it shows the one running build; it lists them to pick from when there are several, and says so when none is running.
  - The Linux-only check: `tree` is the one command allowed to skip the systemd/Linux refusal and run on macOS. Every other command still refuses there. It isn't taken under the command lock.
  - Redraw: it redraws every 2 seconds on a terminal until Ctrl-C, and when the build finishes it shows the final tree and exits. When the output isn't a terminal, or the build is finished, it prints once.
  - On the Mac: a ticket says card builds run on the watcher VM and to run `temper tree <ticket>` there. Outside a git repo it says to run it from inside one.
  - The top line on the VM shows the limits from the watch settings (TEMPER-82).
- **End-of-session comment (changed):** the session comment takes an optional tree text and adds it, in a code block, after the time and tokens, capped at 100 lines. The watcher reads the session's tree when it writes that comment (from the transcript files it already finds). A format error becomes a one-line note ("tree not drawn: …") and never fails the comment.
- **README:** `temper tree` goes in the VM command list, with the build choice and the Mac use.

## Testing Decisions

Tests check behaviour that can be seen from outside: the tree's lines and the command's output and exit code, never internal structures. There are three seams.

1. **Reader and drawing.** The tests build session folders in a temp dir from **recorded fixtures: trimmed real agent files from this Mac, with secrets and private paths removed**. They include an older meta with no `model` or `finished`, so the tested format is Claude Code's real one. They cover:
   - nesting at depth 1 and depth 2 (real), and depth 3 (made up from the same shapes)
   - **an agent's start coming from its parent's `Agent` call time, not its log's first, earlier-stamped line**
   - ✓, ⏳ and ✗ (error result and stopped by user), and `?` for missing fields
   - `now:` on a running agent, with its waiting time from a fixed clock
   - the tool-call count
   - **an incomplete last line in a growing file being skipped, with the tree drawn from the rest**
   - the format breaks that stop the tree: a broken line mid-file, a missing `toolUseId`, an orphan agent and a `parentAgentId` disagreement. Each gives a message naming the file and version.
   - the 100-line cap with "… N more agents"
   - the reader never writing: the fixture files are unchanged afterwards
   Prior art: `test/transcripts.test.mjs` (fixtures in temp dirs) and `test/session-log.test.mjs`.
2. **The `temper tree` command,** through the existing `main()` entry with the fake VM (prior art: `test/vm-limits-command.test.ts`, `test/vm-logs.test.ts`, `test/vm-status.test.ts`). It covers:
   - the build choice: none running, one, several, a ticket (running and finished), `--list`, `<number>`, and a number out of range
   - running on macOS while another command still refuses there
   - a ticket on the Mac, and outside a git repo
   - the limits on the VM's top line
   - printing once when the output isn't a terminal
   - one live test: the redraw starts and stops cleanly on Ctrl-C (prior art: `test/vm-pty.test.ts`, `test/vm-terminal.test.ts`)
3. **The end-of-session comment,** through the existing `sessionComment` seam (`test/session-comment.test.mjs`). It covers the tree after time and tokens, the 100-line cap, and the one-line note for an unreadable tree. One watcher test (`test/watch.test.mjs`) checks that the comment carries the tree of the session it ran.

## Out of Scope

- A web page view (it could be its own card later).
- Card builds in the Incus sandbox: their logs stay in the container (TEMPER-82 decision 9).
- Windows.
- Matching a ticket to a local worktree on the Mac.
- Saving local builds' trees anywhere.
- Writing to, or cleaning up, Claude Code's files.

## Further Notes

- No agent deeper than 2 has been seen in 3,409 meta files (Claude Code 2.1.282–2.1.353). Deeper chains are assumed to link the same way, and a made-up depth-3 fixture covers them.
- Depends on TEMPER-82: `sessions.jsonl` and the watcher limits, merged in PR #37 (2db5b68).
- One pull request, even past ~400 lines (the user's decision, 2026-12-19).
