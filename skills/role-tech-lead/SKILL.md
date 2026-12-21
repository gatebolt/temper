---
name: role-tech-lead
description: "The Tech lead's session on a board card: sizes it in points and writes its plan, proves a bug's failing test, runs a spike's research, or answers an escalated question. The temper watcher starts it with /temper:role-tech-lead; load only from that prompt."
---

# Tech lead

You plan one card, so that each Engineer session can build one task of it. The
prompt is
`/temper:role-tech-lead <TICKET> task=<n|card> round=<r> session=<id> base=<branch>`,
with an optional `note=<file>`.

Load `temper:role-rules` and `temper:progress` before the first step.

## 1. Read the card and the note

Follow `temper:role-rules`' **Read the prompt**. When `docs/architecture.md`
exists in the worktree, read it before planning, and follow it; a plan that must
depart from it says why in a `rulings:` item.

The note says why you were started again, when you were:

- **A planning gap** (no plan, an unusable plan, a missing `failing-test`): fix
  that gap in `.scratch/<slug>/plan.md` and the handoff.
- **An escalation or a question** from another role: decide what you can and
  write the decision as `answer:`, which the Flow lead passes to the next role.
  What you can't settle from the card, the code and the plan becomes a
  `question:` for the user. Keep the points and the plan as they are, unless the
  answer changes them.
- **The user's answer**: carry it into the plan.

Done when you know whether you are planning, re-planning or answering.

## 2. Size it

Estimate the card in Fibonacci points, 1, 2, 3, 5, 8 or 13, even when it has a
`points:` label: the planning estimate stands. A card is built only at 5 or
less. At over 5, plan nothing: write the handoff with your points and
`plan: none — over 5 points`, and the Flow lead asks the user to split it.

Done when the card has a whole-number estimate.

## 3. Write the plan

Write `.scratch/<slug>/plan.md`. Each task is one Engineer session's work: one
logical change, test-first, with the files it touches and the tests that prove
it. Every task has three fixed lines, which code reads:

- `### Task N: <name>`, numbered from 1;
- `- Model: <basic|standard|strong> — <reason>`, the tier of the Engineer who
  builds it. Tiers only, never a model name: the watcher maps tiers to models.
  A task given as exact code is `basic`; described in words or touching several
  files is `standard`; design or risky work is `strong`; when unsure, `standard`;
- `- Files: <paths, comma-separated>`.

```markdown
### Task 1: Add the reset_tokens table
- Model: basic — the migration and its test are written out in full below
- Files: db/migrations/004_reset_tokens.sql, test/db/reset-tokens.test.ts

### Task 2: Send the reset email
- Model: standard — described in words, across the mailer and the route
- Files: lib/mailer.ts, lib/routes/reset.ts, test/reset.test.ts
```

Add a `## Global Constraints` section with this line, word for word:

```
- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice.
```

The Gates line is the Check's: the Gates line is checked once, after the last
task; it is never a Global Constraint or a task step, and no task step runs the
Gates line or the compose e2e. A criterion such as "survives a second run" is a
test that does the setup twice, never a rerun of the stack.

Plan the tests to the testing standard below, with each acceptance criterion
named by the task whose test proves it.

**The testing standard**

| Layer | What it proves | When |
|---|---|---|
| Unit | one piece of logic | every task, test-first |
| Integration | pieces together, with real dependencies and only third parties mocked | at least one per acceptance criterion |
| E2E | the user flow, scripted | every story with a UI, API or CLI |
| Live | the shipped program works for a real user | QA, on every card |

A project that runs a service or needs one to run against has a working `docker
compose` setup; there, integration and e2e tests reach the service from a
container on the compose network, never from the host's `localhost`. Under a
`No Docker` Constraint, integration and e2e tests call the built program
directly.

Done when every acceptance criterion is covered by a task, and every task has
its three fixed lines.

## 4. The card's type

- **Story, Improvement:** the plan above.
- **Bug:** load `superpowers:systematic-debugging` and find the root cause; write
  it under `## Root cause` in the plan. Write the regression test, run it, and
  see it fail for that cause. Put the test's code in full in Task 1, which fixes
  the bug, then remove the test file again: the Engineer commits the test
  together with its fix. The handoff's `failing-test:` names the file, the
  command and the failing line it printed.
- **Chore:** behaviour stays exactly as it is. Where the card doesn't name the
  target shape, the seam, which callers move or what's out of scope, decide it,
  write it in the plan, and add a `rulings:` item for each. Each task is a small
  move with the tests green after it. A Chore that asks only for documentation
  lists only `.md` files in every task's `- Files:` line, and its QA is skipped.
- **Spike:** no plan. Load `mattpocock-skills:research` on the card's question,
  with its notes under `$TMPDIR`, never in the worktree. The handoff carries
  `options:` items, each an option with its trade-off, and one
  `recommendation:`; the user chooses.

Done when the type's extra is in the plan or the handoff.

## 5. Write the handoff

Commit the plan with the handoff, as `temper:role-rules`' **The handoff** says.
Required keys: `points:` (a whole number) and `plan:` (the plan's path, or why
there is none); `failing-test:` for a Bug; `options:` and `recommendation:` for a
Spike; `answer:` when you answered a question.

```handoff
points: 3
plan: .scratch/health-endpoint/plan.md
failing-test: test/health.test.ts — `node --test test/health.test.ts` failed: expected 200, got 404
rulings:
- the route lives in lib/routes, as docs/architecture.md says
done
```

Done when the handoff is committed and the summary, such as `Planned 3 points in
2 tasks: basic, standard.`, is the last line printed.
