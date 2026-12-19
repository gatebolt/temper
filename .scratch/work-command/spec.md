# One command for one piece of work: `/temper:work local|kaneo` (TEMPER-84)

Status: ready-for-agent

## Problem Statement

Someone using temper has to pick between four commands for one piece of work: `/temper:feature`, `/temper:bug` and `/temper:refactor` build on their own machine, and `/temper:ticket` puts a card on the Kaneo board for the watcher. Which command to use depends on two things at once, the kind of work and where it's built, so they have to know both before typing anything. And nothing records where a repo usually builds, so every run has to choose again.

## Solution

One command, `/temper:work`, for any single piece of work. Where it's built is a setting:

- `/temper:work local <ask>` builds on this machine, exactly as `/temper:feature`, `/temper:bug` and `/temper:refactor` do today, picked by the kind of work, and never touches a board.
- `/temper:work kaneo <ask>` makes a card on the board, exactly as `/temper:ticket` does today.
- `/temper:work <ask>` follows the repo's `- Build: local|kaneo` line in `.claude/temper.md`; with no such line, it builds locally.

The four old commands are removed with no shortcuts. `/temper:project` always uses the board and refuses `local`. `/temper:setup` always writes the `- Build:` line, suggesting `local`.

## User Stories

1. As a temper user, I want one command for any single piece of work, so that I don't have to choose between four.
2. As a temper user, I want to type `/temper:work local <ask>`, so that the work is built on my machine whatever the repo's default is.
3. As a temper user, I want to type `/temper:work kaneo <ask>`, so that the work becomes a card on the board whatever the repo's default is.
4. As a temper user, I want `/temper:work <ask>` to follow my repo's `- Build:` line, so that I don't have to repeat where my repo builds.
5. As a temper user in a repo with no `- Build:` line, I want `/temper:work <ask>` to build locally, so that the most common route needs no setting.
6. As a temper user, I want a typed `local` or `kaneo` to win over the `- Build:` line, so that I can make an exception for one piece of work.
7. As a temper user with a mistyped `- Build:` value, I want the run to stop and say the value is neither `local` nor `kaneo`, so that it never guesses where my work goes.
8. As a temper user on the local route, I want to be asked the kind of work first, before any worktree exists, so that the branch is named for it (`feat/`, `fix/`, `refactor/`) and a refactor takes its baseline before its grill.
9. As a temper user building a feature locally, I want the grill, `/to-spec` and my "go" on the task list before anything is built, as `/temper:feature` does today, so that I approve the work first.
10. As a temper user building an improvement locally, I want the feature route, so that it is shaped and approved like a feature.
11. As a temper user fixing a bug locally, I want the same short grill, root cause and test-first fix as `/temper:bug` today, so that nothing about bug fixing changes.
12. As a temper user reshaping code locally, I want the same baseline, seam grill and reshape as `/temper:refactor` today, so that nothing about refactors changes.
13. As a temper user, I want `/temper:work build` to resume a local feature after `/to-spec`, as `/temper:feature build` did, so that the two halves still join up.
14. As a temper user, I want `/temper:work build a CSV export` to be a new ask, not a resume, so that an ask that happens to start with "build" isn't misread.
15. As a temper user, I want `/temper:work build` to ignore the `- Build:` line and any route, so that resuming a local feature always resumes it.
16. As a temper user on the local route, I want research refused with "Research is a Spike card: use /temper:work kaneo.", so that I'm pointed to the route that has a process for it.
17. As a temper user on the local route, I want a new app refused with "A new app is a project: use /temper:project.", so that I'm pointed to the command that plans it.
18. As a temper user whose local grill shows the work is another kind, I want the run to stop as it does today, with the empty worktree removed on request, and to be told to run `/temper:work local <ask>` again, so that the new run starts on the right branch.
19. As a temper user on the local route, I want no Kaneo call, key check or board read, so that local work never needs the board.
20. As a temper user on the kaneo route, I want everything `/temper:ticket` does today (the kinds grill, the card in Backlog, the offer to move it to Ready, the switch to `/temper:project` when it's too big), so that nothing about cards changes.
21. As a temper user on the kaneo route in a repo with no board linked, I want to be told to run `/temper:setup`, as `/temper:ticket` does today.
22. As a temper user, I want `/temper:project local <ask>` refused with "A project needs a board: it's built by the watcher. For local work, use `/temper:work local`.", whatever my `- Build:` line says, so that I know why.
23. As a temper user, I want `/temper:project kaneo <ask>` to work, dropping the word, so that typing the route explicitly does no harm.
24. As a temper user setting up a repo, I want `/temper:setup` to ask where work is built, suggesting `local`, and write `- Build: local` or `- Build: kaneo`, so that every set-up repo states its default openly.
25. As a temper user reading the README, I want the command tables and sections to describe `/temper:work` and no removed command, so that the docs match what's installed.
26. As a temper user removing the watcher, I want the uninstall message to name `/temper:work kaneo` as what uses my Kaneo key, so that it names a command that exists.
27. As a temper maintainer, I want the four old commands' steps kept almost word for word in internal skills, so that each route provably behaves as before and the diff is mostly renames.
28. As a temper maintainer, I want `temper:kinds` to point at the new homes of each kind's grill section, so that the kaneo route's grill still asks each kind's questions.

## Implementation Decisions

- **New command `/temper:work`**, a short router. It parses its arguments, picks the route, and on the local route settles the kind, then loads one internal skill. It holds no build steps of its own.
- **Argument rules.** If the whole argument is exactly `build`, it resumes the local feature build (the old `/temper:feature build`). Otherwise, if the first word is exactly `local` or `kaneo`, that word is the route and the rest is the ask. Otherwise all of it is the ask, and the route comes from the `- Build:` line, or `local` when there is none. A `- Build:` value other than `local` or `kaneo` stops the run with a message. No ask at all: ask for one, then route as above.
- **Four internal skills**, each the old command's body moved almost word for word: `work-feature` (from `feature.md`, both parts), `work-bug` (from `bug.md`), `work-refactor` (from `refactor.md`) and `work-kaneo` (from `ticket.md`). They're loaded by `/temper:work`, not typed by users; their descriptions say so, as the other internal skills' do. Inside them, every mention of a removed command is rewritten: "recommend `/temper:bug`" becomes "recommend `/temper:work local`, as a bug", "`/temper:feature build`" becomes "`/temper:work build`", and so on.
- **The local route.** It reads `.claude/temper.md` only for the `- Build:` line (and whatever the loaded skill already reads). It makes no `temper-board` call and runs no Kaneo preflight. The kind is asked first, alone, with `temper:kinds` §1. Then: feature or improvement → `work-feature` (kind `feat`); bug → `work-bug` (kind `fix`); refactor → `work-refactor` (kind `refactor`); research and new app → refused with decision 3's messages.
- **A kind switch mid-grill on the local route** stops the run as today: the worktree is empty (or holds only the baseline), it's removed on request, and the user runs `/temper:work local <ask>` again.
- **The kaneo route** loads `work-kaneo`, which is today's `/temper:ticket` unchanged except for the command name in its text. It loads `temper:kinds` first, as before.
- **`temper:kinds`.** Its table column `/temper:ticket` becomes `/temper:work kaneo`. Its §3 pointers move from the old commands' grill sections to the same sections in the internal skills. Its description and §4 name `/temper:work kaneo` instead of `/temper:ticket`.
- **`/temper:project`.** If the first word is `local`, it refuses with decision 7's message and stops, before any preflight or board call, whatever the `- Build:` line says. A first word of `kaneo` is dropped. It never reads the `- Build:` line. Its references to `/temper:ticket` (switching from it, a bug or improvement being one card) now name `/temper:work kaneo`.
- **`/temper:setup`.** Pass 3, which settles `.claude/temper.md`'s fields, asks once where work is built, with `local` as the suggested answer, and writes `- Build: local` or `- Build: kaneo`. When the file already has a `- Build:` line, that value is offered first. Setup still links a board in pass 4 whatever the answer (making that optional is TEMPER-85). The final "Done when" lists the `- Build:` line among the fields.
- **The uninstall message** in the watcher's uninstall says `/temper:work kaneo` may use the Kaneo key, in place of `/temper:ticket`.
- **The README.** The usage sections ("Build something new", "Fix a bug", "Reshape code…"), the board-work section for `/temper:ticket`, the Workflows sections and the "Side by side" table describe `/temper:work` with its routes, and name no removed command. The Files section lists `commands/work.md` and the four new skills.
- **Other references.** Every other mention of a removed command, in commands, skills, agents and docs, names `/temper:work` with the right route.
- **No TypeScript change** to read the `- Build:` line: only the model reads it. The watcher doesn't use it.
- **No version bump**: the release button raises the version.
- **One pull request**, even past ~400 lines: removing the old commands and adding `/temper:work` can't ship apart. The PR says so.

## Testing Decisions

- **One seam: the text tests** in `test/skills-text.test.mjs`, which read the shipped command and skill markdown and assert what it instructs. It's the highest existing seam for plugin instructions. The model's behaviour itself isn't run in tests, so the tests pin the instructions that produce it.
- **A good test here** asserts what a user-facing instruction says (the precedence, a refusal message, a resume rule), not the wording of a paragraph's surroundings. Prefer one assertion per rule, matched on whitespace-collapsed text as the existing tests do.
- **Existing tests move with their text.** Tests that read `command('feature')`, `command('bug')`, `command('refactor')` or `command('ticket')` read the matching internal skill instead, with the same assertions, which proves the steps came across unchanged. The kinds-pointer test checks that every section `temper:kinds` names exists in the internal skills. `test/credentials-text.test.mjs`'s file list swaps `commands/ticket.md` for the kaneo skill. The uninstall test expects the new message.
- **New tests:**
  - `work.md` states the precedence: a typed `local`/`kaneo` first word, then the `- Build:` line, then `local`.
  - `work.md` resumes only when the whole argument is `build`, and treats `build a CSV export` as a new ask routed by the Build line or the default.
  - `work.md` stops on a `- Build:` value that is neither `local` nor `kaneo`.
  - `work.md` asks the kind before the worktree on the local route, maps each kind to its skill, and refuses research and new app with their messages.
  - `work.md`'s local route makes no `temper-board` call and runs no creds preflight.
  - `project.md` refuses `local` with decision 7's message before any board call, and accepts `kaneo`.
  - `setup.md` writes `- Build: local` or `- Build: kaneo`, suggesting `local`.
  - The removed command files don't exist, and no shipped file (commands, skills, agents, README, lib) names `/temper:feature`, `/temper:bug`, `/temper:refactor` or `/temper:ticket`.
- **Prior art:** the existing `skills-text` tests, such as "ticket and project stop on an unlinked repo", "every grill section the kinds skill points to exists" and "ticket offers Ready at once".

## Out of Scope

- Merging the local and watcher build recipes into one shared recipe (`work-feature` vs the card skill's Story steps). This card keeps today's processes.
- Building `/temper:project` trees locally.
- Letting `/temper:setup` skip the Kaneo board for local-only repos (TEMPER-85).
- Any change to the watcher, the card skill's build steps, `check`, `finish`, `start` or `reshape`, other than the names of removed commands in their text.
- Renaming the `/temper:work build` resume to anything else, or adding a resume to bug or refactor runs.

## Further Notes

- Source card: TEMPER-84 on the TEMPER Kaneo board; its Grill record (decisions 1–8) and the Decisions section's build grill (1–12) are binding.
- TEMPER-82 (`gates-stories-and-watch-limits`) touches the card skill and possibly `feature.md`. If its pull request merges while this one is in progress, merge main in before opening the PR and carry its changes into `work-feature`.
- This run itself was started as `/temper:feature`, so it finishes with `/temper:feature build`. The new command takes over only once this merges.
