# Bug: local runs don't follow the watcher's commit and PR conventions

## Symptom
Pull requests opened by `/temper:work local` (through `temper:finish`) get
plain-sentence titles with no conventional type, e.g. #42 "The release button
approves CI on its version pull request" and #43 "temper tree: a live tree of a
build's agents (TEMPER-86)". Their commits carry no conventional type either.
The watcher's card route gives `feat(TEMPER-6): add the health endpoint`.

## Expected
Local runs are consistent with the watcher:
- **Commits**: subject `<type>: <what changed>`, or `<type>(<ticket>): …` when
  the ask names a card; lowercase after the colon. No trailers. The repo's
  Commits field still applies otherwise.
- **PR title**: `<type>: <what>`, or `<type>(<ticket>): <what>` when the ask
  names a card, first letter lowered unless it opens an acronym (as
  `prTitle` in `lib/conventional.ts`).
- **Type** from the run's kind, matching the watcher's card-type mapping:
  feature and improvement → `feat`, bug → `fix`, refactor → `refactor`.
- **PR body**: finish's existing description stays (it is the local version of
  the card's Review record); when the ask names a card, it ends with the
  watcher's `Temper-Card: <ticket>` trailer.

## Reach
Run `/temper:work local <ask>` to the end and look at the commit subjects and the
title `gh pr create` was given.

## Out of scope
- The watcher's code: `lib/land.ts`, `lib/conventional.ts`, the commit-msg hook.
- Release PRs (`chore(release): …`).
- Renaming PRs already merged.
- Any new hook or code enforcing the format locally: skills only.

## Hypothesis
`skills/finish/SKILL.md` §1 says only "The title is short, plain and names the
change", and the local skills commit "following the Commits field" with no
conventional type; only the watcher's code applies the format.
