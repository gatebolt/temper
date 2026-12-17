# Example outputs agreed in the grill

Values are made up; the layout and wording are what was agreed.

## temper install, with problems

```
Checking this VM…
  ✓ Node 24.11, npm, git 2.43, Claude Code 2.1.351 (signed in)
  ✗ gh is 2.45, and temper needs 2.50 or newer
      Fix: https://github.com/cli/cli/blob/trunk/docs/install_linux.md
  ✗ The watcher would stop when you log out
      Fix: sudo loginctl enable-linger junayed
Nothing was changed. Fix these 2 and run temper install again.
```

## temper install, clean

```
  ✓ All checks passed
  ✓ Superpowers and Matt's skills installed
  Kaneo URL: https://kaneo.example.com
  Kaneo key: (hidden)            ✓ works, 3 linked boards
  GitHub token: (hidden)         ✓ can read all 3 repos
  ✓ Watcher started

Done. temper status shows how it's doing.
```

## temper status

```
temper 0.17.0   running since 09:12

Checks
  ✓ Node 24.11, git 2.43, gh 2.107, Claude Code 2.1.351 (signed in)
  ✓ Superpowers and Matt's skills installed
  ✓ Service on, and stays on after you log out
  ✓ Kaneo reachable, key works
  ✓ GitHub token works
  ✗ gatebolt/new-app: the GitHub token can't read this repo
      Fix: add it to the token at https://github.com/settings/personal-access-tokens
  ! Docker isn't installed. Only needed for repos whose tests use it.

Now
  Building:  LINK-20 (tests), 12 min
  Next:      LINK-21, LINK-22
  Open PRs:  LINK-16, waiting for your review
  Blocked:   LINK-18

Last events
  10:41  LINK-20 build: task 2/4 — add the export route
  10:38  LINK-20 build: task 1/4 — passed review
```

## temper rotate github

```
Paste the new GitHub token: (hidden)
Testing it… can read all 3 linked repos.
Saved. The watcher uses it from now on.
Now delete the old token: https://github.com/settings/personal-access-tokens
```

## temper logs

```
10:38  LINK-20 build: task 1/4 — passed review
10:52  LINK-20 check: gates — pass (41s)
10:55  watch: stopped — Kaneo rejected the token
10:55  [service] temper-watch.service: Main process exited, status=1
```

## temper prune

```
Checking Kaneo for finished cards…

Can be deleted:
  LINK-12   Done               code files          340 MB
  LINK-9    Done               Docker containers   810 MB
  LINK-7    deleted in Kaneo   code files          210 MB
  old-app   repo unlinked      its whole clone     520 MB

Keeping:
  LINK-15   Done, but has 2 commits that were never pushed
            see them: git -C ~/.local/share/temper-watch/repos/gatebolt/links log feat/link-15-export

Delete 4 items and free 1.9 GB? [y/N]
```

| Situation | Prune |
|---|---|
| Done, PR merged, files left behind | offers |
| Done, test containers left behind | offers |
| Card deleted in Kaneo | offers |
| Repo unlinked from temper | offers its clone and mirror |
| Done, with commits never pushed | keeps and names |
| Being built now | not listed |
| Blocked | not listed |
| PR open, waiting for review | not listed |

## temper uninstall

```
Stopped the watcher and removed its service.

Delete temper's files too? (logs, its copies of your repos 1.2 GB, the saved Kaneo key)
  ⚠ 1 branch exists only on this VM: feat/link-12-health-endpoint (gatebolt/links)
  Delete? [y/N]

Left in place: Node, git, gh (it still holds the GitHub token: gh auth logout) and Claude with its plugins.
To remove temper itself: npm uninstall -g @gatebolt/temper
Remember to revoke the GitHub token and the Kaneo key.
```
