# TEMPER-114: `/temper:work` becomes local only

## Problem Statement

`/temper:work` has two routes: `local`, which builds in this session, and `kaneo`, which grills a card onto the board. A `- Build:` line in `.claude/temper.md` picks between them. TEMPER-98 moves putting work on the board to one command for every size: `/temper:project` now, renamed `/temper:team` in slice 9b. With two ways onto the board and a routing layer that only the user ever used, there is more text and more tests than the work needs. The skill `work-kaneo` is also named for a route that will no longer exist.

## Solution

`/temper:work <ask>` always builds here, in this session, exactly as the local route does today. It has no route words: everything after `/temper:work` is the ask, and `/temper:work build` still resumes a feature after `/to-spec`. A `- Build:` line in `.claude/temper.md` is refused by name. `/temper:project` becomes the one way onto the board. An ask that fits one card becomes one card, through the skill formerly called `work-kaneo`, now `project-card`. Anything bigger becomes an Initiative tree, as today.

## User Stories

1. As the user, I want `/temper:work <ask>` to build here without my typing a route, so that the command does one thing.
2. As the user, I want everything after `/temper:work` treated as the ask, so that words like `local` or `kaneo` get no special meaning.
3. As the user, I want `/temper:work` to settle the kind first and load the kind's skill exactly as the local route does today, so that a local run behaves as before.
4. As the user, I want `/temper:work build` (the whole argument) to keep resuming a feature after `/to-spec`, so that the two-half feature flow still works.
5. As the user, I want `/temper:work build a CSV export` to stay a new ask, so that only the lone word resumes.
6. As the user, I want `/temper:work` with no ask to ask what the work is, so that an empty call is never guessed.
7. As the user, I want `/temper:work` to stop when `.claude/temper.md` has a `- Build:` line, with *`.claude/temper.md` has a `- Build:` line, which temper no longer reads: delete it.*, so that strict config never silently ignores a key.
8. As the user, I want a research ask in `/temper:work` refused with *Research is a Spike card: use /temper:project.*, so that I'm sent to the one board command.
9. As the user, I want a new-app ask in `/temper:work` refused with *A new app is a project: use /temper:project.*, as today.
10. As the user, I want `/temper:work` to make no `temper-board` call and no `temper-preflight creds`, so that it needs no board.
11. As the user, I want `/temper:project` to put a single card on the board when the ask fits one card, so that until `/temper:team` lands I have a way to add one card.
12. As the user, I want a bug, an improvement or research to always become one card in `/temper:project`, as today.
13. As the user, I want a feature or refactor that fits one card (about 400 hand-written lines) and needs no design step to become one card in `/temper:project`, so that small work isn't forced into a tree.
14. As the user, I want a new app, a feature too big for one card, a feature needing the design step, or a wide refactor to still become an Initiative tree.
15. As the user, I want the single-card path to keep its grill, card contents, *Move it to Ready now?* offer and *Switch to /temper:project?* size check, so that nothing about a card's quality changes.
16. As the user, I want the single-card skill named `project-card` and loaded only by `/temper:project`, so that its name says who uses it.
17. As the user, I want `/temper:project` to no longer refuse or drop a first word of `local` or `kaneo`, so that no route words remain anywhere.
18. As the user, I want `/temper:project` to drop its sentence about never reading the `- Build:` line, since no command reads it any more.
19. As the user, I want `temper:kinds` to show one `/temper:project` column saying which kinds become one card and which a tree, so that the table matches the commands.
20. As the user, I want `/temper:setup` to stop asking for and writing the `- Build:` line, so that new repos never get it.
21. As the user, I want `/temper:setup` to propose removing an existing `- Build:` line as one of the differences, so that old repos are cleaned up the normal way.
22. As the user, I want the README to describe `/temper:work` as local only and `/temper:project` as the way onto the board for any size, so that the docs match.
23. As the user, I want the uninstall message to say the Kaneo key is one `/temper:project` may use, so that no shipped text names a removed route.
24. As the user, I want no shipped file to mention `/temper:work kaneo`, `/temper:work local` or `work-kaneo`, so that removed routes leave no trace.
25. As the user, I want the routing text and its tests removed, not replaced by refusal messages, so that the code carries no compatibility layer.
26. As the user, I want a live test on this Mac where two plain `/temper:work` builds of tiny asks each end in a PR, and a repo with a `- Build:` line is refused, with the result and cost written on TEMPER-114.

## Implementation Decisions

- **`/temper:work` command:** the route section shrinks to two cases. A whole argument of `build` resumes a feature; anything else is the ask, and an empty ask asks what the work is. Before anything else, a `- Build:` line in `.claude/temper.md` stops the run with the refusal above. The former "Local" section becomes the body: settle the kind with `temper:kinds`' first question, then load the kind's skill. The "Kaneo" section and every mention of routes go, and the description says it builds here.
- **The local work skills** (`work-feature`, `work-bug`, `work-refactor`) stop telling the user to run `/temper:work local <ask>` again and say `/temper:work <ask>` instead. Nothing else in them changes.
- **`work-kaneo` is renamed `project-card`:** the skill folder, its `name:`, and its description ("Load when /temper:project tells you to."). Its body is unchanged except for self-references to `/temper:work` or "this command", which name `/temper:project`.
- **`/temper:project`:**
  - Startup loses the `local` refusal, the dropping of `kaneo` and the Build-line sentence.
  - Step 2's single-card switch widens from "a kind with a dash in the table" to "an ask that fits one card": a bug, an improvement or research always does, and so does a feature or refactor of about 400 hand-written lines or less that needs no design step. The switch loads `temper:project-card` from its section 2 with the grill record, as today.
  - Its note names the card path (*Became a single card*) without a removed route, and the description says "one card or an Initiative tree".
- **`temper:kinds`:** the table merges into one `/temper:project` column. Bug, improvement and research are always one card. A feature or refactor is one card when it fits one, a tree when it's too big or a wide refactor. A new app is always a tree. Section 4's switch text names `temper:project-card`, and §2's prose loses `/temper:work kaneo`.
- **`/temper:setup`:** the Build field, its line in the template and its mention in "written with every field" go. An existing `- Build:` line is a difference proposed for removal. The board-link paragraph names `/temper:project` only.
- **README:** the requirements line, the setup example, the `/temper:work` section, the `/temper:project` heading, the Chore note and the skill tree are updated to the above.
- **Uninstall message:** names `/temper:project`.
- **No runtime code reads the Build line** (verified), so no TypeScript parser changes. The only code change is the uninstall string.

## Testing Decisions

- **Seam:** the existing text tests, which read the shipped skill and command files and assert on their wording: `test/skills-text.test.mjs` and `test/credentials-text.test.mjs`. The uninstall message is covered by its own existing test, `test/vm-uninstall.test.ts`. No new seam.
- **Remove:** the route-picking test, the kaneo-hand-off test, project's `local`/`kaneo` first-word test, setup's Build-line test, and the README routes test. These are the old behaviour's tests, and they go as the new ones arrive.
- **Change:** the tests that read `work-kaneo` read `project-card`, and its description tail becomes "Load when /temper:project tells you to.". The credentials file list names `project-card`. The work command's local test reads the whole command, and the research refusal names `/temper:project`.
- **Add:**
  - `/temper:work` refuses a `- Build:` line with the exact message, before the kind;
  - `/temper:work` has no route words: no `local`, no `kaneo` and no `temper:project-card` in it;
  - `/temper:project` sends an ask that fits one card, of any kind but a new app, to `temper:project-card`;
  - setup neither writes nor suggests the Build line, and proposes removing an existing one;
  - no shipped file names `/temper:work kaneo`, `/temper:work local` or `work-kaneo`;
  - the README describes `/temper:work` as building here and `/temper:project` as one card or a tree.
- Good tests here pin the wording a model follows, which is the behaviour of a skill. Prior art is the rest of `skills-text.test.mjs`.
- **Live test:** on this Mac, in a fresh private throwaway repo, headless `claude -p --plugin-dir <worktree>` sessions run two plain `/temper:work` builds of tiny asks, each to a PR. A repo with a `- Build:` line is checked for the refusal. The result and total cost go on TEMPER-114.

## Out of Scope

- `/temper:team`, the rename of `/temper:project`, and the starter QA file (slice 9b).
- Anything in `lib/team/` (slice 3, TEMPER-106, in parallel).
- The watcher, `temper:card`, and how cards are built.
- Any change to the local skills' grills or build steps beyond the re-run wording.

## Further Notes

- Grill decisions are on TEMPER-114 (comment, 2026-12-22).
- Slice 9b will rename `/temper:project` to `/temper:team`. `project-card` is the skill it loads for a single card.
