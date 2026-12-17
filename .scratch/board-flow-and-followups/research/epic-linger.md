# Why the Epic card session didn't exit (TEMPER-23 rig test, 2026-12-16)

No rig logs on this machine (~/.local/state/temper-watch has no cards/ entries for it); the rig's session
transcript and cards/<ticket>.stderr.log would settle it.

Verified:
- Card sessions are headless `claude -p` (lib/watch.mjs ~707); they exit when the turn ends and no background task runs.
- supervise() stops a session endGraceMs (60 s) after hasEnded turns true (lib/watch.mjs ~757); it reads only the
  board, never whether the turn has finished (run.result).
- hasEnded (lib/workflow.mjs ~110): ready-to-land, Done, Blocked, or any unfinished blocker.
- skills/card/SKILL.md "How a session ends" says to TaskStop background work; the Epic section doesn't repeat it.
- Epic step 5 moves to Done before ExitWorktree; step 6 links the blocker (end state) before commit + move.

Inferred, either:
1. a background job (the live run's server on the direct path, or a subagent) kept `-p` alive, or
2. the session was still working: step 6's early blocker link started the 60 s clock mid-turn.
