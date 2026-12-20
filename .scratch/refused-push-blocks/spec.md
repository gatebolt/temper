# TEMPER-90: a refused push waits for ever

Card: TEMPER-90 on the TEMPER Kaneo board (project zqiii0hpxvhtg35bqxvqr4ll). The card's
"Grill record" holds decisions 1–14 with their reasons; this file is the bug report the fix
works from.

## Symptom

A push GitHub refuses (ROW-45: the fine-grained token lacked **Workflows: Read and write**, and
the card added `.github/workflows/ci.yml`) shows only
`ROW-45 land: waiting — To https://github.com/gatebolt/rowember.git`, and is retried every
cycle (~9 min) for ever: 8 hours, ~50 retries, each rerunning every gate (a ~6 min Docker e2e).
The card never reaches Blocked. `temper status` says `✓ GitHub token works (read access only
tested)`. Nothing checks permissions before a card is built, so 75 minutes and $11.07 went on a
card that could never land.

## Expected

1. **Permission check at start and before each claim**, for every repo the watcher builds from
   (decision 1). Required: Contents write, Pull requests write and Workflows write, always
   (decision 2).
2. **How it checks** (decision 5): a tiny commit adding a uniquely named file under
   `.github/workflows/`, pushed through the land's own mirror and login to the hidden ref
   `refs/temper/permission-check`, then deleted at once. A test ref left by a failed delete is
   deleted first on the next check. For classic or `gh` login tokens, the `X-OAuth-Scopes`
   header (`repo`, `workflow`) is read too. Pull requests write (decision 12):
   `POST /repos/{repo}/pulls` for a head that doesn't exist: 422 means allowed, 403 means not.
   Both probes are proven on real tokens first (pending proof, below).
3. **A missing permission** (decisions 7–9): the watcher stays up, claims and lands nothing for
   that repo (other repos carry on), checks again each cycle, and carries on by itself once it
   passes. The message (which permission, which repo, where on GitHub to add it) shows in
   `temper status` as a red line, in the events log once when it starts failing and once when
   it passes again, and as one comment on the card it would have claimed next, which stays in
   Ready.
4. **Push failures** (decision 3): only known passing failures wait and retry: could not
   resolve host, connection timed out / reset / refused, an HTTP 5xx, early EOF. Every other
   failure (`[remote rejected]`, 401, 403, 404, anything unforeseen) moves the card to Blocked
   at once. A refused `gh pr create` does the same.
5. **Retry cap** (decision 4): the same land failing 5 times over at least 15 minutes (the PR
   upkeep rule, `UPKEEP_FAILING_MS` in `lib/watch.ts`) moves the card to Blocked with a
   `Needs you:` note naming the last error.
6. **What is shown** (decision 10): the land log skips git's `To https://…` line and keeps the
   first line starting with `!`, `error:`, `fatal:` or `remote:` (else the first non-`To`
   line). The Blocked note carries git's whole stderr in a code block, tokens redacted, cut to
   its last 40 lines, plus the fix in plain words for known reasons (workflow scope, 403
   permission denied, protected branch).
7. **`temper status`** (decision 11) shows the watcher's last permission check per repo (what
   passed, what is missing with its settings link, and when it ran), and runs the check itself
   only when the watcher is stopped. The "read access only tested" line goes.

## How to reach it

- A fake GitHub host whose push fails with the ROW-45 stderr:
  `To https://github.com/gatebolt/rowember.git` then
  `! [remote rejected] main -> main (refusing to allow a Personal Access Token to create or update workflow `.github/workflows/ci.yml` without `workflow` scope)`.
  Today `push` (`lib/githost/github.ts`) calls it `transient`, `landFailure` (`lib/land.ts`)
  returns `waiting`, and `firstLine` keeps only the `To …` line.
- The real case: a fine-grained token without Workflows, and a card that adds
  `.github/workflows/ci.yml`.

## Out of scope

TEMPER-31's other items (mirror gc, incoming refs, a bad mirror config, Initiative moves,
per-card state keys, a corrupt `prs.json`, repeated CI comments, the second-watcher restart),
and TEMPER-91 (skipping gates on a retry when nothing changed).

## Pending proof

The user runs `prove-workflow-ref.sh` with a Contents-only token and a full token. If a
workflow push to `refs/temper/permission-check` is not refused without Workflows, the check
pushes to a short-lived throwaway branch instead. If the `POST /pulls` probe doesn't give 403
vs 422, Pull requests write is not pre-checked and only the Blocked-on-refusal path covers it.

## Hypothesis

None open: the cause is proven on the card (git's own stderr, by hand with the watcher's login).
