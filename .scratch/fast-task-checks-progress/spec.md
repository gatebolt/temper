# Card builds: targeted checks inside tasks, and progress while a task runs (TEMPER-92)

Label: ready-for-agent

## Problem Statement

Card builds on the watcher take hours, and while they run they look stuck.

On rowember's ROW-46 (2026-12-20), the task 2 agent ran the full gates and the ~7-minute Docker e2e, then the e2e again, then the full gates again, all within 10 minutes. From 09:36 until after 10:25 no progress line appeared in `temper logs`. The user had to read transcript files by hand to see the build was busy rather than hung.

The cause is proven from ROW-46's transcript. The card only asked, as a card-level criterion, that "the Gates line passes". The card session's main agent, writing the plan with `superpowers:writing-plans`, turned that into a Global Constraint binding every task ("Before committing, the gates must pass … the compose gate runs at least at the end of Tasks 2 and 4"). It also made up a "run the compose e2e twice on the same volume" criterion and gave it to Task 2 as a step ("run the host gates, then `docker compose run --rm e2e` twice in a row"). The brief it sent the task agent repeated this ("the gate results, both compose runs"). The task agent did exactly what it was told.

Temper's card build path gives the plan writer no rule about which checks a task runs. The "Handing back to temper" section it adds to the plan has no such rule either. Superpowers carries only a task's text and the plan's Global Constraints into each implementer's brief. The local build has a targeted-test rule, but only in "Handing back to temper", so it has the same gap.

Separately, the watcher relays only the main session's own text. While a task agent works, the main session is blocked waiting on it and can post nothing, so a busy build and a stuck one look the same. With the stall limit off by default (TEMPER-82), nothing stops a truly stuck one either.

## Solution

1. **Checks.** Inside a task, an agent runs only the tests for what it changed. The full Gates line runs once, after the last task, and the check reuses that run when nothing was committed after it. The plan writer is told this before it writes, so it never puts "run the gates" or "run the compose e2e" into a Global Constraint or a task step. The rule itself goes into the plan's Global Constraints, so every implementer gets it. A task that adds or changes integration or e2e tests may run the compose e2e at most once, to see them pass. The same applies to the local build.
2. **Progress.** When a card session has posted no progress line for 5 minutes, the watcher posts one for it: what the deepest running agent is doing and for how long (`ROW-46 build: task 2/5 — still running: docker compose run --rm e2e (6 min)`), or `still working` when no command is running. It repeats every 5 minutes until the session posts again.

## User Stories

1. As a temper user, I want a card's task agents to run only the tests for what they changed, so that a task takes minutes, not most of an hour.
2. As a temper user, I want the full Gates line to run once after the last task, not inside every task, so that a 7-minute Docker e2e isn't paid per task.
3. As a temper user, I want the card's check to reuse the after-last-task gate run when nothing was committed since, so that the gates don't run twice back to back.
4. As a temper user, I want the fresh-clone gate run at the card's finish kept, so that what only exists in the worktree can't hide a failure.
5. As a card session writing a plan, I want to be told before writing that "the Gates line passes" is checked once after the last task, so that I don't turn it into a per-task or per-commit constraint.
6. As a card session writing a plan, I want to be told that no task step runs the Gates line or the compose e2e, so that I don't write "run the host gates, then compose twice" into a task.
7. As a card session writing a plan, I want to be told that a criterion like "survives a second run" is written as a test that does the setup twice, so that I don't prove it by rerunning the whole stack.
8. As an implementer agent, I want the targeted-test rule in the plan's Global Constraints, so that it reaches me in my brief without the controller having to remember it.
9. As an implementer agent, I want that rule to take precedence over the general "run the full suite once before committing", so that I know which one to follow.
10. As an implementer agent writing integration or e2e tests in a repo whose compose service runs them all at once, I want to be allowed one compose run to see them pass, so that I don't hand back tests I never ran.
11. As an implementer agent, I want to know a second compose run isn't allowed, so that I don't spend another 7 minutes.
12. As a card session fixing a bug, I want the same targeted-test rule for the regression test and fix, so that the Bug path isn't slower than the Story path.
13. As a card session in a fix round, after a check or a red gate, I want the same rule, so that a fix doesn't rerun every gate inside it.
14. As a card session on a Chore (reshape), I want to keep running the gates after each step, so that each step still proves behaviour didn't change.
15. As a temper user building locally, I want the same plan-writer instruction and Global Constraints line in the local build, so that local and card builds follow one rule.
16. As a temper user watching `temper logs`, I want a line when a card session has been quiet for 5 minutes, so that I can tell a busy build from a stuck one.
17. As a temper user, I want that line to name the command the deepest running agent is running and for how long, so that I can see a long Docker e2e for what it is.
18. As a temper user, I want the line to carry the session's last phase and step, such as `build: task 2/5`, so that I know which task is busy.
19. As a temper user, I want `still working (N min since last line)` when no command is running, so that a thinking agent still shows up.
20. As a temper user, I want the line repeated every 5 minutes while the session stays quiet, and no more often, so that the log shows life without filling up.
21. As a temper user, I want no such line while the session is posting its own progress lines, so that the log isn't noisy on a healthy build.
22. As a temper user, I want the watcher's own line not to count as progress for the stall check, so that with a stall time set a hung session is still stopped.
23. As a temper user, I want the stall limit to stay off by default, so that I can collect data before choosing a value.
24. As a temper user building locally, I want no watcher line, since I can see the session and `temper tree` already works on the Mac.
25. As a temper user, I want a missing or unreadable transcript to give a plain `still working` line, never a crash, so that the watcher keeps supervising.
26. As a temper user, I want no such line for a sandboxed session whose transcripts stay in its container, beyond `still working`, so that nothing breaks there.

## Implementation Decisions

Recorded on TEMPER-92 (grill 2026-12-20, decisions 1–13; the proven cause chain is on the card).

- **The card skill's Story and Improvement path** gets an instruction given to `superpowers:writing-plans` before it writes:
  - "The Gates line passes" is a card-level criterion, checked once after the last task. It is never a Global Constraint or a task step.
  - No task step runs the Gates line or the compose e2e.
  - A criterion like "survives a second run" is a test that does the setup twice, never a rerun of the stack.
- **The targeted-test rule goes into the plan's Global Constraints** as a line, in both the card skill and the local build's plan step. The line says:
  - while working, for each changed file, run only the test files that mention it (the local build's existing wording);
  - no full gates and no compose e2e inside a task;
  - a task that adds or changes integration or e2e tests may run the compose e2e at most once, to see them pass;
  - this takes precedence over "run the full suite once before committing".

  The rule stays in "Handing back to temper", and the controller still carries it into every brief.
- **After the last task, the controller runs every gate once,** before the final whole-branch review. The card's check reuses that run when no commit came after it, as the local build already does. The fresh-clone gate run at the card's finish stays. The land is unchanged (skipping gates at land is TEMPER-91).
- **The Bug path and fix rounds** carry the same targeted-test rule. **The Chore (reshape) path is unchanged:** it keeps its gates after each step.
- **No "slow" marking** for gates, in temper.md or detected from timings.
- **The watcher's supervise loop** keeps a separate time of the session's last progress line. This is not `lastProgress`, which any stream event resets since TEMPER-82. When 5 minutes pass with no progress line, and every 5 minutes after that, the watcher:
  - reads the card session's transcript with the agent-tree reader (`readTree`, found the same way as the end-of-session tree);
  - posts `<TICKET> <phase>: <step> — still running: <command> (<N> min)`, using the deepest running agent's `now:` call, or `— still working (<N> min since last line)` when none is waiting;
  - takes the phase and step from the session's last progress line, or uses `build` with no step when there is none yet.

  The interval is fixed at 5 minutes, with no new setting.
- **The watcher's line doesn't reset the stall clock** and isn't counted as a fix-round line. It goes to the events log like any other posted line.
- **A transcript that can't be found, read or parsed** (including a sandboxed session) gives the `still working` form. The tree reader never throws into the supervise loop, and the tree cache is cleared after each read, as for the final tree.
- **The stall limit's default stays off.**

## Testing Decisions

- Good tests check what temper tells agents and what the watcher posts, not how either is built inside.
- **Skill text (`skills-text` tests), extending the existing seam:**
  - the card skill's Story path gives the plan writer the Gates-once instruction before it writes;
  - the card and local plan steps put the targeted-test rule in Global Constraints;
  - the rule allows at most one compose run, only in a task that adds or changes integration or e2e tests;
  - the Bug path and fix rounds carry the rule;
  - reshape still runs the gates after each step;
  - the check reuses the after-last-task gate run.

  Prior art: TEMPER-82's "the card skill budgets name no fixed stall or cost", and "the card skill builds a plan of 3 tasks or fewer inline".
- **Watcher (`watch` tests, through `runCycle`), with a scripted fake session, the fake clock, and the recorded agent-tree fixtures:**
  - after 5 quiet minutes, a `still running:` line naming the fixture's running command and minutes;
  - repeated after another 5 minutes;
  - none while the session posts its own lines;
  - `still working` when the transcript is missing;
  - with a stall time set, a session with only watcher lines is still stopped.

  Prior art: "tool events alone keep a card alive past the stall limit", "with a stall time set, silence past it stops the session", and "the end-of-session comment carries the session's agent tree".
- Tests of the old behaviour that conflict with the new rule are replaced, not kept beside it.

## Out of Scope

- Skipping gates at land on an unchanged retry (TEMPER-91).
- Recording time per gate per task (TEMPER-93).
- Marking gates as slow, in temper.md or from timings.
- A watcher line for local builds.
- Changing the stall limit's default.
- A single command running longer than the stall time (TEMPER-82 decision 4).
- Rowember's own cards or plans.
- Changing superpowers itself.

## Further Notes

- Evidence and the proven cause chain, with quotes from ROW-46's `spec.md`, `global.md`, `task-2-brief.md` and the Agent call's prompt, are on TEMPER-92.
- Related: TEMPER-83 (sessions drift from their plan), TEMPER-86 (`temper tree`), TEMPER-82 (stall limit, `sessions.jsonl`), TEMPER-91, TEMPER-93, TEMPER-11.
- Checking it on the VM: on the next rowember run, a Story's task agents run no full gates and at most one compose e2e in a task that writes integration or e2e tests, and `temper logs` shows a `still running:` line within 5 minutes of a quiet task.
