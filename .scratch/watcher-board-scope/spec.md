# Limit a watcher to some workspaces or boards

Card: TEMPER-68 (part of TEMPER-60). Branch: `feat/watcher-board-scope`.

## Problem Statement

A temper watcher builds from every linked board (a Kaneo project whose description has a `GitHub:` line) in every workspace its bot has joined. To run two watchers on different boards or different workspaces, each needs its own bot account, joined only to its own boards. With one shared bot, every watcher takes every board, and they collide. There is no way to say "this watcher builds GateBolt only" or "this watcher builds TEMPER and GAT".

Separately, `/temper:setup` recommends an upper-case key for a new board (`LINK`) but creates the board with that key lower-cased, so boards temper creates show tickets as `link-12` while boards made in Kaneo's UI show `TEMPER-37`.

## Solution

A `watch` setting in `~/.config/temper/watch.json` lists what this watcher builds from, as `workspace/board` entries, with `*` meaning any on either side:

```json
"watch": ["GateBolt/*", "temper-rig/rig"]
```

The watcher builds from every linked board that matches at least one entry, and ignores every other board completely. With no `watch` key, it builds from every linked board, exactly as today. Entries are matched case-sensitively, with boards written as Kaneo shows them on its cards (`GateBolt/row`, `GateBolt/TEMPER`). An entry that matches nothing stops the watcher, at start-up or later in a run, naming the entry and why. It never falls back to watching everything.

A new `temper boards` command shows the setting and what the bot can see, sets a new list after checking it against Kaneo, and resets it with `--all`. `temper status` shows what the watcher builds from and checks GitHub access only for those boards.

`/temper:setup` stops lower-casing a new board's key.

## User Stories

1. As a temper user with several workspaces, I want one watcher to build only from my GateBolt workspace, so that another watcher can take the rest.
2. As a temper user, I want one watcher to build only the TEMPER and GAT boards, so that I can split boards across machines without separate bot accounts.
3. As a temper user, I want to write `GateBolt/*` plus `temper-rig/rig` in one list, so that a watcher can take a whole workspace and a single board from another.
4. As a temper user, I want `*/*` to mean every board, so that I can say "everything" explicitly.
5. As a temper user, I want `*/TEMPER` to match a TEMPER board in any workspace, so that I need not name the workspace when it is clear.
6. As a temper user with two workspaces that each have a board with the same prefix, I want `Workspace/PREFIX` to pick one, so that the watcher takes only the board I meant.
7. As a temper user who sets nothing, I want the watcher to behave exactly as today, so that upgrading changes nothing for me.
8. As a temper user, I want an empty `watch` list refused, so that a mistake never means "all boards" or "no boards" silently.
9. As a temper user, I want an entry without exactly one `/`, or with an empty side, or that isn't a string, refused with a clear message, so that I can fix it.
10. As a temper user, I want `watch` that isn't a list refused, so that a malformed file never runs.
11. As a temper user, I want entries matched case-sensitively, exactly as Kaneo shows names, so that what I write is what is matched, with no guessing.
12. As a temper user, I want to write a board the way its cards show it in Kaneo (`row`, `TEMPER`), so that I can copy it straight from the board.
13. As a temper user who makes a typo (`GateBolt/TEMPR`), I want the watcher to refuse to start and name the entry and why, so that I never run with a board silently missing.
14. As a temper user, I want an entry naming a workspace the bot hasn't joined to stop the watcher, saying so, so that I know to add the bot or fix the entry.
15. As a temper user, I want an entry naming a board without a `GitHub:` line to stop the watcher, saying the board isn't linked, so that I know what to fix.
16. As a temper user, I want a `*` entry that finds no linked board (`temper-rig/*` with nothing linked) to stop the watcher, so that an empty match never passes unnoticed.
17. As a temper user, I want one line per bad entry, so that I can fix them all in one go.
18. As a temper user, I want the watcher to stop when an entry stops matching during a run (a changed prefix, a renamed workspace, an unlinked board, the bot removed from a workspace), so that I am made to fix the issue I introduced.
19. As a temper user, I want the current card to finish before that check, so that a change in Kaneo never cuts a card off midway.
20. As a temper user, I want boards outside the list ignored completely (no cards taken, no landing, no PR upkeep, no rights checks, no comments), so that another watcher's boards are never touched.
21. As a temper user, I want a hand edit of watch.json to take effect after the card being built, so that I need not restart the watcher.
22. As a temper user, I want `temper boards` to show what this watcher builds from now, so that I can check it at a glance.
23. As a temper user, I want `temper boards` to list every workspace and linked board the bot can see, written as entries, so that I can copy names without typos.
24. As a temper user, I want `temper boards GateBolt/TEMPER GateBolt/GAT` to set the list, so that I needn't edit JSON by hand.
25. As a temper user, I want `temper boards` to check every entry against Kaneo before saving, and refuse to save a bad one, so that a typo can't stop my watcher.
26. As a temper user narrowing the list, I want `temper boards` to warn me which dropped boards have cards In Progress or In Review, and how many, and ask before saving, so that I don't strand work by accident.
27. As a temper user, I want `--yes` to answer that question when there's no terminal, so that I can script it.
28. As a temper user, I want `temper boards --all` to go back to every board, so that undoing a limit is one command.
29. As a temper user, I want `temper boards` to keep my other settings in watch.json, so that setting the list never loses my cost limit or sandbox.
30. As a temper user, I want `temper boards` to say the watcher uses the new list after the card it is building, so that I know when it applies.
31. As a temper user, I want `temper boards` to refuse when watch.json is a link or can't be read, changing nothing, as `temper sandbox` does, so that a card session can't redirect it.
32. As a temper user, I want `temper status` to show `Builds from: all boards` or the list, so that I can see each watcher's share.
33. As a temper user, I want `temper status` and `temper install` to check GitHub access only for boards in the list, so that another watcher's repos never show as broken here.
34. As a temper user, I want `temper status` to show a bad entry as a broken check with the same reason the watcher gives, so that status explains why the watcher won't run.
35. As a temper user, I want `temper prune` to clean up as today, whatever the list, so that clean-up is complete and still asks before deleting.
36. As a temper user creating a new board with `/temper:setup`, I want the key kept as I typed it (`LINK`), so that boards temper creates show upper-case tickets.
37. As a temper user, I want boards already in Kaneo to keep their case, so that nothing existing is renamed.
38. As a temper user, I want one short README section on the setting and the command, so that I can set it up without reading code.

## Implementation Decisions

- **Setting shape.** `watch` in watch.json is either absent or a non-empty array of strings. Each string is `<workspace>/<board>` with exactly one `/` and two non-empty sides. Either side may be `*`, meaning any. A `*` is only ever a whole side. Anything else is refused by `readWatchSettings`, with an error naming `watch` and the bad entry, in the same style and strictness as `sandbox` and `sandboxLimits`. `readWatchSettings` returns the list or null (no key). No secrets are kept in it.
- **Matching.** A linked board matches an entry when the workspace side is `*` or equals the workspace's name, and the board side is `*` or equals the project's key (its Kaneo slug), both case-sensitive. The watcher builds from the union of matches. With no `watch` key, every linked board matches, so today's code path is unchanged.
- **Resolution is a deep, pure module.** One function takes the list of entries and what the bot can see (the workspaces, and each workspace's projects with whether each has a `GitHub:` line) and returns either the matching linked boards or one problem per bad entry. Possible problems: no workspace of that name the bot has joined; no board with that key in that workspace; the board isn't linked (no `GitHub:` line); `*` found no linked board. The watcher, `temper boards` and `temper status` all use this one function, so they always agree and give the same reasons.
- **Reading the boards.** The board module gains a call that returns every workspace with all its projects, linked or not, so the resolver can tell "not linked" apart from "no such board". The existing linked-projects call is built on it and keeps its shape.
- **The watcher.** Each cycle already re-reads watch.json before it opens boards. The board-opening step resolves the list. On any problem, the watcher refuses (stops with the problems named, one line per entry), through the same path as other start-up refusals, so the service retries and refuses until it is fixed. On success, only the matching boards are opened, and everything later in the cycle (claiming, landing, upkeep, rights checks, comments, skipped-board state) sees only those. The check runs at the start of a cycle, never mid-card.
- **Cards on dropped boards** are left as they are. Nothing is moved, commented on or released.
- **`temper boards` command**, alongside `temper sandbox`, using the same settings-writing approach: it keeps other keys and the file's mode, creates the file for the watcher's user alone, and refuses a link.
  - No arguments: it prints `Builds from: all boards` or the entries, then every workspace the bot has joined with its linked boards, written as entries, marking those in the list.
  - Entries as arguments: it signs in as the bot, resolves the entries, and on any problem prints them and changes nothing. Otherwise it finds the boards in the current set but not the new one that have cards In Progress or In Review, warns with each board and its count, and asks before saving (`--yes` answers it; with no terminal and no `--yes` it refuses). Then it saves and says the watcher uses the new list after the card it is building.
  - `--all`: it removes the `watch` key. Saying the same list again reports that nothing changed.
  - The watcher is not restarted.
- **`temper status`** (and the checks `temper install` shares) adds a `Builds from:` line. It passes only the matching linked boards to the GitHub checks. A bad entry, or an unreadable watch.json, becomes one broken check per problem, with the resolver's reason and the fix "correct the watch list with temper boards".
- **`temper prune`** is unchanged. It ignores the list.
- **`/temper:setup`** creates a new project with the key as given, not lower-cased. Existing boards, and temper's upper-cased ticket names in logs, branches and prune, are unchanged.
- **Docs.** One short README section for the setting and `temper boards`, plus the `watch` key added to the watch.json row of the settings table.

## Testing Decisions

- Tests check behaviour through the highest existing seam, never internals: what the watcher does to the fake Kaneo, what a command prints and writes, and what status reports.
- **`readWatchSettings`** (watch tests): absent key; a valid list; `*` on each side; refused shapes (non-array, empty array, non-string, no `/`, two `/`, empty side).
- **The watcher** (watch tests, through the cycle entry with the fake Kaneo, as the existing multi-board and rights tests do): with no key, behaviour as today. With a list, out-of-list boards get no requests beyond listing (no cards claimed, no comments, no rights checks). With a bad entry, the watcher refuses, naming each problem. When an entry stops matching between cycles, it refuses at the next cycle after finishing the current card.
- **The resolver**: each problem kind, unions, and `*` on either side, through the watcher and command tests, plus direct tests if its cases outgrow those.
- **`temper boards`** (a new fake-VM test file, following the `temper sandbox` command tests): listing; setting with other keys kept; refusing a bad entry with nothing written; the unfinished-cards warning, yes, no and `--yes`; no terminal; `--all`; a link refused; the same list again.
- **`temper status`** (status tests): the `Builds from` line both ways; GitHub checks limited to the list; a bad entry shown as broken.
- **Setup**: the text check for commands confirms the key is no longer lower-cased.

## Out of Scope

- Several watchers on the same board (claiming cards so only one builds each), which is the rest of TEMPER-60.
- Changing temper's upper-cased ticket names in logs, branches, worktrees or prune.
- Renaming existing boards' keys.
- Kaneo ids in entries.
- Any sandbox work (TEMPER-1).
- Releasing or moving cards left on a board dropped from the list.

## Further Notes

- Every decision is written on TEMPER-68 under Decisions.
- A board's display name can change freely. Only its key (slug), its workspace's name, its `GitHub:` line or the bot's membership affect matching.
