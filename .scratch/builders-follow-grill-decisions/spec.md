# Builders follow the grill's decisions

Labels: ready-for-agent

## Problem Statement

`/temper:auto` grills an ask onto a Kaneo board, then a loop builds each card
unattended. The builders do things nobody asked for, and the review lets it
through as somebody else's problem:

- In the wc2.js demo the grill decided "no Docker", yet the story card added a
  Dockerfile, a compose file and a `.dockerignore`. The review noticed, but filed
  it as a follow-up card (WC2-6) and the session asked the user about it, instead
  of removing the files before landing.
- The grill itself had recommended a compose `e2e` service for a CLI with no
  server, because temper's text says every project needs a working
  `docker compose` setup. That is likely where the builder got the idea.
- In the URL-shortener demo (TEMPER-10), builders added sensible extras — coverage
  thresholds, PORT validation, signal handlers — and spec reviewers flagged them
  as "not asked for", costing fix rounds.

The grill's decisions don't reach the card in a form the builder and the reviewers
treat as binding, cards don't say what is out of scope, and temper's own standards
apply even where they don't fit.

## Solution

- The grill's decisions that bind a card are written on it, as a `Constraints`
  section, next to an `Out of scope` section placed right after its acceptance
  criteria.
- In a card session, anything that breaks a Constraint or adds an Out-of-scope
  item is a blocking defect, removed in that card before it is ready to land:
  never a follow-up card, never a question to the user.
- A short, fixed list of always-welcome extras is never flagged by reviewers and
  never counts as a breach, within limits, and a card's Constraint always beats an
  extra.
- temper's Docker standard applies only when the app runs a service or needs one
  to run against. Otherwise "No Docker" is a Constraint on every card and tests run
  the built program directly. The grill can rule out other standards the same way,
  except test-first and the 90% changed-line coverage.

## User Stories

1. As a user grilled by `/temper:auto`, I want every decision that binds a card
   written on that card as a Constraint with its reason, so that the builder sees
   it without reading the Initiative.
2. As a user, I want each Story, Bug and Chore to list what is Out of scope right
   after its acceptance criteria, so that the builder knows where to stop.
3. As a card builder, I want the Constraints and Out of scope to be in my spec, so
   that my plan respects them from the first task.
4. As a spec reviewer in a card's check, I want to know the Constraints and Out of
   scope are binding, so that I flag a breach as blocking.
5. As a user, I want a breach removed in the card before it lands, so that I never
   find work the grill ruled out on my default branch.
6. As a user, I want a breach never filed as a follow-up card, so that the board
   doesn't fill with cleanup the builder should have done.
7. As a user who isn't at the keyboard, I want the card never to ask me about a
   breach, so that the run stays unattended (R1).
8. As a card builder, I want a fixed list of always-welcome extras, so that I can
   add small hardening without costing a fix round.
9. As a spec reviewer, I want that list handed to me, so that I don't flag config
   validation, graceful shutdown, coverage thresholds, clearer errors or extra
   tests as "not asked for".
10. As a user, I want an extra never to add a dependency, a service,
    infrastructure files or a user-visible feature, so that "extra" can't become a
    loophole for what the grill ruled out.
11. As a user, I want a card's Constraint to beat a welcome extra, so that "no
    signal handling" means none, even though signal handlers are usually welcome.
12. As a user building a CLI or library, I want the grill to settle whether my app
    runs a service or needs one to run against, so that temper doesn't impose
    compose where nothing runs in it.
13. As a user whose app runs a service, or needs a database, queue or cache, I want
    compose, the `e2e` service and live runs on the compose network exactly as
    today.
14. As a user whose app does neither, I want "No Docker" recorded as a Constraint
    on every card, so that no card adds a Dockerfile or compose file.
15. As a user with no Docker, I want the gates Chore and the attach-time Docker
    Chore to skip compose, so that the Foundations epic doesn't add it either.
16. As a card builder with no Docker, I want the Testing step to run the built
    program directly, as a user would, in a throwaway folder under `$TMPDIR`, so
    that the live run still proves the card.
17. As an epic in Testing with no Docker, I want the whole-flow live run done the
    same way, so that the epic proves its flow without compose.
18. As a user, I want the Definition of Done and the testing standard to say the
    same, so that no part of the card skill still demands compose.
19. As a user, I want the grill able to rule out any other temper standard as a
    Constraint with its reason, so that standards apply only where they fit.
20. As a user, I want test-first and 90% changed-line coverage never ruled out, so
    that "doesn't fit" isn't a way out of testing.
21. As a user running an older board, I want a card without a Constraints section
    treated as having none, so that existing cards still build.
22. As a user installing temper, I want the plugin version bumped, so that installs
    pick up the change.

## Implementation Decisions

- Only `/temper:auto`'s command text and the `card` skill change. `check`,
  `finish`, `start` and every other temper command stay as they are (R3). The
  Spec seat already blocks "anything not asked for"; the card passes it the rest.
- **Card contents.** The grill step that lists each card type's contents adds, for
  Story, Bug and Chore, a `## Out of scope` section placed right after the
  acceptance criteria (for a Bug, after expected vs actual; for a Chore, after its
  scope) and a `## Constraints` section. Constraints are the grill decisions that
  bind that card, copied word for word from the Initiative's grill record, each
  with its reason.
- **The service question.** The grill settles, and records in the grill record,
  whether the app runs a service (a server, API or UI reached over the network) or
  needs one to run against (a database, queue or cache).
  - Either: compose, the `e2e` service, `docker compose run --rm e2e` in the
    `Gates:` line and live runs from a container on the compose network, all as
    today.
  - Neither: "No Docker: <reason>" is a Constraint on every card; the gates Chore
    adds no compose or `e2e` service, and an existing repo gets no Docker Chore at
    the "go"; integration, e2e and live runs call the built program directly.
- The grill may rule out any other temper standard as a Constraint with its reason.
  Test-first and 90% changed-line coverage can't be ruled out.
- **Enforcement in the card skill.** A new rule of an unattended card: anything in
  the branch that breaks a Constraint or adds an Out-of-scope item is a blocking
  finding, fixed (removed) in this card before `ready-to-land`. Never a follow-up
  card, never a question, never a `Needs you:`. This overrides the "a change it
  needs becomes a new card in Backlog" rule for breaches.
- When the card loads `check`, it tells it that the spec's Constraints and Out of
  scope are binding (a breach is blocking under the Spec seat) and that the
  always-welcome extras are not to be flagged.
- **Always-welcome extras**, one fixed list in the card skill:
  1. validating config and environment input with a clear error (such as PORT);
  2. graceful shutdown on SIGINT/SIGTERM;
  3. coverage thresholds and test-runner config;
  4. clearer error messages and `--help` text;
  5. tests beyond the acceptance criteria.
  Limits: an extra never adds a dependency, a service, a deployment or
  infrastructure file (Dockerfile, compose, CI) or a user-visible feature; a card's
  Constraint beats an extra. An extra is never a breach.
- **No-Docker test path** in the card skill's Testing step, Epic in Testing,
  Definition of Done and testing standard: the e2e suite runs from the gates; the
  live throwaway runs the built program as a user would (the CLI invoked with real
  arguments and files) in a throwaway folder under `$TMPDIR`, exercising every
  acceptance criterion and then trying to break it; its log is posted as today.
- A card with no `## Constraints` section has no constraints; no fallback to the
  Initiative's grill record.
- `plugin.json`'s version goes from 0.10.0 to 0.11.0.

## Testing Decisions

- A good test here pins the rule a prompt must carry, by matching its wording in
  the command or skill text, not the exact layout of the file.
- The one seam is `test/skills-text.test.mjs`, which already pins card-skill and
  check rules this way. New tests pin:
  - the `Constraints` and `Out of scope` sections in the grill's card contents;
  - the service-or-needs-a-service rule, and that "No Docker" becomes a
    Constraint;
  - that no part of the card skill still states every project needs compose;
  - the breach rule: blocking, fixed in the card, never a follow-up;
  - the welcome-extras list, its limits, and that a Constraint beats an extra;
  - the no-Docker live run under `$TMPDIR`;
  - that test-first and coverage can't be ruled out;
  - the version, 0.11.0 (replacing the 0.10.0 assertion).
- `test/credentials-text.test.mjs` must keep passing over the same two files.
- Whether builders actually behave is checked by the user's after-demo on
  temper-rig, not here.

## Out of Scope

- B: not saving a preference from a single grill reply. PR 2.
- C: clearer reporting of missing plugin dependencies, and the README. PR 2.
- Any change to `check`, `finish`, `start` or the other temper commands.
- Any change to `lib/` or the loop's code.
- Touching the Kaneo board or migrating existing cards.
- A sandbox.

## Further Notes

- Claude Code drops a plugin whose dependency is missing, so PR 2 can only document
  it; that finding was settled in the grill.
- Design history: `.scratch/kanban-driven-workflow/decisions.md` in the main
  checkout.
