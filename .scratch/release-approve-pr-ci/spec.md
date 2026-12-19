# TEMPER-76 follow-up: the version job approves its pull request's CI

**Symptom.** The version job opens release/vX.Y.Z as github-actions[bot]. GitHub starts CI's `pull_request` run for it
but holds it at action_required. Main's ruleset then refuses the merge ("base branch policy prohibits the merge"),
although a dispatched CI run passed on the same commit with the same check names. Seen in Release #2 (PR #35) and the
merge probe (run 50551566103, PR #38): BLOCKED for 3 minutes after CI passed; cancelling and deleting the held run did
not unblock it; `POST /actions/runs/{id}/approve` with the GITHUB_TOKEN (actions: write) was accepted.

**Expected.** One press of Run workflow opens the version PR, gets its CI run going, merges, publishes and releases,
with no other clicks. Re-run failed jobs carries on from where it stopped.

**Reach.** Press Run workflow on Release; or the merge probe, without merging.

**Out of scope.** main's ruleset; the "Allow GitHub Actions to create and approve pull requests" setting; the npm
environment and trusted publisher; the publish and release jobs.

**Decisions.**
- The version job finds the PR's own `pull_request` CI run on the head commit (waiting up to about a minute for it),
  approves it if it is action_required, watches it, then merges. The CI dispatch and its exact-run check go.
- ci.yml loses its `workflow_dispatch` trigger and comment.
- On a re-run: passed → merge; failed or cancelled → re-run its failed jobs once and watch; held → approve. A passed
  dispatched run no longer counts.
- If GitHub refuses the approval: stop with an error linking the run, saying to approve it by hand and Re-run failed
  jobs.
- Prove it with the probe again (approve, wait, check mergeStateStatus is CLEAN, without merging) before the PR.

**Hypothesis.** The approved run's checks unblock the merge (Release #2 attempt 2 suggests so, after a human approval).
