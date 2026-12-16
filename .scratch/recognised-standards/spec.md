# TEMPER-26: Code quality — follow recognised standards in every workflow

Label: ready-for-agent

## Problem Statement

A temper run checks code against the repo's own documented rules and the reviewers' judgement, but not against the recognised standards of the repo's stack. A TypeScript change can pass the panel while breaking typescript-eslint's recommended rules. A Next.js change can ignore the framework's conventions. A change can add a circular dependency, and nobody flags it. Repos that have no linter or formatter never get offered one. Stack-specific skills that are installed, such as a Next.js skill, go unused when code is written and reviewed. Taste and real breaches arrive mixed together, so the user can't tell what must be fixed from what is opinion.

## Solution

Every temper workflow holds code to the recognised standards of its stack, enforced by those standards' own tools and by the right reviewers:

- Rules come from each stack's recognised standards and their tools, never from rules temper invents. Examples: ESLint with typescript-eslint recommended and Prettier; Ruff (PEP 8); gofmt, go vet and staticcheck; rustfmt and Clippy. They run as gates. The repo's own config always wins and is never overridden.
- `/temper:setup` finds standard tool categories the repo leaves empty. It offers to add them with recommended settings in their own small pull request, applied to new and changed code only. If the user declines, temper carries on with what exists.
- Stack skills are picked automatically from the stack: Next.js in `package.json` means the Next.js skill. They're used when code is written and when it's reviewed.
- A new Architecture seat sits on the review panel.
- Anything that breaks a recognised standard blocks, and is fixed before the pull request opens. Smells and taste become notes in the pull request.
- Feature, bug, refactor, overhaul, review and `/temper:auto` card sessions all get this through `temper:check`.

## User Stories

1. As a temper user, I want my change held to my stack's recognised standards, so that it meets the bar the wider community expects and not one temper invented.
2. As a temper user with an existing ESLint (or Ruff, or other) setup, I want temper to use my config exactly as it is, so that my team's choices are never overridden.
3. As a temper user, I want `.claude/temper.md` to stay a short, tool-neutral settings file, so that other LLMs and tools can read it and it never fills up with rules.
4. As a temper user whose repo has no linter, I want `/temper:setup` to offer the recognised one with recommended settings, so that my code gets linted without me researching which tool to use.
5. As a temper user whose repo has no formatter, I want `/temper:setup` to offer the recognised formatter, so that formatting stops being a review topic.
6. As a temper user whose typed language has no type-check gate, I want `/temper:setup` to offer one, so that type errors block.
7. As a temper user, I want setup's tool additions in their own small pull request, so that I can review and merge them apart from any feature work.
8. As a temper user with a large existing codebase, I want newly added tools to apply only to new and changed code, so that adopting them doesn't need a repo-wide cleanup first.
9. As a temper user, I want to be able to decline the tool additions, so that temper carries on with the tools I already have.
10. As a temper user with a linter configured but not run in CI, I want setup to propose adding it to Gates, so that the tool I already chose actually gates changes.
11. As a temper user whose existing linter fails on old code, I want that gate scoped to changed files, so that it gates new work without blocking on history.
12. As a temper user whose linter is set up thinner than the recommended setup (ESLint without typescript-eslint, say), I want setup to leave it alone, so that a category I've already chosen for is never reworked.
13. As a temper user on a stack beyond JS/TS, Python, Go and Rust, I want setup to name that ecosystem's dominant linter and formatter and say why, so that I get the same offer after confirming it.
14. As a temper user, I want setup to list in one line the stack skills that would apply but aren't installed, so that I know what reviews will miss, with no install prompts.
15. As a temper user on a Next.js project, I want the Next.js skill loaded automatically when code is written, so that new code follows Next.js conventions without a setting.
16. As a temper user, I want the same stack skills used when the code is reviewed, picked independently of the writer, so that a writer's miss is caught.
17. As a temper user, I want no Skills line in `.claude/temper.md`, so that skill choice follows the stack automatically and never goes stale.
18. As a temper user, I want each run to use at most four stack skills, so that context isn't flooded and the strongest matches win.
19. As a temper user, I want a stack skill that isn't installed reported under Not checked, so that the run never stops for one and I can see the gap.
20. As a temper user, I want an Architecture seat on every panel, so that framework-convention breaches and structural problems are caught.
21. As a temper user, I want circular dependencies and imports across a framework's layer boundaries to block, so that clear-cut structural damage never reaches a pull request.
22. As a temper user, I want architectural taste reported as notes, so that opinion never blocks my pull request.
23. As a temper user, I want the Architecture seat to use a dependency tool my repo already has (madge, dependency-cruiser) when there is one, and never install one, so that it fits my setup.
24. As a temper user, I want Standards, Spec, Architecture and Quality to sit on a light panel too, so that a small change still meets the standards.
25. As a temper user, I want Comments skipped on a light panel and Security to sit only when risky paths change, so that small changes stay cheap.
26. As a temper user, I want Quality and Architecture to skip a diff with no code in it, and Quality to skip after a build loop's whole-branch review, so that no review is repeated for nothing.
27. As a temper user, I want a lint, type, framework-convention, stack-skill-rule, architecture, security or spec breach to block, so that it's fixed before the pull request opens.
28. As a temper user, I want a finding that survives two fix rounds to end the check not clean, as today, so that a fix that needs fixing goes to a person.
29. As a temper user, I want smells and taste listed as notes in the pull request, so that I can act on them later without them blocking now.
30. As a temper user, I want a stack-skill finding to name the skill and the rule it breaks, so that I can check it myself.
31. As a temper user running `/temper:review`, I want the same standards and seats in its report, so that a review matches what a build would demand.
32. As a temper user running `/temper:bug`, `/temper:refactor` or `/temper:overhaul`, I want writers to load the stack skills and the check to apply the standards, so that every workflow holds the same bar.
33. As a temper user running `/temper:auto`, I want each card session's writers and check to follow the same standards, so that unattended work meets the same bar.
34. As a temper user, I want the plugin version bumped, so that installs pick up the new behaviour.

## Implementation Decisions

- **No rules in `.claude/temper.md`.** It keeps its four fields: Gates, Risky paths, Verify and Commits. Standards reach the run as gate commands and through the tools' own config in the repo. There's no Skills field.
- **New skill `temper:standards`**, loaded by `/temper:setup` in one new step. It owns:
  - The recognised-tools table, per stack and category (linter, formatter, type checker): JS/TS → ESLint + typescript-eslint recommended, Prettier, `tsc`; Python → Ruff (lint and format); Go → gofmt, go vet, staticcheck; Rust → rustfmt, Clippy. For any other stack it names the ecosystem's dominant official or de facto linter and formatter, says why, and the user confirms.
  - **Missing is per category.** A category the repo already covers is never touched, even when its setup is thinner than recommended. Only empty categories are offered.
  - **Present but not gated.** A tool the repo has but CI doesn't run is proposed for Gates: as-is if it passes on the whole repo now, in the changed-files form otherwise.
  - **Changed-files scoping.** Tools setup adds, and existing tools that fail on old code, run through a script in the repo itself (e.g. `lint:changed`). It runs the tool on files changed since the merge-base with the default branch. Gates call that script. It's the same approach for every stack, and nothing goes in temper's `lib/`.
  - **The tools PR.** Setup creates its own worktree on `chore/standard-tools` with the tool config, the changed-files scripts and the updated Gates line in `.claude/temper.md`. It commits following the Commits field and opens the pull request with `gh`. The rest of setup carries on; the new gates take effect once it's merged. If the user declines, nothing is added and setup carries on.
  - **Missing stack skills.** One line listing the stack skills that would apply but aren't installed. No install prompts.
- **New skill `temper:stack-skills`**, made from PR #16's `skill-routing` (branch `origin/feat/build-code-quality`), reused, not rebased. It keeps:
  - stack detection from manifests and framework config
  - choosing up to four installed skills, the stack's frameworks first
  - a Writing section: load the chosen skills before writing code, and add more that fit as you go within the cap
  - a Reviewing section: choose independently from the diff and the stack, judge against each, and name the skill and rule in each finding
  - the `Skills:` report line

  It drops the Skills field, declared skills, missing-skill settling and stop logic, and everything about `superpowers:test-driven-development`. A skill that isn't installed is skipped and reported under Not checked, never a stop.
- **Writers load `temper:stack-skills`** in feature, bug, refactor (through `reshape`), overhaul and card builds. For subagent-driven builds the rule goes into each implementer's brief. `card/SKILL.md` gets one line.
- **New agent `temper:architecture-reviewer`**, shaped like `comments-reviewer`: it reports only, never edits, and loads `mattpocock-skills:codebase-design`. Blocking: framework-convention breaches, circular dependencies, and imports that cross a layer boundary the framework defines. Everything else is a note. It finds cycles by reading imports, or with a dependency tool the repo already has, and never installs one.
- **`temper:check` panel changes:**
  - Seats: Standards, Spec, Architecture, Quality, Comments, Security.
  - A light panel seats Standards, Spec, Architecture and Quality. Comments and Security are `not run — light panel`.
  - A full panel seats all six, with Security still only when risky paths change.
  - Quality keeps today's skips: quality seat no after a whole-branch build review, or `review-plan` finding no code. Architecture skips a diff with no code (given by the caller, the same as Quality's no-code reason) and otherwise always sits.
  - The Standards seat runs `code-review` with the repo's documented rules plus the recognised standards and the stack skills `check` picked via `temper:stack-skills`' Reviewing section. A breach of any of them blocks.
  - The verdict gains an `Architecture:` line, and Not checked lists stack skills that aren't installed.
- **Blocking versus notes.** Blocking means anything that breaks a recognised standard: lint, type, framework convention, stack-skill rule, architecture issue (as above), security above Low, or spec. Smells and taste are not blocking, and finish carries them into the pull request as notes. The two-round rule is unchanged.
- **Panel tier selection is unchanged.** `temper-review-plan` decides light or full for cards. Interactive commands keep the full panel.
- **Small footprint where TEMPER-23 is working.** `commands/setup.md` gains one step that loads `temper:standards`. `skills/card/SKILL.md` gains one line for writers. `lib/` isn't touched.
- **Version.** Bump `plugin.json` to 0.13.0. TEMPER-23 also bumps to 0.13.0: if it merges first, bump this branch to 0.14.0 on rebase.
- **The README** describes the standards, the tools PR, stack skills and the Architecture seat.

## Testing Decisions

- A good test checks the text a person or agent acts on, the shipped skill and command markdown, for the behaviour it promises. It doesn't check incidental wording.
- Seam: `test/skills-text.test.mjs`, the existing text-assertion suite over `skills/*/SKILL.md` and `commands/*.md`. That's the prior art: its current tests pin the light-panel and quality-seat behaviour. No new seam.
- Tests to add or update:
  - `check` seats Architecture. A light panel seats Standards, Spec, Architecture and Quality, with Comments and Security `not run — light panel`. The verdict has an `Architecture:` line. Standards is judged against the recognised standards and stack skills.
  - The `temper:standards` skill exists with the tools table, the per-category rule, the changed-files scoping, the tools PR, the decline path and the missing-stack-skills line. Setup loads it.
  - The `temper:stack-skills` skill exists with Writing and Reviewing sections and the four-skill cap, and has no Skills field. Every writer path loads it: feature, bug, reshape, overhaul, card.
  - The architecture-reviewer agent exists, reports only, loads `codebase-design`, and names its blocking classes.
  - No `Skills:` field is introduced in `.claude/temper.md` or setup's template.
  - Existing tests that pin the old light-panel makeup are updated to the new one.
- `review-plan.test.mjs` is unchanged: `lib/` isn't touched.
- `claude plugin validate .` must pass with the new skills and agent.

## Out of Scope

- Adding ESLint or other tools to temper's own repo. Running `/temper:setup` on it afterwards would offer them through the normal flow.
- TDD rules from PR #16's `skill-routing`, which get their own card if still wanted.
- A Skills line, or any rules, in `.claude/temper.md`.
- Prompting the user to install missing stack skills.
- Changes to `temper-review-plan` or anything else in `lib/`.
- Rebasing or merging PR #16.
- `/temper:ticket` and `/temper:project` until TEMPER-23 merges (see Further Notes).

## Further Notes

- TEMPER-23 (worktree `ticket-project-watcher`) is being built in parallel. It renames `/temper:auto` to `/temper:project`, adds `/temper:ticket`, and rewrites setup, card and the loop. Keep edits to `commands/setup.md`, `skills/card/SKILL.md` and `lib/` as small as possible. When TEMPER-23 merges, rebase onto main and fix forward so these rules also apply to `/temper:ticket` and `/temper:project`.
- Version note: if TEMPER-23 merges first, bump to 0.14.0 on rebase.
