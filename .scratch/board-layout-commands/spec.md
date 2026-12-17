# Board layout commands

Triage: ready-for-agent

## Problem Statement

Only `/temper:setup` arranges a Kaneo board. A board made in Kaneo keeps its four
default columns, and a board set up before the flow order changed keeps the old
order. Nothing tells the user which boards are off, and nothing puts one right
without also linking a repo, adding labels and inviting the bot.

In the user's main workspace all 11 boards are off (checked 2026-12-17): one has the
right columns in the old order, one also has an extra empty To Do, and nine have only
Kaneo's defaults. Ten of the 11 are linked to no repo.

## Solution

One command, `/temper:board`, with two modes, run with the user's own Kaneo key:

- **`/temper:board check [workspace]`** looks at every board in one workspace and says
  what is off in each one's columns. It then asks once whether to fix all, some or
  none. It changes nothing before the user answers.
- **`/temper:board fix`**, run in a repo, puts that repo's linked board into temper's
  standard layout and reports what changed.

`/temper:board` alone, or with any other word, explains the two modes and changes
nothing.

The standard layout is the workflow's own column list, in its order, with Done as
temper's only final column. The user's own columns follow.

## User Stories

### Check

1. As a temper user, I want one command that looks at every board in a workspace, so that I don't open each one in Kaneo.
2. As a temper user, I want to name the workspace when I run check, so that it starts straight away.
3. As a temper user with several workspaces, I want check to ask which one when I name none, so that it never guesses.
4. As a temper user with one workspace, I want check to use it without asking.
5. As a temper user, I want a name that matches no workspace to be refused with the real names listed, so that a typo never checks the wrong one.
6. As a temper user, I want check to leave every other workspace's boards unread, so that a test workspace is left alone.
7. As a temper user, I want to see which temper columns each board lacks.
8. As a temper user, I want to see when the columns a board already has are out of order.
9. As a temper user, I want a board that only lacks columns not to be called out of order as well, so that the report names the real problem.
10. As a temper user, I want to see when a temper column's final flag is wrong, so that I know Done isn't the only final one.
11. As a temper user, I want to see that To Do would be renamed to Backlog, and how many cards it holds, before I agree to a fix.
12. As a temper user, I want to see a To Do left beside a Backlog, and how many cards it holds.
13. As a temper user, I want my own columns marked final to be named and left alone.
14. As a temper user, I want boards that are already right to be listed as right.
15. As a temper user, I want one unreadable board reported by name while the rest are still checked.
16. As a temper user, I want check to make no write to Kaneo, so that running it is always safe.

### Fixing from check

17. As a temper user, I want check to offer to fix what it found, so that I can fix boards that no repo is linked to.
18. As a temper user, I want to answer all, some by name, or none.
19. As a temper user, I want no offer when every board is right.
20. As a temper user, I want each fixed board's changes reported.
21. As a temper user, I want one board's failure not to stop the others, and to be told which failed and why.
22. As a temper user, I want running it again after a failure to finish only what is left.
23. As a temper user, I want fixing many boards to stay inside Kaneo's request limit.
24. As a temper user, I want a board outside the chosen workspace refused, so that a wrong id can't change another workspace.

### Fix

25. As a temper user, I want to run fix in a repo and have its linked board arranged without naming the board.
26. As a temper user, I want fix to say the board was already right when nothing changed.
27. As a temper user in a repo with no linked board, I want fix to change nothing and point me to `/temper:setup`, which links it, or check, which fixes it unlinked.
28. As a temper user whose repo is linked to more than one board, I want to be asked which one.
29. As a temper user in a folder with no GitHub `origin`, I want to be told why fix can't find a board.

### The command itself

45. As a temper user, I want `/temper:board` alone to explain its two modes, so that I can find out what it does safely.
46. As a temper user, I want any other word after it to do the same, so that a typo changes nothing.

### Safety

30. As a temper user, I want no card moved, changed or deleted by either mode.
31. As a temper user, I want my own columns kept, in their order, after temper's.
32. As a temper user, I want To Do deleted only when it is empty, a Backlog exists and I said yes to that question.
33. As a temper user, I want to be told the risk of deleting To Do: Kaneo files a task made without a status under `to-do`.
34. As a temper user, I want a To Do that gained a card since I was asked to be kept.
35. As a temper user, I want neither mode to write a `GitHub:` line, so that no board starts being watched.
36. As a temper user, I want neither mode to touch the bot's role, rights or invites, so that no waiting card starts building.
37. As a temper user, I want the bot refused if it tries either change, with its rights as they are today.
38. As a temper user, I want watcher card sessions denied the new board verbs.
39. As a temper user with a rejected or missing key, I want the existing message for that, and no partial work.
40. As a reader of this public repo, I want no real Kaneo address or key in code, docs, tests or the pull request.

### Upkeep

41. As a temper user, I want `/temper:setup` to behave exactly as it does now.
42. As a temper user, I want the README to explain both modes and when to use each.
43. As a temper user, I want the plugin version raised, so that my install picks the command up.
44. As the maintainer converting this code to TypeScript, I want the new code in new files, so that I have little to carry over.

## Implementation Decisions

- **One slash command in one file**, `board`, which does the asking. Its first word picks the mode, `check` or `fix`; the rest of a check is the workspace's name. No word, or any other, explains the modes and runs nothing. All Kaneo work goes through the `temper-board` command.
- **The column list is written once**, in the workflow module. Code and the command refer to it and never repeat it.
- **The existing arranging function stays the only one that arranges.** The change to the board module is limited to exposing it. New code lives in a new module.
- **Check runs the same arranging function against a client that lets reads through and records writes instead of sending them.** Check and fix therefore can't disagree, and check can't write. The recording client answers column creates and updates as Kaneo would, and throws on any write it doesn't know.
- **What is off on a board**: renamed To Do with its card count, missing columns, wrong order, temper columns with a wrong final flag, a To Do beside a Backlog with its card count, and the user's own final columns. The last is a note; alone it doesn't make a board off, and neither does a To Do beside a Backlog that holds cards, since fix would change neither.
- **Wrong order** is judged on the columns the board already has: temper's present columns in the standard relative order, with none of the user's own before or among them. A To Do about to become Backlog counts as Backlog.
- **New `temper-board` verbs:**
  - `columns-check --workspace <id>` returns one entry per board, with its id, name, linked repo if any, and either what is off or the error that stopped it.
  - `columns-fix --workspace <id>` with a JSON list of project ids arranges each in turn, in one process so the client's own request pacing covers them all. It returns a result or an error per board. A project outside the workspace is refused before anything is written to any board.
  - `column-delete-todo` is reused unchanged; it checks again that To Do is empty and a Backlog exists.
  - `columns-ensure` keeps its current output.
- **Finding a repo's board** uses the existing list of linked projects, matched on `owner/repo` from the `origin` remote, ignoring case. The `GitHub:` line is the only source: this lookup reads project descriptions in every workspace the key sees, and opens no other board's columns.
- **Fix mode doesn't ask before arranging**: running it is the go. It asks only which board, when several are linked, and about an empty To Do.
- **The delete question** comes after the fix, once, listing every board with an empty To Do beside a Backlog, and gives the risk in the words setup uses.
- **Card sessions**: the guard's list of verbs denied to card sessions gains both new verbs.
- **Labels** are not checked or added.
- **Version** 0.18.0. The TypeScript branch takes 0.19.0 when it picks this up.
- **One pull request**, from the default branch.

## Testing Decisions

- A good test runs `temper-board` as a user's command does and asserts on its output, on the fake Kaneo's resulting state and on the requests it received. It doesn't assert on internal helpers.
- **Main seam: the `temper-board` command against the fake Kaneo**, the seam the existing board tests use. New tests go in a new file. They cover:
  - check on a default board, an old-order board, a board with an extra empty To Do, a board with user columns and a right board
  - check sends only GET requests, and reads no board in another workspace
  - after a fix, check finds the board right, and a second fix writes nothing
  - cards, labels, project descriptions, members and roles are identical before and after a fix
  - one failing board doesn't stop the rest, for check and for fix
  - a project outside the workspace is refused with no write
  - the bot is refused
- **Guard tests** gain the two verbs in the existing denied list.
- **Command text tests** follow the existing ones for skills and commands: the command names real verbs, explains itself for no mode or an unknown one, asks before fixing and before deleting, and doesn't write out the column list.
- **Live check**: against a real Kaneo in throwaway containers, a default board and an old-order board are checked, fixed and checked again, with their cards unchanged, and the bot is refused. It also proves that check changes nothing on the real server.
- No existing behaviour is replaced, so no existing test is removed.
- No test or build step touches the user's real boards.

## Out of Scope

- Labels, beyond what setup and card creation already do.
- Linking boards to repos, and anything about the bot's account, role or rights.
- Moving, creating or deleting cards.
- Changing or deleting the user's own columns.
- Checking several workspaces in one run, or on a schedule.
- The TypeScript conversion.

## Further Notes

- After the merge, and once the user has replaced their saved Kaneo key, which the server rejects today: run check on the user's main workspace, show the result, and fix its 11 boards only when the user says yes. The test-rig workspace is left alone.
- One linked board has 26 cards in Ready, which the watcher skips only because the bot's rights there are wrong. The watcher picks boards by the `GitHub:` line and the bot's rights, not by columns, so arranging that board can't start them.
