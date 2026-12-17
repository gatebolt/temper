# TEMPER-6: AI Snr Dev, a Kaneo bot user with per-session keys

Status: ready-for-agent

## Problem Statement

Every board action temper takes shows on Kaneo as the user. That includes the watcher's moves, PR links, CI notes and session comments. The user can't tell what they did from what the machine did. Worse, the always-on watcher and every unattended card session run on the user's personal Kaneo key. That key can do anything the user can, including deleting cards and boards, and it never expires.

The board also says little about each session. One line gives duration, tokens and cost, but not which commits, files and checks a session produced. Transcripts aren't kept with the card. Commit and PR titles don't follow a standard, and only the project squash commit links back to its card.

## Solution

All unattended work acts as a dedicated Kaneo account, **AI Snr Dev** (`ai-snr-dev@gatebolt.com`), and never as the user.

- **The account is created by hand once.** In each workspace it has a role, `ai-snr-dev`, that can't delete anything. `/temper:setup` creates that role and invites the account. The watcher accepts the invite and checks that the role has exactly the agreed rights before it builds on a board.
- **The watcher signs in as AI Snr Dev** with an email and password kept in their own file. It never uses the user's key.
- **Keys are short-lived.** The watcher creates its own short-lived key, and a fresh key for every card session, which it deletes when the session ends. Every key is recorded on its card by name, id and first characters, never the key itself.
- **The board shows who is responsible.** A card is assigned to AI Snr Dev while it's built, and handed back to whoever said go when it needs a person. Each session leaves one full comment on its card, with its transcript uploaded and linked.
- **Commits and PRs say where they came from.** Titles follow Conventional Commits with the ticket as the scope (`feat(TEMPER-6): …`), and every commit and PR carries `Temper-Card` and `Temper-Sessions` trailers.

The user's own commands (`/temper:ticket`, `/temper:project`, `/temper:setup`) still act as the user.

## User Stories

### The bot account and its role

1. As the user, I want a single Kaneo account, AI Snr Dev, for all unattended work, so that the board separates my actions from the machine's.
2. As the user, I want to create that account by hand once, in Kaneo's admin panel, with its email marked verified, so that no admin credentials are ever given to temper.
3. As the user, I want the account's role in each workspace to be called `ai-snr-dev`, so that the account and its rights share one name.
4. As the user, I want the `ai-snr-dev` role to allow exactly these rights, so that the bot can do its job and nothing more:
   - workspace read
   - project read
   - task create, read, update, assign
   - label create, read, update
5. As the user, I want the role to have no delete of any kind, so that unattended work can never delete cards, boards or labels.
6. As the user, I want the role to have no project, column, member, invite, role or settings rights, so that only `/temper:setup`, acting as me, changes a board's shape or its people.
7. As the user, I want `/temper:setup` to create the `ai-snr-dev` role in the workspace when it's missing, so that I never build the role by hand.
8. As the user, I want `/temper:setup` to leave an existing `ai-snr-dev` role as it is and let the watcher's rights check judge it, so that setup never overwrites a role silently.
9. As the user, I want `/temper:setup` to invite AI Snr Dev's email with the `ai-snr-dev` role, so that the bot can reach the board.
10. As the user, I want `/temper:setup` to ask for the bot's email once and save it as a `bot=` line in my key file, so that I'm not asked again for every repo.
11. As the user, I want `/temper:setup` to skip the invite when AI Snr Dev is already a member of the workspace, so that re-running setup is harmless.
12. As the user, I want the watcher to accept AI Snr Dev's open invites whenever it signs in, so that a newly linked board is picked up without a restart.
13. As the user, I want the watcher to accept only `ai-snr-dev` invites, so that the bot never joins a workspace with other rights.
14. As the user, I want each accepted invite noted in the events log, so that I can see when the bot joined a workspace.

### Checking the rights

15. As the user, I want the watcher to check, at startup and whenever it finds a new board, that AI Snr Dev has exactly the agreed rights in that board's workspace, so that "can't delete" stays true even if someone edits the role later.
16. As the user, I want a board where the bot has an extra right to be skipped, with an events-log line naming the right, so that I know what to fix.
17. As the user, I want a board where the bot lacks a needed right to be skipped the same way, so that a build never fails halfway through for want of a right.
18. As the user, I want a board where the bot isn't a member to be skipped with a note, so that I know to run `/temper:setup` for it.
19. As the user, I want other boards to keep building while one is skipped, so that one bad role never stops everything.
20. As the user, I want a skipped board to be built again once its role is fixed, so that no restart is needed.
21. As the user, I want a person's login in the bot file to be refused by the same check, because no person's role matches the bot's rights, so that unattended work never runs as a person.

### Signing in

22. As the user, I want the bot's login kept in `~/.config/temper/kaneo-bot`, with `url=`, `email=` and `password=` lines, so that it's separate from my own key.
23. As the user, I want that file refused when its mode is looser than 0600, with the same message shape as the key file, so that a readable password is never used.
24. As the user, I want a missing bot file to give a message showing how to create it with a hidden password prompt, so that I can set it up in one step.
25. As the user, I want only the watcher to read the bot file, so that the password never reaches a card session.
26. As the user, I want card sessions blocked from reading the bot file, as they are from the key file, so that a session can't sign in as the bot.
27. As the user, I want the watcher to refuse to start when the bot file is missing, too open, incomplete, or its login fails, so that it never falls back to my key.
28. As the user, I want that refusal to say what's wrong and how to fix it, and to be noted in the events log, so that I can fix it from `temper-watch status`.
29. As the user, I want the watcher to wait about 5 minutes before exiting on such a refusal, so that systemd's restarts don't hammer Kaneo's sign-in.
30. As the user, I want each sign-in to last only as long as it's needed (sign in, act, sign out), so that no signed-in session is left lying around.
31. As the user, I want the watcher's first events-log line and `temper-watch status` to say `acting as AI Snr Dev (ai-snr-dev@gatebolt.com)`, so that I can see who it acts as.

### The watcher's own key

32. As the user, I want the watcher to create its own key when it starts, so that its board actions show as AI Snr Dev.
33. As the user, I want the watcher's key kept only in its memory, never on disk, so that it can't be read from a file.
34. As the user, I want the watcher's key to expire after 1 day, Kaneo's minimum, so that a leaked key dies on its own.
35. As the user, I want the watcher to swap its key about every 22 hours, creating the new one before deleting the old, so that an always-on watcher never runs on an expired key.
36. As the user, I want the watcher to delete its key when it stops, so that no key outlives it.
37. As the user, I want each of the watcher's keys (name, id, first characters, created, swapped, deleted) recorded in the events log and never the key itself, so that I have a full history.

### Card-session keys

38. As the user, I want every card session (first build, resume, fix round, conflict, wrap-up) to get its own new key, so that every key is short-lived and traceable to one session.
39. As the user, I want each session key named `temper <TICKET> <session id>`, so that it can be traced to its session in Kaneo's key list.
40. As the user, I want each session key to expire after 1 day, so that a key that escapes cleanup still dies.
41. As the user, I want the session key kept in a 0600 file in the watcher's state folder, outside the worktree, so that it's never in the session's environment or its repo.
42. As the user, I want the session's `temper-board` to read its key from that file, through a path the watcher passes in, so that the session's board actions show as AI Snr Dev.
43. As the user, I want the session blocked from writing that file, and Safety Net to block reading it directly, so that the agent doesn't see or change its key in normal use.
44. As the user, I want `temper-board` run by hand to keep using my key file, so that my own commands act as me.
45. As the user, I want a session running past about 22 hours to get a new key written into its file, with the old key deleted, without stopping the session, so that long builds aren't interrupted.
46. As the user, I want the watcher to delete a session's key and key file when the session ends (finished, crashed, stalled or stopped for cost), so that no key outlives its session.
47. As the user, I want the watcher, at startup, to delete any `temper …` keys it isn't using and any leftover key files, so that a crash or reboot leaves nothing behind.
48. As the user, I want each session key's name, id and first characters recorded on its card (never the key itself), so that the board holds a full history of the keys used.
49. As the user, I want a key swap in the middle of a session recorded at once with a one-line comment, so that the record is right even if the session crashes later.

### Assignment

50. As the user, I want a card assigned to AI Snr Dev when the watcher claims it, so that the board shows the bot is working on it.
51. As the user, I want a card handed to a person when it moves to In Review or Blocked, so that "assigned to me" shows the cards waiting on me.
52. As the user, I want that person to be whoever last moved the card to Ready (other than the bot), so that the card goes back to whoever said go.
53. As the user, I want a project's cards to go back to whoever said go on the project, so that a project's cards all go back to one person.
54. As the user, I want the card's creator used when no person moved it to Ready, and the workspace owner after that, so that a card always ends up with someone.
55. As the user, I want a Done card to stay with that person, so that the record shows who owned it.

### The session comment

56. As the user, I want one comment from the watcher when each session ends, including after a crash, a stall or a cost stop, so that every session is accounted for.
57. As the user, I want the comment to give the session id and how the session ended, so that I can tell what happened at a glance.
58. As the user, I want it to give the session's duration and cost, so that I can see what it took.
59. As the user, I want it to give the fix round, so that I can see how close the card is to its limit.
60. As the user, I want it to list the session's commits (short id and title), so that I can see what it produced.
61. As the user, I want it to give the number of files changed and up to 20 of their names, so that I can see what it touched without a long list.
62. As the user, I want it to give the check result, so that I can see whether the work passed.
63. As the user, I want it to record the keys the session used, so that the key history sits with the session.
64. As the user, I want it to link the session's uploaded transcript, so that the summary and the full record sit together.
65. As the user, I want this comment to replace today's one-line duration, tokens and cost comment, so that each session has exactly one summary.

### Transcripts

66. As the user, I want each session's transcript copied when it ends to `~/.local/state/temper-watch/transcripts/<TICKET>/<session id>.jsonl`, so that all of a card's sessions sit together.
67. As the user, I want transcripts kept for ever on the VM, so that I can always look back.
68. As the user, I want a gzipped copy uploaded to the card through Kaneo's upload, so that the transcript is reachable from the board.
69. As the user, I want every secret the watcher knows (every Kaneo key, the bot password, the GitHub token) replaced with `[redacted]` in the uploaded copy, so that the board never holds a credential the watcher could have caught.
70. As the user, I want a compressed transcript over Kaneo's upload limit split into numbered parts, each uploaded and linked, so that nothing is lost.
71. As the user, I want a failed upload noted in the session comment, without blocking the card, so that an upload problem never stops a build.
72. As the user, I want the VM copy to stay the master, written before any upload, so that the full transcript survives whatever happens to the upload.

### Commits and PRs

73. As the user, I want every commit title temper makes in Conventional Commits form with the ticket as its scope (`feat(TEMPER-6): add key rotation`), so that history is readable and tools can parse it.
74. As the user, I want card-session commits checked by a commit-msg hook that adds the ticket scope, so that Claude can't forget it.
75. As the user, I want that hook to refuse a title with no valid Conventional Commits type and say what format to use, so that the session rewrites the title itself.
76. As the user, I want the hook never to add the ticket twice, so that a title already scoped stays as it is.
77. As the user, I want the hook to sit outside the card's worktree, where the session can't change it, so that it can't be removed.
78. As the user, I want every card-session commit to carry `Temper-Card: <TICKET>` and `Temper-Sessions: <session id>` trailers, so that any commit leads back to its card and session.
79. As the user, I want the watcher's own commits (merging main into a branch, a project card's squash commit) to follow the same title form and trailers, written by the watcher's own code since it runs git with hooks off, so that every temper commit looks alike.
80. As the user, I want a project card's squash commit to list all of the card's sessions in `Temper-Sessions`, so that the whole card's history is linked.
81. As the user, I want PR titles in the same form, with the type taken from the card type (Story `feat`, Bug `fix`, Chore `chore`, Improvement `refactor`), so that a squash-merged PR gives a conventional commit.
82. As the user, I want a project's PR titled `feat(<Initiative ticket>): <title>`, so that projects follow the same form.
83. As the user, I want every PR description to end with the `Temper-Card` and `Temper-Sessions` lines, so that they survive a squash merge on GitHub.

### Documentation and release

84. As the user, I want the README and setup docs to explain AI Snr Dev, the bot file, the role, and the one step done by hand, so that I can set it up from the docs.
85. As the user, I want plugin.json's version bumped, so that installs pick up the change.
86. As the user, I want step-by-step instructions for a live throwaway test in one of my Incus dev boxes, so that I can prove it works end to end before relying on it.

## Implementation Decisions

### Kaneo facts the design rests on (checked in Kaneo's source)

- API keys come from better-auth's apiKey plugin, with an allowance of 100 requests a minute per key.
- The shortest expiry is 1 day (better-auth's `minExpiresIn` default, which Kaneo doesn't override), so keys are created with an expiry of 86,400 seconds.
- A key's permissions can only be set on the server, so the workspace role is the only limit.
- Only a signed-in session can create, list or delete a key.
- Signing in: `POST /api/auth/sign-in/email` returns a session token, usable as `Authorization: Bearer` until `POST /api/auth/sign-out`. Password sign-in needs a verified email.
- Keys: create, list and delete through `/api/auth/api-key/*`.
- Rights: asked about with `/api/auth/organization/has-permission`.
- Roles and invites go through `/api/auth/organization/*`:
  - `create-role` needs `ac:create`, which the owner has
  - `invite-member` takes a custom role
  - `list-user-invitations` and `accept-invitation` need the bot's own signed-in session
- A card's history is at `GET /api/activity/{taskId}` and records who made each move. A card is assigned with `PUT /api/task/assignee/{id}`, which needs `task:assign`.
- Uploads go through the task image-upload route: get a presigned S3 address, PUT the bytes, then finalize. The content type isn't checked, and the size limit is 10 MB by default.
- Time entries (TEMPER-12) need only `task:update`, so the role covers them.

### Modules

- **Bot credentials (new, beside the key-file module).** Reads `~/.config/temper/kaneo-bot` with the same mode rules and message shapes as the key file, and returns `{ url, email, password }`. The key-file module gains an optional `bot=` line (the bot's email) for setup. Its file is read only by the watcher.
- **Kaneo auth (new).** A small interface over the auth endpoints:
  - `withSession(fn)`: sign in, run `fn`, always sign out
  - inside a session: `createKey(name, expiresIn)`, `listKeys()`, `deleteKey(id)`, `listInvites()`, `acceptInvite(id)`
  - with a key: `hasPermission(workspaceId, permissions)`

  It holds no state, and its messages never contain a password or key.
- **Key manager (new, owned by the watcher).**
  - Creates, swaps and deletes the watcher's own key (in memory only) and each session's key file.
  - Records every key event: on the card for session keys, in the events log for the watcher's.
  - At startup, deletes leftover `temper …` keys and key files.
  - Swaps a key once it's 22 hours old, checked on the watcher's tick.

  Every key and the password are added to the watcher's secrets list, so the existing redaction covers them.
- **Rights check (new).** For a workspace, it asks has-permission about every right in the agreed set (each must be granted) and every other right in Kaneo's statement (each must be refused). The other rights are: project update, delete, share; task delete; label delete; workspace update, delete, manage_settings; and the member, invitation, ac, organization and team actions. The answer is "ok", or the extra or missing rights. Results are cached for each board found, and checked again at startup and when a board is first found.
- **The watcher.**
  - Uses the bot credentials instead of the user's key.
  - Signs in at startup: accepts `ai-snr-dev` invites, creates its key, deletes leftovers, then finds boards.
  - Each board found goes through the rights check, and failures are skipped with a note.
  - Claiming a card assigns it to the bot. Moves to In Review or Blocked hand it to the person found from the card's history (the last non-bot move to Ready, else the creator, else the workspace owner).
  - Before each session it creates the session key and file, and passes the file's path in the session's environment. After the session it writes the transcript copy, uploads it, posts the session comment and deletes the key.
  - Startup refusals (missing, too open or incomplete bot file; failed sign-in) post the reason, wait about 5 minutes, then exit with a non-zero code.
- **`temper-board`.** When the watcher passes a key-file path in the environment, it reads the key from that file on every call. Otherwise it reads the user's key file, as now. The guard and Safety Net block the session from reading or writing the key folder directly. The `temper-board` program itself still reads the file.
- **Session settings and guard.** Safety Net `deny_paths` and the Claude Code `Read(...)` denies add the bot file and the key folder. Writes there are already outside the worktree, so the guard refuses them. The card's git config points `core.hooksPath` at a watcher-owned hooks folder outside the worktree and clone, which holds the commit-msg hook.
- **The commit-msg hook (new script).**
  - Accepts `type(scope)?!?: description`, where the type is one of `feat`, `fix`, `refactor`, `chore`, `docs`, `test`, `perf`, `build`, `ci`, `style` or `revert`.
  - Sets the scope to the card's ticket (from `TEMPER_CARD`).
  - Adds or merges the `Temper-Card` and `Temper-Sessions` trailers (session id from the environment the watcher sets).
  - Refuses a title with no valid type, printing the required form.
  - Leaves merge commits' default titles to the watcher's own merge path.
- **The land module.**
  - PR titles become `<type>(<TICKET>): <title>`, with the type from the card type. Project PRs are `feat(<Initiative ticket>): <title>`.
  - PR bodies end with the trailers.
  - The project squash commit title becomes conventional, with `Temper-Card` and the card's full `Temper-Sessions`.
  - Merges of main into a branch get a conventional title (`chore(<TICKET>): merge main`) and the trailers.
- **Session comment builder (new, pure).** Builds the comment from the session's result, from git (commits and files between the session's start and end heads), the check verdict line, key records and upload links. It replaces today's one-line comment.
- **Transcript store (new).** Copies the session transcript (Claude's session JSONL, found from the session id the stream reports) into the transcripts folder. It writes a redacted, gzipped copy, splits it into parts under the configured limit, and uploads each part through the board client.
- **The board client and `project-link`.** The board gains assign, card history, upload, role and invite calls. `project-link` (run by `/temper:setup` as the user):
  - creates the `ai-snr-dev` role with the agreed rights when the workspace lacks it
  - invites the bot email from the `bot=` line unless the bot is already a member or invited
  - reports what it did

  `/temper:setup` asks for the bot's email once when there's no `bot=` line and writes it there.
- **`temper-watch status`.** Shows the `acting as` line and any boards skipped by the rights check, with why.

### What this replaces

- The watcher reading the user's key file. It reads the bot file instead, with no fallback.
- Card sessions' `temper-board` reading the user's key file. It reads its per-session key file instead.
- The one-line end-of-session comment. It's replaced by the full session comment.
- PR titles in the `<title> (<ticket>)` form. They become conventional.
- The project squash commit's title and lone `Temper-Card` trailer. They become conventional, with both trailers.

## Testing Decisions

- Tests check behaviour seen from outside: board state, comments, assignees and keys on the fake Kaneo server; files under the watcher's state folder; commits and trailers in the git repo standing in for GitHub; and PR titles and bodies recorded by the fake `gh`. They never assert on internal calls.
- **The fake Kaneo server** gains:
  - email sign-in and sign-out, with one bot user and a password
  - creating, listing and deleting keys, with names, ids, first characters and expiry
  - has-permission, driven by a role the test sets
  - creating roles, inviting members, and listing and accepting invites
  - card history with who made each move
  - assignment
  - image upload with presign, PUT and finalize, and a configurable size limit

  It enforces that only a signed-in session can manage keys, and records every request.
- **The watcher's cycle (main seam, `test/watch.test.mjs` style).** It covers:
  - a refused start for each bot-file problem and for a failed sign-in, with no request made with the user's key
  - the `acting as` line
  - invites accepted, and only `ai-snr-dev` ones
  - a board skipped for an extra right, a missing right or no membership, while another board builds; and built again once fixed
  - the watcher's key created at startup and deleted at stop; leftover keys and files deleted at startup
  - a session key created per session and deleted after it, including after a crash; a key swap at 22 hours of fake time without stopping the session; key records on the card, and none of the keys in comments, events, settings or request bodies
  - assignment to the bot on claim, and hand-back at In Review and Blocked following the order (mover, creator, owner)
  - the session comment's fields; a transcript copied, redacted, gzipped, uploaded and linked; a large transcript split into parts; and a failed upload noted
  - PR titles and bodies and the project squash commit in the new form

  Old assertions on the one-line comment, the `<title> (<ticket>)` PR title, and the user's key reaching the watcher are replaced.
- **`temper-board` as a program:** with a key-file path it uses that file's key, and changing the file between calls changes the key used. Without one it uses the user's key file, as now. This reworks "a card session's temper-board reads the key file".
- **The commit-msg hook, run by real git in a hermetic repo:**
  - adds the scope
  - refuses a title with no valid type
  - leaves a scoped title alone
  - adds and merges the trailers
  - leaves `!` and breaking changes intact
- **Setup's linking (`test/board.test.mjs` style):** `project-link` creates the role with exactly the agreed rights, invites the bot email, skips both when they already exist, and reports what it did. Text tests pin `/temper:setup`'s bot-email prompt and the `bot=` line.
- **Bot credentials:** same as the key file. Refused at 0640, 0604 and 0644; accepted at 0600 and 0400; a missing file gives the setup hint; a missing line is named.
- **The rights check:** the exact set passes; an extra right or a missing one fails and names it.
- **Prior art:** `test/watch.test.mjs`, `test/board.test.mjs`, `test/keyfile.test.mjs`, `test/settings.test.mjs`, `test/safety-net.test.mjs`, `test/land.test.mjs`, `test/skills-text.test.mjs`, and the helpers `fake-kaneo`, `fake-claude`, `fake-gh`, `fake-bin`, `hermetic` and `board-fixture`.
- The real Kaneo and the real AI Snr Dev account are exercised only in the live test.

## Out of Scope

- A GitHub identity for the bot. Commits and PRs still show as the VM's git and `gh` account. That's TEMPER-27.
- Creating the bot account itself. It's done by hand in Kaneo's admin panel, because the admin endpoints reject API keys.
- Kaneo's MCP server.
- Time entries and token totals (TEMPER-12), which this unblocks.
- Pruning transcripts on the VM.
- Changing `/temper:ticket` and `/temper:project`, which keep acting as the user.
- Parallel card sessions. Only one runs at a time, so at most two keys are live at once (three during a swap).

## Further Notes

- **Live test.** Once it's built, the user runs a live throwaway test in one of their Incus dev boxes. They get step-by-step instructions:
  - create AI Snr Dev in Kaneo's admin panel and verify its email
  - write `~/.config/temper/kaneo-bot`
  - run `/temper:setup` on a throwaway repo, and check the `ai-snr-dev` role and invite
  - install and start the watcher, and check that it joins the workspace and logs `acting as`
  - build one ticket through to its PR, and check that the board shows AI Snr Dev as the actor and the assignee, hands the card back at In Review, records the keys in the session comment, and links the transcript
  - check that commit and PR titles are conventional and carry the trailers
  - check that Kaneo's key list holds no leftover `temper …` keys
  - widen the role to allow task delete, and check that the board is skipped

  The user pastes the output back.
- Design discussion and the Kaneo source checks are in `research/decisions.md` beside this spec.
- This is likely past the usual ~400-line split. A natural seam is keys and the bot account (stories 1–49) first, then assignment, the session comment, transcripts and commits.
