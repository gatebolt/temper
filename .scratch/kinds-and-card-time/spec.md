# Spec: the kind of work decides the process (TEMPER-5) and time per card (TEMPER-12)

Status: ready-for-agent

Cards: TEMPER-5 and TEMPER-12 on the temper Kaneo board. Background: `.scratch/temper-next/analysis.md`
("Decisions"). Kaneo facts: `research/kaneo-time-entries.md` beside this spec.

## Problem Statement

`/temper:ticket` and `/temper:project` grill every ask the same way: they pick a card type but never ask what kind
of work this is, so a bug gets a feature's questions, a wide refactor gets no target shape, and a new app or a
feature that changes the data model goes straight to cards with no agreed design. Wide refactors still have their
own manual command, `/temper:overhaul`, which duplicates the board and has never been used.

On the board, the user can't see how long a card took: the watcher posts one comment per session, but Kaneo's own
time tracking stays empty, so there is no per-card total in its UI.

## Solution

Both commands first settle the **kind** of the ask (bug, improvement, feature, refactor, new app, research) and
then ask that kind's questions, switching kind mid-grill when the answers show it is something else. A new app, a
wide refactor, or a feature that changes the data model, a public API or a cross-module interface first gets a
design, agreed with an explicit "Design OK?" before any card is drafted, and the tree's first card commits that
design to `docs/architecture.md`. A docs-only Chore like that runs through the card's refactor pipeline without
inventing tests or a live run. `/temper:overhaul` is retired; its refactor know-how moves into `/temper:project`.

The watcher logs a Kaneo time entry on the card after every session it runs and every land, so Kaneo totals work
time per card. Waiting is never logged.

## User Stories

1. As a user running `/temper:ticket`, I want the grill's first question to propose a kind for my ask, so that the questions that follow fit the work.
2. As a user, I want to confirm or correct the proposed kind, so that a misread ask doesn't get the wrong process.
3. As a user describing a bug, I want to be asked for the symptom, the expected behaviour, how to reach it and what's out of scope, so that the Bug card holds what `/temper:bug` would have asked.
4. As a user describing a refactor, I want to be asked for the target shape, the seam, which callers move and what's out, so that the Chore card holds what `/temper:refactor` would have asked.
5. As a user describing a feature, I want to be asked what existing behaviour it replaces, so that the old tests go when the new ones arrive.
6. As a user describing an improvement, I want it filed as an Improvement card, so that it's built by the Story and Improvement pipeline.
7. As a user with a research question, I want it filed as a Spike card, so that the watcher researches it and writes the decision on the card.
8. As a user whose ask turns out to be another kind mid-grill, I want the grill to say "This is really a <kind>: switching" and carry on with the new kind's questions, keeping what's already decided, so that I never start over.
9. As a user in `/temper:ticket` whose ask turns out to be a new app or a wide refactor, I want the grill to switch to `/temper:project`, so that it becomes an Initiative tree.
10. As a user running `/temper:project`, I want the Initiative labelled with its kind (`kind:<kind>`), so that the board shows what sort of project it is.
11. As a user starting a new app, I want an architecture step before any cards, so that every card builds against one agreed design.
12. As a user planning a feature that changes the data model, a public API or a cross-module interface, I want the same architecture step, so that the change is designed before it's split.
13. As a user planning a wide refactor, I want the target shape written as the design, so that every step moves towards the same shape.
14. As a user, I want to be asked "Design OK?" explicitly, and no cards drafted until I say yes, so that I approve the design before work is split.
15. As a user, I want the design kept in the Initiative's `## Design` section, so that it's on the board while the grill runs.
16. As a user, I want the tree's first card to be a "Record the design" Chore that commits `docs/architecture.md` and its ADRs and blocks every epic, so that the design lives in the repo before any card builds.
17. As a card session, I want to read `docs/architecture.md` before planning when it exists, so that my work follows the agreed design.
18. As the watcher building a docs-only Chore, I want the review plan to say it's docs only, worked out by code, so that the session doesn't have to judge it.
19. As a card session on a docs-only Chore, I want the pin to pass with nothing to cover, the reshape to be one step, no tests added and no coverage figure stated, so that I don't invent tests for Markdown.
20. As a card session on a docs-only Chore, I want to skip the Testing step with a `Live test: skipped — docs only` comment, so that a design written before any app exists doesn't block on a live run.
21. As a user, I want the baseline, `check` and the fresh-clone gates still to run on a docs-only Chore, so that it can't break the build.
22. As a user planning a wide refactor in `/temper:project`, I want its cards ordered as add the new shape beside the old, move callers across in batches, delete the old, each card green, so that every step lands safely.
23. As a user, I want a wide refactor to end in one pull request from the project branch, so that I review it once.
24. As a user, I want `/temper:overhaul` gone from the plugin, README and docs, so that there's one way to plan big work.
25. As a user running `/temper:refactor` on something too wide, I want to be pointed at `/temper:project`, so that I'm not sent to a command that no longer exists.
26. As a user, I want the per-kind questions read from the existing commands rather than copied, so that they stay in one place.
27. As a maintainer, I want a test that fails when a heading the kinds skill points to is renamed or removed, so that the grill never points at nothing.
28. As a user watching the board, I want a Kaneo time entry on the card after every card session, so that Kaneo totals the agent's time per card.
29. As a user, I want a time entry for every land too, so that landing time shows separately.
30. As a user, I want wrap-up, Epic-in-Testing and fix-round sessions logged as well, so that all work time is counted.
31. As a user, I want time waiting in Ready, Blocked or the landing queue left out, so that the total is work time only.
32. As a user, I want a session's entry to say `temper: card session — tokens in <n> / out <n>, $<cost>`, so that I see tokens and cost beside the time.
33. As a user, I want a land's entry to say `temper: landing — landed` or `temper: landing — failed: <reason>`, so that I see what each land did.
34. As a user, I want every entry's description to start with `temper:`, so that agent time is told apart from mine while entries go under my key.
35. As a user, I want entries to move to the bot user without a code change once TEMPER-6 gives the watcher the bot's key, so that nothing has to be rebuilt.
36. As a user, I want a refused or failed time entry to post a `watch: note` and nothing more, so that time tracking never stops or blocks a card.
37. As a user, I want the existing per-session comment kept, so that nothing I read today disappears.
38. As a user, I want the existing per-card cost limit left exactly as it is, so that this change doesn't alter budgets.
39. As a user updating the plugin, I want its version bumped to 0.15.0, so that installs pick up the new behaviour.

## Implementation Decisions

### Kinds (TEMPER-5)

- A new shared skill, `temper:kinds`, loaded by `/temper:ticket` and `/temper:project` at the start of their grill.
  It holds:
  - The kinds table:

    | Kind | `/temper:ticket` | `/temper:project` |
    |---|---|---|
    | bug | Bug card | — |
    | improvement | Improvement card | — |
    | feature | Story card | Initiative tree, when too big for one card |
    | refactor | Chore card | Initiative tree, for a wide refactor |
    | new app | switches to `/temper:project` | Initiative tree |
    | research | Spike card | — |

  - The first question: a proposed kind, which the user confirms.
  - Where each kind's questions come from, by heading: bug from `/temper:bug`'s grill section, feature from
    `/temper:feature`'s grill section, refactor from `/temper:refactor`'s grill section. Read at grill time, not
    copied. Improvement uses the feature questions; research settles the question, what would decide it, and the
    cards it affects.
  - Switching: "This is really a <kind>: switching", keep the grill record, ask the new kind's questions. From
    `/temper:ticket`, a switch to new app or a wide refactor uses the existing switch to `/temper:project`.
  - The architecture step's trigger: new app, a wide refactor, or a feature that changes the data model, a public
    API or a cross-module interface. It runs in `/temper:project` only; a ticket that needs one switches first.
- Overhaul is not a kind: a wide refactor is a refactor in `/temper:project`.
- `/temper:ticket`'s existing type rules (story, improvement, bug, chore) stay, and the type follows from the
  kind per the table; a research ask adds `spike` to the types it can create.
- `/temper:project` labels the Initiative `kind:<kind>` with the existing `card-label` verb. Single cards get no
  kind label; their type label says it.
- **Architecture step** in `/temper:project`, after the kind's questions and before any card is drafted: write the
  design (modules and their interfaces, the data model, the seams, decisions with reasons) into the Initiative's
  `## Design` section, then ask "Design OK?" once. No cards are drafted until yes; a no revises the design.
- The tree's first card is a Chore "Record the design", parented to the Initiative, that commits
  `docs/architecture.md` from the `## Design` section, with ADRs in the format of
  `mattpocock-skills:domain-modeling`. It is linked as a blocker of every epic, like the gates Chore.
- The card skill: before planning any Story, Improvement, Bug or Chore, a session reads `docs/architecture.md`
  when it exists.
- **Wide refactor** in `/temper:project`: the grill settles the target shape, the seams, which callers move in
  batches that can each land alone, and what's out, with `mattpocock-skills:codebase-design` as the vocabulary.
  Behaviour stays exactly as it is. The cards are Chores in expand–contract order: add the new shape beside the
  old, move callers across in batches, delete the old, each green. One project PR at the end, as every project
  already gets. Code that moves with no test covering it is named in the grill, and a story pinning it comes first.
- **Retire `/temper:overhaul`**: delete the command; remove its README sections, table column and rows, layout
  entry and design notes; `/temper:refactor`'s "too wide" stop recommends `/temper:project`; the progress skill's
  mention of overhaul goes.

### Docs-only Chores

- `temper-review-plan` gains a fourth output, `docs only: yes|no (<reason>)`, also on its returned object as a
  boolean. Yes when the diff from the fixed point changes at least one file and every changed file outside
  `.scratch/` matches its existing docs rule (`*.md`, `*.txt`, `LICENSE*`).
- The card skill's Chore section: when the review plan says `docs only: yes`, the pin passes with nothing to
  cover, the reshape is one step (add the docs), no tests are added, no coverage figure is stated, and the Testing
  step is skipped with a comment `Live test: skipped — docs only`. Baseline, `check` and the fresh-clone gates in
  the finish-equivalent still run. The panel rule is unchanged (a long design can still get the full panel).

### Time entries (TEMPER-12)

- The board module gains one operation: log a time entry on a card, taking the card, a start time, an end time
  and a description, and calling Kaneo's `POST /time-entry` with `taskId`, ISO `startTime`, ISO `endTime` and
  `description`. No running entries, no updates.
- After every card session `runCard` runs (Story, Improvement, Bug, Chore, Spike, Epic in Testing, Initiative
  wrap-up, fix rounds), the watcher logs an entry from the session's start to its end, with description
  `temper: card session — tokens in <n> / out <n>, $<cost>`, numbers as the existing comment gives them. The
  existing per-session comment stays.
- After every land, an entry from the land's start to its end: `temper: landing — landed`, or
  `temper: landing — failed: <reason>` when it didn't land. A land that was skipped or aborted logs nothing.
- Only the session's own span and the land's own span are logged: waiting in Ready, Blocked or the landing queue
  is never part of an entry.
- Entries go under whichever key the watcher holds (today the user's). No identity switch, no setting.
- A refused or failed entry posts `watch: note — time entry for <ticket> failed: <reason>` and carries on; it
  never blocks the card or retries.
- `cardCostLimitUsd` and its behaviour are unchanged.

### Release

- `plugin.json` version 0.15.0. One PR; split into one per card only if it passes ~400 hand-written lines.

## Testing Decisions

- A good test drives the public seam and checks what a user would see: entries on the fake board, the review
  plan's printed lines, the text a session reads. No assertions on internal call order.
- **Watcher** (prior art: `test/watch.test.mjs` with `test/helpers/fake-kaneo.mjs` and the fake claude): the fake
  Kaneo gains `POST time-entry` (recording entries) and a way to make it refuse. Tests: a session posts one entry
  on its card with a start before its end, both ISO, and the description format; a land posts one entry with the
  landing description; a refused entry leaves a `watch: note` and the card goes on as before; the per-session
  comment is still posted.
- **Board** (prior art: `test/board.test.mjs`): the new operation sends the right body to the right path.
- **Review plan** (prior art: `test/review-plan.test.mjs` on git fixtures): a branch adding only
  `docs/architecture.md` and an ADR gets `docs only: yes`; adding one `.mjs` turns it to no; changes only under
  `.scratch/` don't count.
- **Skill and command text** (prior art: `test/skills-text.test.mjs`): every heading `temper:kinds` points to
  exists in its command; no file mentions `/temper:overhaul` or `commands/overhaul.md`; the card skill's Chore
  section holds the docs-only path (no new tests, Testing step skipped with its comment, gates still run);
  `/temper:project` asks "Design OK?" before drafting cards.

## Out of Scope

- A bot user, per-session keys, or switching whose name entries go under (TEMPER-6).
- Running time entries, crash recovery of entries, updating or correcting entries.
- A summary comment at Done, lead-time splits, roll-ups to epic or initiative, totals on the card, splitting
  tokens by step (rest of TEMPER-12).
- Any token-saving change: cheaper models, fewer reviewers, budgets (the existing cost limit stays as is).
- A new `type:design` card type, or any change to `nextCard` or the board's card types.
- Changing the review panel's size rules for docs.
- Parallel runs.

## Further Notes

- Time entries can't be deleted (Kaneo has no delete route) but can be edited; entries made under the user's key
  before TEMPER-6 stay under the user.
- Only the rig can prove: a real entry appears in Kaneo's UI with the right duration; a real "Record the design"
  Chore lands with no tests and a skipped live run; the grill's classification and switching in a live session.
