# Spec: TEMPER-106 — the team's formats, start messages and proof (slice 3 of TEMPER-98)

Every decision below was made with the user in the grill of 2026-12-21/22 and is recorded as a comment on TEMPER-106. The design changes it makes to TEMPER-98 are written on TEMPER-98 and on the later slices' cards.

## Problem Statement

temper is being rebuilt as a team of short, single-job AI sessions (TEMPER-98). The first build failed at the joins: the skills told a model to write handoffs the parser refused, a fix round's Engineer got no findings, a stuck role's error was thrown away, nobody could tell whether a model had really run its tests or followed its method, and AI-written docs were hard to read. The user cannot trust the team unless what each role is told, what it writes back and what the code accepts all come from one place, and unless the code checks that the work was done the right way rather than trusting the model's word.

## Solution

One pure module set in the team core defines, for nine focused roles, everything that crosses a join: each role's start message (its words in a plain template, its exact rules generated from code), the handoff file each role writes, the plan's and the design's fixed lines, and the note the watcher hands a role. The same tables drive both what a role is told and what the parser accepts, so they cannot drift. Every handoff carries proof of how the work was done, which the parser checks for presence and shape (and which slice 5 later checks against the session log). temper writes no role skills: each role loads existing open-source skills for its craft, except the Reviewer, whose checklist is the one skill temper writes. The whole thing is proven by unit and contract tests, 27 real-Claude evals, and a live run of every role on the test repo.

## User Stories

### The user as Product manager
1. As the user, I want to be the Product manager and have the grill write the card, so that no AI role decides what the product should do.
2. As the user, I want each role to have one well-defined job, so that I can tell who did what and why.
3. As the user, I want the card's type to decide which roles run, so that a one-line fix does not pay for seven sessions.
4. As the user, I want questions to go to the expert role first (design to the Architect, plan to the Tech lead, fact to the Researcher), so that only real product decisions reach me.
5. As the user, I want nobody to check their own work, so that every output is judged by a different role.
6. As the user, I want temper to write a skill only when no open-source skill does the job, so that we maintain as little prompt text as possible.
7. As the user, I want every eval run's cost written on the card, so that I can see what proving the roles costs.

### Start messages
8. As the watcher, I want each role's start message built by code from a template and the parser's own tables, so that a role is never told a key the parser does not know.
9. As a maintainer, I want each role's words in a plain Markdown template, so that I can read and edit them without touching TypeScript.
10. As a maintainer, I want the exact rules (handoff keys, proof, note prefixes, skills to load, the handoff file name) inserted at a marked spot by code, so that they are never typed by hand.
11. As a maintainer, I want a shared template for the rules every role follows, written once, so that role templates cannot contradict each other.
12. As a maintainer, I want each template held to a word budget (role 300–500, shared 600–800) and free of emphasis words, so that the instructions stay short and followable.
13. As a maintainer, I want a test that fails when a role has a template but no handoff table, or a table but no template, so that a half-added role is caught.
14. As a role, I want my start message to name the open-source skills I must load, so that I use the established method for my craft.
15. As a role, I want my start message to say where my job stops, so that a loaded skill does not lead me into another role's work.
16. As a role, I want my start message to tell me to take a skill's leading option where it would ask the user, and record it as a ruling, so that I never wait for an answer that cannot come.

### Handoffs (all roles)
17. As the watcher, I want every handoff named `<task>.<role>.r<round>.<session>.md` and parsed from that name and its text, so that each session's output is found and attributed exactly.
18. As the watcher, I want a handoff to be `key: value` lines with `- ` items under a key and a last line `done`, so that a cut-off file is never mistaken for a finished one.
19. As the watcher, I want a refused handoff to come with the exact reason (for example "an engineer handoff needs red:"), so that the retry is told what to fix.
20. As a stuck role, I want to hand over only `command:` and `stuck:` (with an optional `commit:`) and none of my normal keys, so that my error is never thrown away for missing keys.
21. As the Investigator, I want a stuck error kept exactly, over as many lines as it takes from `stuck:` to `done`, so that stack traces survive whole.
22. As the watcher, I want a handoff with `stuck:` anywhere but last refused, so that where the error ends is never a guess.
23. As a role with a question, I want to hand over only `question:` items, each with its options and recommendation, so that a question is never refused for missing work keys.
24. As the watcher, I want proof commands that contain a pipe refused, so that an exit code is never hidden behind `| tail`.
25. As slice 5, I want the parser to mark which handoff values are command proof and whether each must have failed or passed, so that I can check them against the session log.

### Researcher
26. As the user, I want a Researcher that answers a Spike with cited primary sources, options and a recommendation, so that I decide with facts.
27. As the watcher, I want a Researcher handoff refused without `question:`, `research:` (an existing notes file), at least one `sources:` item with a link and quote, `options:` and `recommendation:`, so that an answer is never uncited.

### Architect
28. As the user, I want an Architect that decides the shape of the code before anyone plans, so that the build follows an agreed design.
29. As the Tech lead, I want `design.md` with one fixed line per file (`<path> — new|change — <job>`) and a dependency diagram, so that I plan against a definite list of files.
30. As the watcher, I want a design refused when a `change` file does not exist or a `new` file already does, so that the design matches the repo.
31. As the watcher, I want the Architect's handoff to name the design file and its file count, so that the next role finds it.

### Tech lead
32. As the Tech lead, I want the plan's fixed lines `### Task N: <name>`, `- Model: <Haiku|Sonnet|Opus> — <reason>`, `- Files: <paths>`, `- Criteria: <C1, C2…>`, so that code can read every task.
33. As the watcher, I want a plan refused when a task names a file outside the design, so that the plan stays inside the agreed shape.
34. As the user, I want a plan refused when an acceptance criterion is covered by no task, so that no part of the card is quietly dropped.
35. As the watcher, I want the Tech lead's handoff to carry `points:`, `plan:` and `tasks:`, so that sizing and progress are known.
36. As the watcher, I want a model name other than Haiku, Sonnet or Opus refused with the allowed values named, so that a plan never picks an unknown model.

### Engineer
37. As the user, I want the Engineer to follow strict TDD, so that every behaviour has a test that failed before the code existed.
38. As the watcher, I want an Engineer handoff refused without `commit:`, `red:` and `tests:` (a Chore without `red:`), so that the proof is always there.
39. As slice 5, I want each `red:` item to name its test file, so that test files can be told from production files in the log.
40. As the user, I want a Bug's first `red:` to reproduce the bug from the Investigator's root cause, so that the fix is proven against the real failure.
41. As the watcher, I want an Engineer's changed files checked against the design, so that the build cannot leave the agreed shape unnoticed.

### Reviewer
42. As the user, I want the Reviewer to judge each task against the merged checklist (done and efficient, readable, one place, robust, hides secrets, isolates assumptions, open), so that code quality is reviewed every time.
43. As the user, I want any checklist breach to be blocking, so that my quality standard is enforced, and minor findings only for taste, sent to the PR.
44. As the watcher, I want each finding as `blocking: <id> <file:line> <what>` or `minor: <id> <what>`, so that findings can be routed and counted.
45. As the watcher, I want `verdict: blocking` refused without a blocking finding and `verdict: clean` refused with one, so that the verdict and findings agree.
46. As the watcher, I want a reply review to answer every finding id in its note under `previous:` as fixed or still, and refused when it skips one, so that repeats are counted by code.
47. As the watcher, I want the Reviewer's `diff:` range and its blocking findings' files checked against the task's commits, so that it reviewed the right change.
48. As the Reviewer, I want one checklist skill with an example per point, built from the Superpowers reviewer template and Matt Pocock's smell list with credit, so that I judge consistently.

### Tech writer
49. As the user, I want a Tech writer that makes the docs match the change in plain language, so that the README stays easy to read.
50. As the watcher, I want the Tech writer's text checked for sentences over 25 words and banned filler words, so that hard-to-read docs are refused.
51. As the watcher, I want the Tech writer's handoff to list each doc it changed (or say why none), with findings `W<n>` for wrong `--help` or error text, so that code problems go to the Engineer.

### QA
52. As the user, I want QA to test the running product from the outside, following the docs, so that both the product and its instructions are proven.
53. As the watcher, I want QA's handoff to have exactly one line per acceptance criterion, a screenshot for each failure and a `docs:` line, so that nothing is skipped.
54. As the watcher, I want QA's `level:` to match the level its note asked for, so that a QA session cannot redirect the pipeline.

### Check
55. As the user, I want the Check to judge the whole branch (gates once, the parts fit, it matches the design, the card is done, security) without re-reviewing each task's lines, so that nothing is reviewed twice at full cost.
56. As the watcher, I want the Check's `gates:` to list every gate in the repo's Gates line once, so that a skipped gate is caught.

### Investigator
57. As the watcher, I want an Investigator handoff for a failure to carry `path:` (A, B or C), `affects:`, `cause:` and `evidence:`, so that the right path is taken.
58. As the watcher, I want an Investigator handoff for a Bug's root cause to carry `cause:`, `reproduce:`, `evidence:` and `structure: yes|no`, so that the Architect runs only when the structure changes.
59. As the watcher, I want the note to say which of the two jobs the Investigator is doing (`Root cause:` for a Bug), so that the right handoff rules apply.

### Notes
60. As the watcher, I want the note's text built by code from one list of prefixes, so that every prefix a start message names is one the code writes.
61. As an Engineer in a fix round, I want my note to list the findings to fix with their ids, so that I know exactly what is wrong.
62. As the watcher, I want building a fix note without findings to be impossible, so that the first build's worst bug cannot return.
63. As a maintainer, I want a round-trip test (findings → note → a reply handoff answering those ids parses; one skipping an id is refused), so that the join between review rounds is proven.

## Implementation Decisions

- **Where:** all parsing, generation and checking code is pure and lives in the team core folder, which lint keeps free of Node built-ins, the board, Kaneo, session and git helpers. Nothing in this slice reads or writes files, spawns processes or talks to the board; callers pass text and facts in. Lint caps apply: 400 lines a file, 60 a function, complexity 12. No suppressions are added.
- **The role table is the single source of truth.** One table per role names its handoff keys (required, optional, allowed values, which are command proof and whether that command must fail or pass), the skills it must load, and its model rule. The parser and the start-message generator both read it. A completeness test proves every role has both a table and a template.
- **Roles:** tech-lead, architect, researcher, engineer, reviewer, tech-writer, qa, check, investigator. The type of a handoff file name's task is a task number or `card`.
- **Handoff parsing** takes the file name, the text and a context (the note's finding ids, the card's acceptance criteria ids, the design's files, the task's commits where known) and returns either the parsed handoff or a refusal with one exact reason. Stuck and question-only handoffs are recognised before the role's own rules apply. `stuck:` must be the last key; its text runs to `done`. Proof commands may not contain a pipe.
- **Findings:** `blocking: <id> <file:line> <what>` or `minor: <id> <what>`; ids `R<n>` (Reviewer), `C<n>` (Check), `W<n>` (Tech writer), unique in a handoff; `previous:` answers every id the note listed as `fixed` or `still — <what>`.
- **The plan** adds the line `- Criteria:` to contract 3; parsing it returns the tasks or a refusal, checking each task's files are in the design and every card criterion is covered. Models are Haiku, Sonnet or Opus.
- **The design** (`design.md`) is one fixed line per file, `<path> — new|change — <job>`, plus a free-form diagram; parsing it with the list of files that exist returns the files or a refusal.
- **The note** is built from a reason and its data; the ten prefixes are one list (`Review blocking on task <n>, round <r>:`, `QA level <n> failed:`, `Check blocking:`, `Land failed:`, `CI failed:`, `Conflict:`, `Answer:`, `QA level: <n>`, `WIP saved:`, `Root cause:`). A fix note's type requires its findings.
- **Start messages:** the core generates the rules block for a role and invocation (ticket, task, round, session, base, note path, handoff path); the words live in one Markdown template per role plus a shared one, outside the core, each with a marked spot for the generated block. Contract 1 changes from `/temper:role-<role> …` to this message; slice 5 reads the template and joins them.
- **Docs prose check:** a pure function returns the sentences over 25 words and the banned filler words found (the list taken from `avoid-ai-writing`, credited).
- **Skills each role loads** (open source unless noted): Researcher `mattpocock-skills:research`; Architect `mattpocock-skills:codebase-design`; Tech lead none; Engineer `superpowers:test-driven-development` and `temper:stack-skills`; Reviewer the checklist skill (temper's one new skill) and `temper:stack-skills`; Tech writer `plain-english-content` and `avoid-ai-writing`; QA the repo's QA file; Check `temper:check` (review mode, light panel); Investigator `superpowers:systematic-debugging`.
- **The Reviewer's checklist skill** merges the user's readable/scalable list with James Koppel's 11 aspects of good code, built from the Superpowers code-reviewer template and Matt Pocock's smell list (MIT, credited), adding lines for isolates assumptions, open, no hardcoded values and why-only comments; held to the word budget.
- **Size:** one PR, knowingly over the ~400-line cap (user's ruling); the PR description states the size.
- **Existing behaviour replaced:** none. The watcher does not use this code yet (slices 5 and 6 wire it in); no tests are removed.

## Testing Decisions

- A good test drives a module through its public interface with realistic input and asserts on the result or the refusal reason, never on internals. Fakes misbehave: bad, partial, missing and out-of-order input, not only perfect files.
- **Seams (agreed with the user):** (1) reading a handoff, every role, good and bad input; (2) reading `plan.md` and `design.md`, including criteria coverage and plan files inside the design; (3) building a note, a fix note without findings refused; (4) building a start message, with the contract tests: every key a message names is one the parser knows, every note prefix a message names is one the code writes, each role's example handoff (generated) parses; (5) checking docs prose.
- **Added by the user:** a completeness test (every role has a template and a key table; one without the other fails) and a round-trip test (findings → fix note → a reply handoff answering those ids parses; one skipping an id is refused).
- **Template tests:** word budgets, no emphasis words, the marked spot present.
- **First build's bugs as tests:** stuck and question-only handoffs accepted (bug 2); a blocking verdict without blocking findings refused (bug 3); the Engineer's note prefixes are ones the code writes (bug 18); QA's level must match the note (bug 21); multi-line stuck kept whole (bug 24); a fix note cannot lack findings (bug 1).
- **Prior art:** `test/lint-rules.test.ts` (core lint rule), `test/skills-text.test.mjs` (skill text checks), the old branch's `test/team-handoff.test.ts` and `test/team-plan.test.ts` as reference only.
- **Evals (real Claude, outside the gates):** 27 cases, 3 per role, with `claude plugin eval`; each case's prompt is the generated start message; graders check the skills fired, the handoff parses and its content. Run once to fix obvious problems, then 3 times for the score; no cost limit; every run's cost on TEMPER-106; no before-measurement this time (these scores are the baseline). The user answers the trust prompt on the first run; `--trust-plugin` is never passed.
- **Live test (before the PR opens):** on snrdev-temper-01, the build streamed over ssh and installed (nothing written on incus1); the open-source skills installed for the dev user; a small Story, Spike and Bug on the rig board; every role run by hand on temper-rig-ts with the generated start message and exactly the watcher's flags and guard settings; every handoff parsed on the VM, proof checked against the log by hand; the evals run there. Nothing pushed; result and cost on TEMPER-106.

## Out of Scope

- Starting a role session, reading its transcript, and the automatic log checks (skills loaded, command proof exit codes, TDD order, the Investigator's no-commit check): slice 5 (TEMPER-108).
- Deciding which role runs next, escalation, counters and routing questions to the expert: slice 4 (TEMPER-107).
- Wiring the team into the watcher: slice 6 (TEMPER-109). Projects, the project-wide design, QA levels 2 and 3: slice 7 (TEMPER-110). `/temper:team` and installing the open-source skills from setup: slice 9 (TEMPER-112).
- Context-size measuring and the report: slices 5, 6 and 10.

## Further Notes

- Research notes in this slice's folder: `research-context-size.md`, `research-skill-size.md` (moved from the old worktree), `research-review-skills.md`, `research-docs-skills.md`.
- The user's code-quality standard applies and any breach is blocking: readable without comments, clear names, follow conventions and invent nothing, no eslint-disable, no shims, no shortcuts.
- At the end: the live test's result and cost on TEMPER-106; what slice 4 needs to know on TEMPER-107; the slice 5 card's mention of a `failing-test` key corrected (that key was dropped).
