# TEMPER-86 build grill (2026-12-19)

1. A local build is running when its logs (or any agent's log) changed in the last 15 minutes, or a tool call is still waiting for its result. Anything older shows as finished.
2. `temper tree <ticket>` on the Mac says that card builds run on the watcher VM and to run it there. It does not match local worktrees.
3. `tree` skips the Linux-only check and runs on macOS. Every other `temper` command still refuses there.
4. On the Mac it shows builds from the current repo and its `.claude/worktrees/*`. Outside a git repo it says to run it from inside one.
5. `--list` shows the 20 most recent builds, newest first. `temper tree <number>` uses that numbering.
6. Unreadable files: an incomplete last line of a file still being written is ignored, and the next redraw reads it whole. Real format breaks stop the tree with a message naming the file and the Claude Code version: a missing `toolUseId`, a line that isn't JSON before the last one, and the like. Both cases are tested.
7. The card comment carries the full tree in a code block, cut off after 100 lines with "… N more agents".
8. When the output isn't a terminal, or the build has finished, it prints once and exits.
9. The Mac's top line shows the branch, total time and agent count, without limits.
10. "calls" counts an agent's tool calls.
The card's defaults stand: redraw every 2 s, ✗ for an error or a stop, `?` for a missing field.
