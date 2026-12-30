---
description: "Do one piece of work here: grill it, build it and open a pull request."
argument-hint: "<ask> | build"
---

# temper work

The ask: $ARGUMENTS

This command builds one piece of work in this session and ends in a pull request.
The kind's skill it loads does the work.

This command makes no `temper-board` call and no `temper-preflight creds`: it
needs no board.

Load `temper:progress` before the first step.

## 1. The ask

When `.claude/temper.md` has a `- Build:` line, before anything else, `build`
included, say *`.claude/temper.md` has a `- Build:` line, which temper no longer
reads: delete it.* and stop.

When the whole argument is exactly `build`, load `temper:work-feature` with
`build`. It resumes a feature after `/to-spec`. Only the whole argument resumes:
`/temper:work build a CSV export` is a new ask.

With no ask, ask what the work is.

Done when you have an ask, or have handed over to resume, or have stopped.

## 2. The kind

Settle the kind first, before any worktree, because the branch name and a
refactor's baseline depend on it. Load `temper:kinds` and ask only its first
question, alone. Then go by the kind:

- **feature**: load `temper:work-feature` with the ask.
- **improvement**: load `temper:work-feature` with the ask.
- **bug**: load `temper:work-bug` with the ask.
- **refactor**: load `temper:work-refactor` with the ask.
- **research**: say *Research is a Spike card: use /temper:project.* and stop.
- **new app**: say *A new app is a project: use /temper:project.* and stop.

Whenever you name `/temper:project`, add that temper builds only single cards today,
and no Spikes: it can plan this work as cards, but the watcher will not build them yet.

The loaded skill asks the kind's own questions and does not ask the kind again.
When its grill shows another kind, it stops and the user runs
`/temper:work <ask>` again.

Done when a skill has taken over, or you have stopped with a refusal.
