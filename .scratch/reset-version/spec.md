# Reset the version to 0.0.1 and drop the pre-0.19.0 migration

## Problem Statement

temper is at 0.19.0, but it has never been published to npm, put on a plugin
marketplace or installed anywhere: its author is its only user. The first npm
release should start the numbering afresh. The code and README also carry a
history nobody has: a README section for upgrading a VM from before 0.19.0, notes
for coming from before 0.17.0, and code in the `temper` command that copes with a
watcher from before temper was an npm package. With the numbering reset, "before
0.19.0" would point at versions above the new one, and all of it is dead for
everyone.

## Solution

Set the version to 0.0.1, so the first npm release (published by hand, as the
README's one-time setup says) is 0.0.1, and the release button's first release
after it is 0.0.2. Update the README's release guide to match. Remove everything
that exists only to migrate from the pre-0.19.0 setup: the README upgrade section
and notes, the code that spots and handles an old watcher, its tests and the
comments that mention it. Normal upgrades between versions (`temper update`,
rolling back with `npm install -g`) are untouched.

## User Stories

1. As the maintainer, I want `package.json` at 0.0.1, so that the first version on npm is 0.0.1.
2. As the maintainer, I want `.claude-plugin/plugin.json` at 0.0.1, so that the plugin and the npm package share one version, as the release script requires.
3. As the maintainer, I want the release guide's hand-publish example to say 0.0.1 and `v0.0.1`, so that I can follow it as written.
4. As the maintainer, I want the release guide to say the button's next release is 0.0.2 after 0.0.1, so that I know what number the first automated release gets.
5. As the maintainer, I want the release button to raise 0.0.1 the same way it raised 0.19.0, so that the reset changes no release behaviour.
6. As a reader of the README, I want no "Upgrade a VM from before 0.19.0" section, so that I don't follow steps for a setup that never existed for me.
7. As a reader of the README, I want no "coming from before 0.17.0" notes, so that the setup reads as a fresh start.
8. As a reader of the README, I want the `temper update` and roll-back instructions kept, so that I can still move between versions.
9. As a VM user, I want `temper prune` to go straight to its work, so that it never refuses on account of a pre-0.19.0 watcher.
10. As a VM user, I want the drain that `temper update`, `temper install` and `temper prune` use to keep pausing the watcher and waiting for the card, so that upgrades stay safe.
11. As a VM user, I want `temper status` to keep showing the watcher's report, so that nothing I see changes.
12. As a VM user, I want the board check to read the watcher's `passes` field, so that a skipped board is reported as passing or broken from what the watcher says.
13. As a maintainer of the code, I want no comments naming 0.19.0 or 0.17.0, so that the code describes what it does now, not a history.
14. As a maintainer of the code, I want no tests for the pre-0.19.0 watcher, so that the suite covers only behaviour that can happen.
15. As a maintainer of the code, I want every other test to pass unchanged, so that I know normal behaviour didn't move.
16. As the maintainer, I want my own locally installed plugin to update to 0.0.1, so that my machine matches the repo (a one-off `claude plugin update temper@temper`, noted in the pull request).

## Implementation Decisions

- Both manifests go from 0.19.0 to 0.0.1. The release script raises whatever is in the manifests and needs no change.
- `temper update` installs only a higher version (`isNewer`, used by the update command and by the status check that tells a watcher on a higher version it restarts by itself). So a VM already on 0.19.0 (temper-rig is one) treats 0.0.x as older and never updates, and the nightly auto-update, which shipped in TEMPER-69 (PR #31), won't move it either. The README names it by its user-facing switch, `temper auto-update on`; the hidden `temper scheduled-update` command is kept out of the README by the docs check. The update code is not changed for this. Instead the README's release guide gets a one-time step, also in the pull request description: any VM on 0.19.0 runs `npm install -g @gatebolt/temper@0.0.1`, then `temper start`.
- Only the two status tests that need a version older than the installed one get a new sample: "both versions when the watcher runs another one" and the going-back table change their "older" sample from `0.16.9` to `0.0.0`. The other status tests keep `0.16.9`, since they only assert it doesn't appear.
- Claude Code updates a plugin when its version differs, not only when it is higher (see `research/plugin-version-downgrade.md`), so the lower plugin version installs.
- The README's release guide: the hand-publish step's example becomes 0.0.1 / `v0.0.1`, and the button step's example becomes "0.0.2 after 0.0.1, with patch".
- The README loses the "Upgrade a VM from before 0.19.0" section and every "coming from before 0.17.0" note. Links pointing at that section are removed or redirected.
- The drain module loses its old-watcher check (the function that treats a report with no `version`, or a service running the old `temper-watch` script, as old) and the name of that old script. Where it skipped the pause for an old watcher, it now always expects the pause to be honoured.
- `temper prune` loses its refusal for an old watcher.
- The board check reads the watcher's `passes` field and drops the fallback that guessed from the watcher's words.
- Comments that explain pre-0.19.0 cases go: in status, service, install, watch and checks. Where a comment also explains something still true (the install step marking before it waits for the card; the status code tolerating missing fields), the implementer keeps the still-true part, reworded without a version, or removes the code too if the old watcher was its only reason. Install's early mark (before the wait for the card) is kept where it was and its comment dropped, because the comment's stated reason was only the old watcher and moving the call would change when a cut-off install is marked.
- Defensive reading of the watcher's status file (a missing file, or one that isn't valid JSON) stays: that guards against a crash or a first run, not an old version.
- The systemd service is still named `temper-watch`; only the old script's name check goes.
- One pull request. If the removal passes about 400 lines, it splits into a second.

## Testing Decisions

- A good test here checks what a command prints and does, through the existing command-level test harnesses, not internals.
- The pre-0.19.0 cases go: the prune test that an old watcher knows no pause, and the status test that an old report has no version, start time or paused list, plus any others found that exist only for an old watcher.
- Every other test passes unchanged. That shows the drain, prune, status and board-check behaviour didn't move.
- Intended test edits, where "every other test passes unchanged" does not hold: in the two status tests that need a version older than the installed one ("both versions when the watcher runs another one" and the going-back table), the "older" sample goes from 0.16.9 to 0.0.0, and the other status tests keep 0.16.9; the skipped-board status test sets `passes: true`; tests that faked an old watcher to test still-live behaviour keep their meaning with a current watcher (vm-install's `old()` fixture now reports `version` and `watcherPaused`, and `idle(t)` replaces `report({current:null})`); old-watcher-only tests in prune, status, rotate and install are deleted.
- No new tests. The version reset is covered by the existing gates: `claude plugin validate .` and the package test read the manifests, and the release tests use their own sample versions (0.17.0), which stay as they are, as do the sample `version: '0.19.0'` values in fake watcher reports.

## Out of Scope

- Publishing to npm, tagging, or pressing the release button.
- Any change to `temper update` (including its higher-version-only rule), roll-back, the release workflow or the release script.
- Renaming the `temper-watch` service or its state folders.
- Changing sample version numbers in test fixtures, except where one stops being older than 0.0.1.

## Further Notes

- After merging, any VM on 0.19.0 runs `npm install -g @gatebolt/temper@0.0.1`, then `temper start`: `temper update` won't go to a lower version.
- After merging, the maintainer runs `claude plugin update temper@temper` once on their own machine: local marketplaces don't auto-update.
