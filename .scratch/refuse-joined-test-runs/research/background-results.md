# How the session log records a background command's end

Checked 2026-12-30 on Claude Code session logs on one Mac (versions seen include 2.1.353, 2.1.357 and 2.1.358),
plus two live `claude -p` runs on 2.1.358.

- The call's own result holds `toolUseResult.backgroundTaskId`. The end comes later, as a `<task-notification>` with
  `<tool-use-id>` (the id of the Bash call), `<status>` and a `<summary>` ending in "exit code N".
- It is found in three kinds of line, and any one of them can be the only one: `queue-operation` (`content`), `user`
  (`origin.kind` is `task-notification`) and `attachment` (`attachment.type` is `queued_command`, text in `prompt`).
- Live: a script with exit 3 gave `failed`, exit code 3; one with exit 0 gave `completed`, exit code 0. Both had a
  `queue-operation` and a `user` line.
- 2,526 of 2,725 background commands had a recorded end. All 78 in earlier headless (`sdk-cli`) sessions did.
  199 had none; in 185 of them a stop tool was called at some point in the session, which may or may not be the cause.
- `completed` can come with exit code 1: read the exit code, not the status.
- `killed` and `stopped` ends had no exit code. 137, 143 and 144 were also seen with `failed`. `logged-commands.ts` treats
  137 and 143 as "no result" today; what 144 means was not checked.
- Claude Code also moves slow foreground commands to the background by itself. They have the same `backgroundTaskId`.
- Only lines of these three shapes should count: a command's own output could print the same text.
- `lib/team/worktree-snapshots.ts` saves the files before each Bash call. Nothing is saved when a background command
  ends, so how to tell that files changed during the run is still to be designed.
