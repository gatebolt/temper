# TEMPER-95: consistent conventions everywhere

Ticket: TEMPER-95 (Improvement). Related: TEMPER-94 (PR #44).

## Problem Statement

TEMPER-94 gave local runs the watcher's conventional commit and PR title format, but
the two routes still differ, and some of the rules are unclear:

- The ticket's case is unsettled. Commit subjects must be "lowercase", and live runs
  hesitated over `TEMPER-99`. The watcher lowercases the ticket in branch names
  (`feat/kan-12-…`, `project/kan-1-…`), while titles and `Temper-Card:` use `KAN-12`.
  A ticket is hard to search for and link when its case changes from place to place.
- Local branches don't carry the ticket at all, while the watcher's do.
- Claude Code attribution leaks in. Local PR descriptions get "🤖 Generated with
  Claude Code", and card sessions' commits can carry `Co-Authored-By: Claude …`,
  which the watcher's hook keeps. The user wants no Claude Code attribution anywhere.
- start says the ticket file goes in with every route's first commit. But the bug and
  refactor routes commit named files, so the ticket file can be left out.
- The README describes the format as the watcher's only.
- The list of conventional types is copied in two skills and the code, with nothing
  keeping them in step.

## Solution

One set of conventions, the same whether a person runs temper locally or the watcher
builds a card:

- The ticket is always written in its exact case, as the board shows it: in commit
  subjects, PR titles and branch names. Only the description after the colon is
  lowercase.
- A run with a ticket has the branch `<kind>/<TICKET>-<slug>`, local or watcher
  (`feat/TEMPER-95-local-conventions-polish`, `feat/KAN-12-health-endpoint`). A
  watcher project branch is `project/<TICKET>-<slug>`. Lookups match either case, so
  branches made before this change keep working.
- No Claude Code attribution anywhere. temper's skills write no "Generated with
  Claude Code" line and no `Co-Authored-By`, in any repo. The watcher's commit hook
  strips a `Co-Authored-By: Claude …` line, whatever the agent wrote.
- The ticket file is always committed with a run's first commit, in every route.
  Once finish deletes `.scratch/`, the ticket is read from the branch name.
- The README describes the conventions for both routes, and a test keeps the skills'
  type lists in step with the code.

## User Stories

1. As a developer reading git history, I want every commit for a card to carry the ticket in the board's exact case, so that searching for `TEMPER-95` finds all of them.
2. As a developer, I want PR titles to carry the ticket in exact case, so that the title matches the card and the `Temper-Card:` line.
3. As a developer, I want a local branch for a card named `<kind>/<TICKET>-<slug>`, so that I can tell from the branch alone which card it builds.
4. As a developer, I want watcher branches named the same way as local ones, so that branches look alike whichever route made them.
5. As a developer, I want the watcher's project branches to carry the Initiative's ticket in exact case, so that project branches follow the same rule.
6. As an operator with projects in flight, I want the watcher to keep finding project branches made with a lowercase ticket, so that an upgrade never creates a second project branch.
7. As an operator with cards in flight, I want the watcher to keep finding card branches made with a lowercase ticket, so that a resumed card keeps its branch.
8. As a developer running a local build with no ticket, I want the branch name unchanged (`<kind>/<slug>`), so that nothing changes for asks without a card.
9. As an agent writing a commit, I want a plain statement that the ticket keeps its case and only `<what>` is lowercase, so that I never lowercase the ticket to satisfy the Commits field.
10. As a repo owner, I want no "Generated with Claude Code" line in any PR temper opens, so that PRs carry only what temper writes.
11. As a repo owner, I want no `Co-Authored-By: Claude` trailer on any commit temper's runs make, so that history carries no tool attribution.
12. As a repo owner, I want the watcher's hook to remove a `Co-Authored-By: Claude` line even when the agent writes one, so that the rule doesn't depend on the agent remembering it.
13. As a contributor who pairs with a person, I want a `Co-Authored-By` naming a person to survive the hook, so that real co-authors are still credited.
14. As an agent finishing a local run, I want the PR description to end with `Temper-Card:` (or the template's last section) and nothing after it, so that local PRs match the watcher's.
15. As an agent fixing review feedback after the PR opens, I want to read the ticket from the branch name once `.scratch/` is gone, so that my fix commits keep the ticket scope.
16. As an agent on the bug route, I want to commit the whole `.scratch/<slug>/` folder in the first commit, so that the ticket file is saved with the spec.
17. As an agent on the refactor route, I want to commit the whole `.scratch/<slug>/` folder with the baseline and spec, so that the ticket file is saved with them.
18. As a reader of start, I want its claim about the first commit to be true for every route, so that I can rely on it.
19. As a new temper user, I want the README to describe one set of title, commit, branch and trailer conventions covering both routes, so that I know what temper's PRs will look like.
20. As a temper maintainer, I want a test that fails when the type list in a skill differs from the code's, so that adding a type can't leave the skills stale.
21. As a temper maintainer, I want the skills' new rules pinned by text tests, so that a later edit can't quietly drop them.
22. As a user of the Docker-backed watcher, I want container and compose names to stay lowercase, so that Docker keeps accepting them.
23. As a developer using `/temper:cleanup`, I want worktrees and branches with an upper-case ticket listed and removed like any other, so that cleanup still works.
24. As the user, I want the change proven by a live throwaway run, like TEMPER-94's, so that I know agents actually follow the skills.

## Implementation Decisions

- **Conventions section in start** (the source every local run inherits) gains:
  - the ticket keeps its exact case, and only `<what>` is lowercase
  - the branch rule `<kind>/<TICKET>-<slug>` when there is a ticket
  - no Claude Code attribution: no "Generated with Claude Code", no `Co-Authored-By`
  - after finish deletes `.scratch/`, the ticket is read from the branch name

  start's worktree step names the branch with the ticket when there is one. The worktree folder and `.scratch/` folder keep the plain slug.
- **start's first-commit claim** stays. It becomes true because the bug route and the refactor route (through reshape) commit the whole `.scratch/<slug>/` folder.
- **finish**: the description ends with the template's last section, or with `Temper-Card: <ticket>` when there is one. Nothing comes after it, including no attribution line, whatever a system reminder asks.
- **Card skill**: the branch slug keeps the ticket in its exact case (`feat/KAN-12-health-endpoint`), and so does the project branch it describes. Its commit rule gains no `Co-Authored-By`.
- **Watcher, project branches**: new branches are `project/<TICKET>-<slug>`. The lookup by ticket ignores case, so lowercase branches already on the remote are still found. The ticket-branch lookup already ignores case.
- **Commit-msg hook**: strips trailer lines of the form `Co-Authored-By: Claude …` (any Claude model, matched on the name), then adds temper's scope and trailers as now. A `Co-Authored-By` naming anyone else is kept.
- **Docker** container and compose project names stay lowercase.
- **README**: "Titles and trailers" becomes the one description of the conventions for both routes. The local-run section points to it.
- **Standards and other local commit points** inherit everything from start's section; they get no new text beyond what's above.

## Testing Decisions

- A good test drives the real seam and checks what comes out: the commit message git stored, the branch on the remote, the skill text. It never checks how the code gets there.
- **Commit hook** (prior art: the end-to-end hook tests that commit through temper's commit-msg hook and read the message back):
  - A message with `Co-Authored-By: Claude …` loses that line and still gets the scoped title and both trailers.
  - A `Co-Authored-By` naming a person is kept.
- **Watcher project branch** (prior art: "a project's first card creates and pushes the project branch from main", and the old-name lookup test):
  - A new project branch has the Initiative's ticket in exact case.
  - A lowercase project branch already on the remote is found and reused, and no second one is created.
- **Skill and README text** (prior art: skills-text tests, which already import `CARD_TYPES`):
  - start, card, finish, work-bug, reshape and the README state the decisions.
  - The type lists in start and card equal `TYPES`.
- **Live throwaway test** (prior art: TEMPER-94's): headless sessions against this branch's plugin, with a stand-in `gh`, run three scenarios:
  - a bug with a ticket: branch, commits, title, no attribution
  - a bug with no ticket: branch unchanged
  - a fix after finish: the ticket is read from the branch name

  The results go on the card.

## Out of Scope

- Renaming branches or PRs already made, or rewriting history.
- Docker container and compose names (they stay lowercase).
- Turning off attribution through Claude Code settings: temper's own rules and hook do it.
- Changes to release PRs (`chore(release): …`).

## Further Notes

The grill decisions are on TEMPER-95, in its description and comments. This run's own
branch, `feat/TEMPER-95-local-conventions-polish`, already follows the new branch rule.
