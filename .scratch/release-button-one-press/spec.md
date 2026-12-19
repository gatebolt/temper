# Bug: the release button can't finish by itself

## Symptom
Pressing "Run workflow" on .github/workflows/release.yml stops at the version pull request. The version job opens
release/vX.Y.Z with the GITHUB_TOKEN, so GitHub starts no CI on it, and `gh pr merge` fails on main's 3 required
checks (validate, test (22.21), test (24)). Someone has to approve the workflows, wait, merge by hand and re-run.

## Expected
One press opens the version PR, runs CI on it, merges it, publishes to npm, tags and creates the GitHub release, with
no other clicks. Re-run failed jobs still carries on from where it stopped, including when the checks already passed.

## How to reach it
Actions > Release > Run workflow on main (seen in run 50424570944, version PR #33).

## Out of scope
PR #33 and run 50424570944; renaming release.yml; the `npm` environment; main's ruleset; npm's trusted publisher.

## Also in scope: README "Set it up once"
- Step 1: the organisation-level setting usually has to be turned on first (the repo one is greyed out).
- Step 3: `pnpm build` before `npm publish` (npm checks bin before prepublishOnly builds).
- npm shows a "0.0.0-stage" placeholder and a "Validating" status after the first publish; both are normal.

## Agreed fix
Add `workflow_dispatch` to ci.yml. The version job (with `actions: write`) dispatches ci.yml on the release branch,
finds that exact run (branch, head SHA, event workflow_dispatch, created after the dispatch), waits for it, then merges.

## Hypothesis
Check runs from a workflow_dispatch run of ci.yml on the release branch carry the names validate, test (22.21) and
test (24), so they satisfy the required checks on the PR's head commit. To be tested on a throwaway branch first.
