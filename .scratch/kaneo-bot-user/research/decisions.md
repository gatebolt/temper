# TEMPER-6: Kaneo bot user and agent tracking — decisions

Grilled 2026-12-16. Goal: agent work is visible on the board, and nothing unattended uses the user's personal Kaneo key.
TEMPER-23 has merged (#22), so this can be built now.

## Kaneo facts (checked in source)

usekaneo/kaneo at `ed9a40f`, which pins better-auth 1.7.29.

- API keys come from better-auth's apiKey plugin (`apps/api/src/auth.ts`): `rateLimit { maxRequests: 100, timeWindow: 60_000 }`, counted per key.
- Shortest key expiry is **1 day**: `keyExpiration.minExpiresIn` defaults to 1 (days) and Kaneo doesn't override it. Anything shorter fails with `EXPIRES_IN_IS_TOO_SMALL`.
- A key's `permissions` can only be set on the server, so a client can't narrow a key. The workspace role is the only limit.
- Only a signed-in session can create or delete a key. A key can't create a key.
- Sign-in: `POST /api/auth/sign-in/email` returns a session token, usable as `Authorization: Bearer` (bearer plugin). Password sign-in needs a verified email (`requireLocalEmailVerified: true`). There's no 2FA plugin.
- Custom workspace roles: better-auth `dynamicAccessControl`, up to 25 roles per workspace. A role name must be lowercase-safe, have no commas and be short.
  - Create one with `organization/create-role` (needs `ac:create`, which owners have).
  - Invite with that role through `organization/invite-member`.
  - List invites with `organization/list-user-invitations` and accept with `organization/accept-invitation`.
- Rights temper's calls need:
  - cards: `task:update` for move, edit, comment and relations, plus `task:create` and `task:assign`
  - adding a label to a card: `label:create` (labels are copied onto each card)
  - removing a label from a card: `label:update`
  - columns and project edits: `project:update`
  - time entries (TEMPER-12): `task:update`
- Deleting a comment needs `task:update` and is limited to the comment's author.
- `deleteUser` is on: whoever holds the bot's password can delete the bot's account. That only removes the bot from its workspaces; it doesn't delete the user's boards.
- Kaneo's MCP (`/api/mcp`, OAuth, 30-day token with no refresh; `@kaneo/mcp`: device flow or API key) doesn't help here. Every way in needs a person or a key.
- Uploads: `POST /task/image-upload/{card}` with `task:update`, a presigned S3 PUT, then finalize. The content type isn't checked. The limit is 10 MB by default (`S3_MAX_IMAGE_UPLOAD_BYTES`). It needs S3 storage, which the user has now set up.

## Decisions

### The account and its role
1. **One Kaneo account: AI Snr Dev** (`ai-snr-dev@gatebolt.com`). It's created by hand once in the admin panel, with its email marked verified there.
2. **Role `ai-snr-dev`** in each workspace, with exactly:
   - `workspace: read`
   - `project: read`
   - `task: create, read, update, assign`
   - `label: create, read, update`

   No delete of any kind, no project or column changes, and no member, invite, role or settings rights. Known gap: the bot can delete its own comments.
3. **`/temper:setup` adds the bot** to a workspace, using the user's key. It creates the `ai-snr-dev` role if missing and invites the bot's email with it. It asks for the email once and saves it as `bot=` in the user's `~/.config/temper/kaneo`.
4. **The watcher accepts the invites**: `ai-snr-dev` invites only, whenever it signs in (startup and each session), with an events-log line.
5. **Exact-rights check.** At startup, and when it finds a new board, the watcher asks Kaneo's `has-permission` about each right. It skips any board where the bot has an extra right or lacks a needed one, logs why, and keeps building other boards. This also refuses a person's login.

### Login and keys
6. **`~/.config/temper/kaneo-bot`** holds `url=`, `email=` and `password=`, mode 0600, with the same mode check as the key file. Only the watcher reads it, and no key is stored in it. The user's `kaneo` file stays for their own commands, so the VM doesn't need it.
7. **No fallback.** If the bot file is missing, too open, or can't sign in, the watcher refuses to start, never uses the user's key, says how to fix it, logs it, and waits about 5 minutes before exiting so systemd restarts don't hammer sign-in.
8. **Sign-in flow:** sign in, create or delete keys, sign out. Each sign-in is short-lived.
9. **The watcher's own key** is kept in memory only, never on disk. It lasts 1 day, is swapped about every 22 hours, and is deleted at stop.
10. **One key per card session**, named `temper <TICKET> <session id>`, lasting 1 day.
    - It lives in `~/.local/state/temper-watch/keys/<session id>`, mode 0600, outside the worktree.
    - The session can't write it (guard), and Safety Net `deny_paths` blocks reading it directly. Only `temper-board` reads it, on every call, through a path in the environment.
    - This replaces TEMPER-23's `TEMPER_KANEO_TOKEN` handoff for card sessions.
11. **Long sessions:** at about 22 hours the watcher creates a new key, writes it into the session's file and deletes the old one. The session isn't stopped.
12. **Cleanup:** at session end, the watcher deletes the key and its file. At startup, it deletes leftover `temper …` keys and files in `keys/`.
13. **Key record:** the name, id and first 6 characters (never the key itself) go on the card, in the session comment, with a one-line comment for each swap. The watcher's own keys are recorded in the events log.
14. **Shown:** the first events-log line at startup and `temper-watch status` say `acting as AI Snr Dev (ai-snr-dev@gatebolt.com)`.

### On the board
15. **Who acts as whom:** `/temper:ticket`, `/temper:project` and `/temper:setup` act as the user. Only the watcher and its card sessions act as AI Snr Dev.
16. **Assignee:**
    - The bot is assigned while building.
    - At In Review or Blocked, the card goes to whoever said go (the last non-bot move to Ready, or the project's "go"), else the card's creator, else the workspace owner.
    - At Done, it stays with that person.
17. **One comment per session**, written by the watcher, including for stalls, cost stops and crashes. It contains:
    - session id and outcome
    - duration and cost
    - fix round
    - commits (short id and title)
    - files changed (a count and up to 20 names)
    - check result
    - keys used
    - transcript link(s)

### Transcripts
18. **Kept for ever on the VM** at `~/.local/state/temper-watch/transcripts/<TICKET>/<session id>.jsonl`. This copy is the master.
19. **Also uploaded to the card:**
    - gzipped, with known secrets replaced by `[redacted]` (all Kaneo keys, the bot password, the `gh` token)
    - linked from the session comment
    - split into parts under Kaneo's limit when too big (`part 1 of N`, joined with `cat`)
    - an upload failure is noted in the comment, and the VM copy remains

### Git
20. **Conventional Commits, with the ticket as the scope:** `feat(TEMPER-6): add key rotation`.
    - A commit-msg hook in the watcher's clone, outside the worktree, adds the scope and refuses a title with no valid type. Claude picks the type and rewrites the title if refused.
    - It also applies to the watcher's own commits (main merges, project squash commits).
    - PR titles use the same format, with the type taken from the card type: Story `feat`, Bug `fix`, Chore `chore`, Improvement `refactor`. A project PR uses `feat` with the Initiative's ticket.
21. **Trailers:** every temper commit gets `Temper-Card: <TICKET>` and `Temper-Sessions: <id>[, <id>…]`. A project squash commit lists all the card's sessions. Every PR description ends with the same lines.
22. **GitHub identity is out of scope.** Commits and PRs still show as the VM's git and `gh` account. This is now **TEMPER-27** (blocked by TEMPER-6).

### Order
23. Build after TEMPER-23 merges. **It has merged (#22),** so TEMPER-6 is unblocked.

## Notes for the card and the build
- TEMPER-12's time entries need only `task:update`, so the role doesn't change. They will belong to AI Snr Dev.
- The fake Kaneo server needs these endpoints:
  - sign-in and sign-out
  - api-key create, list and delete
  - has-permission
  - create-role, invite-member, list-user-invitations and accept-invitation
  - task activity (to find who said go)
  - image upload and finalize
- Each key has its own 100-a-minute allowance, so `temper-board` in a card session should throttle on its own key, the same way the watcher's client does.
- Rig-test steps to add:
  - create AI Snr Dev in the admin panel and verify its email
  - write `kaneo-bot`
  - run `/temper:setup` and check the role and invite
  - start the watcher and check it joins the workspace
  - build one ticket and check the board shows AI Snr Dev, the key record, the transcript upload, and the commit and PR titles
- Replace the card's earlier "Preflight … refuses a human key" item with decisions 5 and 14. Replace "transcripts kept locally, not in Kaneo" with 18 and 19.

## What this replaces (confirmed 2026-12-17)
Tests for each old behaviour go when the new ones arrive.
1. The watcher reads the user's key file (`lib/watch.mjs`, `kaneoCredentials`). It will read the `kaneo-bot` login instead, with no fallback.
2. Card sessions' `temper-board` reads the user's key file itself (no key in the environment). It will read its per-session key file instead, through a path the watcher passes in.
3. The end-of-session comment "Duration N min, tokens…, cost…" (`lib/watch.mjs`) is replaced by the full session comment (decision 17).
4. PR titles "`<title> (<ticket>)`" (`lib/land.mjs` openPr and openProjectPr) become `type(<TICKET>): <title>`.
5. The project squash commit (title is the card title and ticket, with a `Temper-Card` trailer) becomes Conventional Commits with `Temper-Card` and `Temper-Sessions`.

Build note: `lib/land.mjs` runs git with hooks off (a card could plant one). The watcher's own commits get their title and trailers from its code. Only card-session commits go through the commit-msg hook, which the watcher installs outside the worktree (for example through the card's git config `core.hooksPath`).
