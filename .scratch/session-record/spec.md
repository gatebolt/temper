# Spec: a readable record of each card session, on the board and in `temper session` (TEMPER-88)

Status: ready-for-agent
Card: TEMPER-88 (Kaneo project `zqiii0hpxvhtg35bqxvqr4ll`; pass `--project`, this repo's `.claude/temper.md` has no Board line)
Depends on: TEMPER-86 (`temper tree`), whose session reader this builds on. **Not merged to main when this spec was written (2026-12-20). Do not build until it is.**
Grill record: `.scratch/session-record/decisions.md`, also posted on TEMPER-88.

## Problem Statement

When a card session ends, the watcher uploads the raw transcript (`.jsonl.gz`, secrets removed) to the card. Reading it means writing scripts: TEMPER-82 needed several hand-written ones to find that ROW-45 spent 9 min 49 s on a `docker pull`. And while a card builds, the only way to see what Claude is saying and running is a `tail -F` on the session file piped through a Node one-liner. Only the main session's transcript reaches the card, while most of the work, and most of the slow steps, happen inside agents.

## Solution

When a watcher card session ends, the watcher attaches a **readable record** to the card, beside the raw transcript. The record is a markdown file with one line per event and its time: `💬` what Claude said, `▶` each command or tool it started, `↳` its result (cut short), and `🧠` its thinking where readable. It covers the main session and every agent. A short **summary** sits at the top (the slowest commands, long silences, a timeline of progress lines and commits), and the same summary goes into the end-of-session comment beside TEMPER-86's tree.

A new command, `temper session`, shows the same record in the terminal, on the VM and on the Mac. It follows a running build live until Ctrl-C and prints a finished one once. On the VM it reads the watcher's kept copy, or the card's attachment once that copy has been cleared.

## User Stories

1. As someone running temper builds, I want a readable record attached to the card when a session ends, so that I can see what the session did without writing a script.
2. As someone reading a card, I want the raw transcript to stay attached beside the readable one, so that I still have the full evidence.
3. As someone reading a record, I want every agent's work in it, not only the main session's, so that slow steps inside agents are visible.
4. As someone reading a record, I want the main session first and then one section per agent in `temper tree`'s order, each headed by its tree line, so that it reads the same way the tree draws.
5. As someone reading a record, I want each line stamped with its time, so that I can see where the time went.
6. As someone reading a record, I want what Claude said shown whole with `💬`, so that I follow its reasoning.
7. As someone reading a record, I want each command or tool shown with `▶`, cut at about 200 characters, so that long commands don't swamp the page.
8. As someone reading a record, I want each result shown as one `↳` line cut at about 200 characters, so that I see whether it worked without the whole output.
9. As someone reading a record, I want readable thinking shown with `🧠`, and unreadable thinking left out, so that the record holds no empty lines.
10. As someone reading a record, I want a summary at the top listing the 5 slowest commands, so that a 10-minute `docker pull` is the first thing I see.
11. As someone reading a record, I want silences over 3 minutes listed in the summary, so that stalls stand out.
12. As someone reading a record, I want a short timeline of progress lines and commits in the summary, so that I see the session's shape at a glance.
13. As someone reading a card, I want the summary in the end-of-session comment too, beside TEMPER-86's tree, so that I don't have to open a file for the headline.
14. As someone reading a card for a big build (60+ agents), I want that comment to stay under Kaneo's 10,000-character limit with both the tree and the summary in it, so that posting it never fails.
15. As the card's owner, I want secrets removed from the readable file the same way as from the raw transcript, so that attaching it leaks nothing.
16. As the watcher, I want a readable file too big for Kaneo's upload limit split into parts at line boundaries, each readable on its own, so that the upload never fails.
17. As someone reading a split record, I want the summary at the top of part 1, so that the headline is always in the first file.
18. As the watcher, I want a record that would need more than 5 parts cut to the first and last parts, with a note in part 1 saying which lines were dropped, so that one runaway session can't flood the card.
19. As someone reading a card with several sessions (a resumed build), I want one readable file per session, named after the session like the raw file, so that I can tell them apart.
20. As someone watching a card build on the VM, I want `temper session <ticket>` to follow the record live until Ctrl-C, so that I see what Claude is doing while it happens.
21. As someone watching a build, I want `temper session` with no argument to show the build running now, or list the builds to pick from when there are several, the same way `temper tree` chooses.
22. As someone looking back, I want `temper session --list` and `temper session <number>` to work like `temper tree`'s, so that I learn one way to choose a build.
23. As someone watching a card with several sessions, I want the latest session shown by default and the others listed, so that I can open an earlier one.
24. As someone watching a build, I want all agents' lines shown live in time order, each prefixed with the agent's short name, so that I can follow everything at once.
25. As someone watching a build, I want `--agent <n>` to follow one agent only, `<n>` being its line in `temper tree`, so that I can focus on the one that's slow.
26. As someone watching a card on the VM, I want the live view redacted with the watcher's secrets, the same as the saved file, so that a terminal or a screen share leaks nothing.
27. As someone looking back at an old card on the VM, I want `temper session <ticket>` to download and print the card's readable attachment when the VM's kept copy has been cleared, so that old sessions stay readable.
28. As someone running a local build on the Mac, I want `temper session` to show my build's record live, so that I get the same view without the watcher.
29. As someone running a local build, I accept that nothing is saved for it on any board, since local builds have no card session (as TEMPER-86 decision 5).
30. As someone on the Mac, I want my own session shown unredacted, since it's my own machine and my own secrets.
31. As someone whose Claude Code changed its file format, I want a clear message naming the file and version, never a crash or a wrong record, the same as `temper tree`.
32. As someone reading the README, I want `temper session` documented in the VM command list, so that I know it exists.

## Implementation Decisions

- **One reader.** The record is built on TEMPER-86's session reader, which already turns a session's files into agents (linked by the `Agent` call's id = the child's `meta.toolUseId`, at any depth), their start times and their order. No second parser of the session files. Where the record needs per-event lines the tree reader doesn't keep, the reader is extended, not copied. It still reads only the bytes a log gained since the last read, and still never writes to Claude Code's files.
- **The readable record module** is a deep module with a small interface:
  - from a session file to a record: the summary plus each section's lines (main session, then agents in tree order, each headed by its tree line);
  - from a record to text, optionally for one agent, interleaved or by section;
  - from a record plus the secrets list and an upload limit to upload parts (name and bytes).
- **Line format:** `HH:MM:SS <mark> <text>`, with marks `💬` (text whole), `▶` (tool and its input, cut at ~200 characters), `↳` (the result's first line or a short form, cut at ~200 characters, marked when it was an error) and `🧠` (only where the thinking has readable text). The interleaved live view prefixes each line with the agent's short name.
- **Summary:** the 5 slowest commands (a `▶` to its `↳`, with duration and agent), silences over 3 minutes (a gap between consecutive events in one agent's log, with where it happened), and a timeline of progress lines (the `<phase>: <step> — …` shape) and commits. The summary sits at the top of the file and goes into the end-of-session comment.
- **Comment size:** `sessionComment` gains the summary. TEMPER-86 already caps its tree at 100 lines. The comment as a whole must stay under Kaneo's 10,000-character limit: the summary is cut first (fewer timeline lines, then fewer silences), with a note pointing to the attachment, before the tree is cut further. After the summary and the tree, the commits list is cut last ("… N more"), so `postComment` never has to cut.
- **Upload:** beside the raw `<session>.jsonl.gz`, the watcher uploads `<session>.log.md`, or `<session>.log.part<i>of<n>.md` when it is over the upload limit. Parts split only at line boundaries, and the summary leads part 1. Past 5 parts, only the first and last are kept, and part 1 carries a note naming the dropped line range. A failure to build the readable file is logged and noted on the comment's transcript line. It never stops the raw upload or the session's other end steps.
- **Redaction:** the same `redact` and secrets list as the raw transcript (including each secret's JSON-escaped form), applied to the rendered text. The VM's live view applies it to every line it prints. The Mac's view of local sessions does not redact.
- **Sessions per card:** one readable file per session, named after its session id. The comment's transcript line links both files.
- **`temper session`** is a new VM command in the same command table as `logs` and `tree`. Like `tree`, it also runs on macOS. Usage: `temper session [<ticket> | --list | <number>] [--agent <n>]`.
  - `--agent <n>` counts agents in the order `temper tree` draws them, from 1, leaving out `now:` lines. The root is the main session and isn't numbered.
  - The build choice is TEMPER-86's (decision 4 and its build-grill rulings): the running build, a list to pick from, a ticket, `--list` (20 most recent), or `<number>`.
  - A running build is followed live: print what exists, then new lines as they are written, until Ctrl-C (exit 0). A finished build, or output that isn't a terminal, prints once and exits.
  - A ticket with several sessions shows the latest and lists the others, which are chosen by number.
  - On the VM, sources are tried in order: the live session files, the watcher's kept copy under its state folder's `transcripts/<ticket>/`, then the card's readable attachment, downloaded and printed. `--agent` against an attachment selects that agent's section.
  - On the Mac, `temper session <ticket>` says card builds run on the watcher VM, as `temper tree` does.
- **Kept copy:** the watcher already keeps the main transcript and, since 0.0.4, the agents' logs. The record is built from that kept copy, so the VM view and the attachment show the same thing.

## Testing Decisions

Good tests drive the public seams and check what a user sees: the text, the uploaded file names and bytes, the comment. They don't reach into how the reader stores things. Fixtures are TEMPER-86's trimmed real agent files (nested, older meta with no model, failed, running), extended where a case needs it.

- **Seam 1, the readable record**, on recorded fixtures (prior art: `test/transcripts.test.mjs` for `uploadParts`, and TEMPER-86's reader tests):
  - section order follows the tree, and each section is headed by its tree line;
  - each mark's format and the ~200-character cuts; unreadable thinking is left out;
  - the summary's 5 slowest commands, silences over 3 minutes, and timeline;
  - redaction, including a JSON-escaped secret;
  - a split at line boundaries with the summary leading part 1; the 5-part safety net and its note;
  - a format break gives a clear error naming the file.
- **Seam 2, `temper session` through `main()` with the fake VM** (prior art: TEMPER-86's `vm-tree-command` test):
  - following live, and printing once when finished or not a terminal;
  - interleaved lines with agent prefixes, and `--agent <n>`;
  - `--list` and `<number>`, the latest session by default and the others listed;
  - falling back to the card's attachment when the kept copy is gone;
  - the Mac's local view, and its message for a ticket.
  - **Required:** the live view on the VM redacts the watcher's secrets in what it prints, not only in the saved file.
- **Seam 3, the watcher's end of session** (prior art: the raw-upload test in `test/watch.test.mjs` that checks `<session>.jsonl.gz` and the `Transcript:` line):
  - the readable file or its parts upload beside the raw file, and the transcript line links both;
  - the comment carries the summary;
  - a failure to build the readable file leaves the raw upload and the comment intact.
  - **Required:** a big build (60+ agents) gives an end-of-session comment under 10,000 characters that still holds both TEMPER-86's tree and the summary.

## Out of Scope

- Saving anything for local builds.
- Replacing the raw transcript attachment.
- A web page view.
- The Incus sandbox (logs stay in the container, as TEMPER-82 decision 9 and TEMPER-86 say).
- Windows.
- Changes to `temper logs` or `temper tree` beyond sharing the reader and the build choice.

## Further Notes

- Keep it one pull request unless it runs past ~400 lines of non-fixture code. If it does, the natural split is (1) the record module and `temper session`, and (2) the watcher's upload and comment. Ask before splitting.
- Write rulings made while building onto TEMPER-88 as they happen.
