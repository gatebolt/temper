---
name: stack-skills
description: "Chooses the installed skills that fit a repo's stack, for writing code and for reviewing it. Load when a temper command or skill tells you to."
---

# Stack skills

The skills that fit the repo's stack are loaded when code is written and again when
it is reviewed. The command or skill that loaded you names the section it needs;
read `## The stack` and `## Choosing`, then the section the caller names.

Reading the stack files is part of the job, even when your prompt template says not
to crawl the codebase. Skills are never read from `.claude/temper.md`.

## The stack

The **stack** is what the repo's own files say it uses. Read them before you pick,
since a spec rarely names its frameworks:

- the dependencies in each `package.json` or other manifest (`pyproject.toml`,
  `go.mod`, `Cargo.toml`, `Gemfile` and the like), and
- any framework config at the root, such as `components.json`, `tailwind.config.*`,
  `next.config.*`, `tsconfig.json`.

A framework found there is reason enough to pick its skill.

A skill is **installed** when it is in the session's list of available skills.

Done when you can name the frameworks and languages the work touches.

## Choosing

Pick the installed skills that fit the stack, the files the work touches and the
kind of change. Pick at most four, the stack's frameworks first, then the strongest
other matches (`superpowers:test-driven-development` doesn't count toward the four).

A framework in the stack with no installed skill is noted as
`no installed skill for <framework>`. `check` lists it under Not checked.

A skill that isn't available is skipped, never a stop.

Done when you have a list of at most four installed skills, plus a note for each
framework that had none.

## Writing

Before writing code or tests, load every skill you chose. Add any further installed
skill that fits what you find as you go, only while the total stays at four.

Write the code and its tests following them.

Whenever you write or change a test, also load `superpowers:test-driven-development`,
outside the four-skill cap. Write each test before the code it covers and watch it
fail for the reason you expect, then make it pass. In a refactor the behaviour
already exists, so a new test passes from the start; follow the skill for what makes
the test good.

A skill that turns out not to be available is skipped: carry on as you would
without it, and note it. Never stop for a skill.

Report every skill you loaded and every one you skipped as one line anywhere in
your short reply or status, starting `Skills:` (the writer's report line, distinct
from the verdict's `Stack skills:` line), as in
`Skills: loaded <skill>, …; skipped <skill>, …`, not only in a report file.

Done when the skills are loaded before the first line of code and the `Skills:` line
is in your reply.

## Reviewing

Choose skills from the diff and the stack yourself, as `Choosing` says; don't take
the writer's list.

When the diff adds or changes tests, or adds behaviour with no test, also add
`superpowers:test-driven-development`, outside the four-skill cap.

Judge the code and its tests against each skill. Each finding names the skill and
the rule. A breach of a skill's rule is blocking.

Judge tests against `superpowers:test-driven-development` only on what the diff
shows: new behaviour has a test, each test exercises real behaviour rather than
mocks, and each test could fail. Its process rules, such as writing the test first
and watching it fail, are out of scope for a review. In a refactor the behaviour
already exists, so a new test that passed from the start is not a finding.

A framework with no installed skill is reported as not checked, in words, naming
the framework. It never stops the review.

State the skills you loaded, or chose for another reviewer, as one line anywhere in
your report, starting `Skills:`. That is the reviewer's report line; the verdict's
`Stack skills:` line is separate, and check writes it.

Done when every finding names its skill and rule, and the `Skills:` line is in your
report.

## What to record

The reviewer's choices are reported in check's `Stack skills:` line, and any
that were missing under `Not checked:`. Finish carries the verdict into the pull
request. Nothing else is recorded here.
