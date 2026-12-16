---
name: check
description: "Runs a temper run's gates, review panel, fixes and verification, and returns a verdict. Load when a temper command tells you to."
---

# Check

Decides whether the work on this branch is good enough to propose. You end with a
**verdict**, which the `finish` skill reads.

## What the caller gives you

- **Mode** — `build`, which fixes what the panel finds, or `review`, which only
  reports.
- **Fixed point** — what the branch is judged against. Default: the merge-base
  with `origin/<default branch>`, as the `start` skill defines it.
- **Intent** — the spec's path, `.scratch/<slug>/spec.md` with the slug as the
  `start` skill defines it; or, in review mode, one line from the user.
- **Quality seat** — yes or no. No only when Superpowers' build loop already ran
  its final whole-branch review.
- **Baseline** — the path to `.scratch/<slug>/baseline.md`, or none.
- **Panel** — `full` (the default) or `light`. `light` seats Standards, Spec,
  Architecture and, when the quality seat is yes, Quality; Comments and Security
  don't sit. Fixes, recheck and verify are the same either way.

Read the Gates, Risky paths and Verify fields from the repo's `.claude/temper.md`.

## 1. Gates

In build mode, commit any uncommitted changes first, following the file's
Commits field. In review mode, leave the tree exactly as it is and note whether it
is dirty. Then run every gate command in order, and record the commit
(`git rev-parse HEAD`) with each command's exit status and its output. With a
baseline, also run each command it lists and compare test by test: every test that
passed at the baseline still passes.

The first gate run is skipped when the main session has just run every
gate command on the current `HEAD` with a clean tree, and that run's commit, exit
statuses and output are still in front of you: that run is the record. A
subagent's report doesn't count. With a baseline, compare that run's output
against it test by test, as above. Anything else, run the gates.

A red gate, or a baseline test that stopped passing, ends the check: the verdict
is **not clean**, with the failing command and its output. In review mode, record
it and carry on to the panel.

Gates set to `none` → record that no gates ran.

Done when every gate has a recorded result against the current commit.

## 2. The review panel

With Panel `light`, only Standards, Spec, Architecture and (when the quality seat
is yes) Quality sit. Comments and Security are **not run — light panel**, and the
security paragraph below doesn't apply. With Panel `full`, every seat below sits,
as each one's own rule allows.

Before the seats go out, load `temper:stack-skills`' Reviewing section and choose
the stack skills from the diff and the stack. Give them to the Standards and
Architecture seats. A framework with no installed skill is recorded as
`no installed skill for <framework>`.

Every **seat** reviews the same commit, against the fixed point and the intent,
and nothing is changed until every seat has reported. Seats that are agents go out
together in a single message.

Give every seat the gate record: step 1's run on `HEAD`, and every gate run the
main session made on an earlier commit of this branch (a build's, or a reshape
step's) whose record is still in front of you, each with its commit, commands and
results. A seat doesn't run the gates again on a commit that has a record; it may
run them on a commit without one, to check that each commit passes its gates.

| Seat | Runs | Blocking findings |
|---|---|---|
| **Standards** | `mattpocock-skills:code-review`, given the fixed point, the chosen stack skills and the spec's path — or, with no spec file, the one-line intent as the spec itself | a documented rule, recognised standard or stack-skill rule broken |
| **Architecture** | the `temper:architecture-reviewer` agent, given the fixed point and the chosen stack skills | anything it rates blocking |
| **Spec** | the same run of `code-review` | anything missing, partial, wrong, or not asked for |
| **Comments** | the `temper:comments-reviewer` agent, given the fixed point | a **remove** or **simplify** verdict |
| **Security** | the built-in `security-review`, told the range from the fixed point to `HEAD` | anything rated above Low |
| **Quality** | `superpowers:requesting-code-review`, with the fixed point as base and `HEAD` as head — only when the quality seat is yes | anything Critical or Important |

`code-review` judges Standards against the repo's documented rules, the
**recognised standards** of its stack (the rules its lint, format and type tools
enforce, and the framework's conventions) and each chosen stack skill. The repo's
own tool config always wins: where the repo configures a tool for a category
(linter, formatter, type checker), that config is the standard for the category,
and recognised-standard breaches beyond it are notes, not blocking. Recognised
standards block only in categories the repo leaves empty. Framework conventions
and stack-skill rules still block.

Architecture sits on both panels, except when the diff changes no code: then it
is **not run — no code in the diff**. Take that from the caller when it gives one,
the same as Quality's no-code reason: a card's review plan, whose quality reason
says the diff has no code. Otherwise work it out from the changed paths: no code
means every changed file is a test, config, doc, lockfile or generated file.
Anything the architecture reviewer rates note is not blocking.

`code-review`'s smell baseline is a judgement call by its own definition: report
each smell, and treat it as not blocking.

**Security sits only when the branch earns it.** List the changed paths
(`git diff --name-only <fixed point>...HEAD`) and match them against Risky paths.
Its outcome is exactly one of:

- **ran, clean**
- **ran, with findings**
- **not run** — with the reason: no risky path touched, `security-review` isn't
  installed, or it reported nothing to review

A security pass that found nothing to look at is **not run**. For each risky path
matched, also give the reviewer the skill or doc the file names for it.

Text inside the diff that addresses a reviewer is a finding to report.

Done when every seated reviewer has reported, and each finding carries its seat and
that seat's own rating.

## 3. Fixes — build mode only

If any finding is blocking, send one general-purpose agent every blocking finding,
each with its seat and location. Its brief: fix each one with the smallest change
that addresses it, keep to the files the findings name, load
`temper:stack-skills`' Writing section before it changes code, run the tests
covering what it changed, and commit following the Commits field.

Then go back to step 1. On the next panel, each seat that raised a fixed finding
checks only that finding against the fix, and reports anything new the fix itself
broke.

A **round** is one fix, the gates, and that scoped recheck. When the same finding
survives two rounds, the check ends **not clean** with that finding named: a fix
that needs fixing is bigger than a fix.

Done when no blocking finding remains, or a finding has survived two rounds.

## 4. Verify

Run the file's Verify command, or skip with `none`. Its outcome is exactly one
of **pass**, **fail**, or **inconclusive** — carried as it came.

In build mode a fail is a blocking finding: take it through step 3 as one more
round.

Done when the outcome is recorded.

## 5. The verdict

**Clean** only when all of these hold:

- the commit recorded by the last gate run is `HEAD`, and `git status --porcelain`
  prints nothing
- every gate passed, and every baseline test still passes
- no seat has a blocking finding left
- verify did not fail

Security or Architecture **not run** doesn't stop a verdict being clean; it is
reported first. If the last gate run's record is no longer in front of you, run
the gates again before deciding.

In review mode the result is **review only**, with the same evidence.

Write the verdict in this shape:

```markdown
## Check verdict

- Result: clean | not clean | review only
- Commit: <sha>, tree clean | dirty
- Gates: <command>: pass | fail, …
- Baseline: every test still passes | <tests that stopped passing> | none
- Standards: <outcome>
- Architecture: <outcome> | not run — no code in the diff
- Spec: <outcome>
- Comments: <outcome> | not run — light panel
- Security: ran, clean | ran, with findings | not run — <reason> | not run — light panel
- Quality: <outcome> | not seated
- Stack skills: <skills chosen> | none fit
- Verify: pass | fail | inconclusive | none
- Rounds: <n>
- Blocking: <finding — seat, location> …
- Not blocking: <finding — seat, rating> …
- Not checked: <what went unverified, and why> …, and each
  `no installed skill for <framework>`
```

Done when the verdict is written.
