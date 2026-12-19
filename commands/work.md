---
description: "Do one piece of work: build it here (local) or put it on the Kaneo board for the watcher (kaneo). Without local or kaneo, the repo's Build line decides, else local."
argument-hint: "[local|kaneo] <ask> | build"
---

# temper work

The ask: $ARGUMENTS

This command does one piece of work by one of two routes. `local` builds it in
this session and ends in a pull request. `kaneo` grills it into a card on the
repo's Kaneo board for the temper watcher to build. This command only routes: the
skills it loads do the work.

Load `temper:progress` before the first step.

## 1. The route

When the whole argument is exactly `build`, load `temper:work-feature` with
`build`. It resumes a local feature after `/to-spec`, and ignores the `- Build:`
line. Only the whole argument resumes: `/temper:work build a CSV export` is a new
ask, routed like any other.

Otherwise, if the first word is exactly `local` or `kaneo`, that word is the route
and the rest is the ask. After a typed route, a lone `build` is no ask: ask what
the work is.

Otherwise the route is the `- Build:` line's value in `.claude/temper.md`; with no
such line, it is `local`. Read the value trimmed, in lower case. When it is
neither `local` nor `kaneo`, say *The `- Build:` line in `.claude/temper.md` says
`<value>`, which is neither `local` nor `kaneo`.* and stop.

With no ask left, ask what the work is.

Done when you have a route and an ask, or have stopped.

## 2. Local

This route makes no `temper-board` call and no `temper-preflight creds`: it needs
no board.

Settle the kind first, before any worktree, because the branch name and a
refactor's baseline depend on it. Load `temper:kinds` and ask only its first
question, alone. Then go by the kind:

- **feature**: load `temper:work-feature` with the ask.
- **improvement**: load `temper:work-feature` with the ask.
- **bug**: load `temper:work-bug` with the ask.
- **refactor**: load `temper:work-refactor` with the ask.
- **research**: say *Research is a Spike card: use /temper:work kaneo.* and stop.
- **new app**: say *A new app is a project: use /temper:project.* and stop.

The loaded skill asks the kind's own questions and does not ask the kind again.
When its grill shows another kind, it stops and the user runs
`/temper:work local <ask>` again.

Done when a skill has taken over, or you have stopped with a refusal.

## 3. Kaneo

Load `temper:work-kaneo` with the ask. It checks the board link and the Kaneo key,
grills the ask into one card, and offers Ready. A repo with no board is told to
run `/temper:setup`.

Done when `temper:work-kaneo` has taken over.
