# AI Snr Dev bot user and per-session keys Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The watcher and its card sessions act on Kaneo as AI Snr Dev with short-lived keys, never as the user. Every session leaves one full comment and an uploaded transcript, and every temper commit and PR is conventional, with `Temper-Card` and `Temper-Sessions` trailers.

**Architecture:**
- A bot-login file feeds a small stateless Kaneo-auth module (sign in, keys, invites).
- A key manager kept in the watcher's memo creates and swaps the watcher's key and one key per card session. A session key is written to a 0600 file that `temper-board` reads.
- A rights check gates each board. The watcher wires in hand-back assignment, a pure session-comment builder and a transcript store.
- A commit-msg hook (card commits) and the land/upkeep code (the watcher's own commits) give conventional titles and trailers.

**Tech Stack:** Node 22 ESM (`.mjs`), `node:test`, `node:zlib` (gzip), `node:crypto` (`randomUUID`), git, the existing fakes (fake-kaneo, fake-claude, fake-gh, fake-bin, hermetic).

**Spec:** `.scratch/kaneo-bot-user/spec.md` (design notes: `.scratch/kaneo-bot-user/research/decisions.md`)

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:feature`, which checks the branch and opens the pull request. temper's
finish takes the place of `superpowers:finishing-a-development-branch` here.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

While working, for each file you change, run only the test files that mention it
by path, file name, or the name it's known by — its file name without extension,
or its folder's name for an index file like `SKILL.md` or `index.*` (search the
repo's test folder for each); when none do, run no tests. A test that reaches it
only indirectly is left to the gate run. Don't run the full suite inside a task.
After the last task, and before the final whole-branch review, the controller runs
every gate command in `.claude/temper.md` once; not an implementer.

## Global Constraints

- **Commits** follow `.claude/temper.md`: a subject line only, with no body and no trailer (not even Co-Authored-By); lowercase; at most 80 characters; one logical change per commit, and each commit passes its gates. This is the temper repo's own rule, separate from the conventional titles temper writes into *watched* repos.
- **Names:**
  - account: `AI Snr Dev`, `ai-snr-dev@gatebolt.com`
  - role: `ai-snr-dev`
  - bot file: `~/.config/temper/kaneo-bot`, with lines `url=`, `email=`, `password=`
  - bot email line in the user's key file: `bot=`
- **Key expiry:** 86,400 seconds (1 day, Kaneo's minimum). Swap age: 22 h = 79,200,000 ms.
- **Key name:** `temper <TICKET> <session id>` for a session, `temper watcher <ISO start time>` for the watcher's. Every `temper …`-named key on the bot is temper's to clean up.
- **Key file:** `~/.local/state/temper-watch/keys/<session id>`, mode 0600, holding `url=` and `key=` lines (the key-file format). The env var naming it is `TEMPER_KANEO_KEY_FILE`.
- **Transcripts:** `~/.local/state/temper-watch/transcripts/<TICKET>/<session id>.jsonl`. The upload is `<session id>.jsonl.gz`, or `.partNofM.gz` parts. The default upload limit is 10 MiB.
- **Rights:**
  - `BOT_RIGHTS = { workspace: ['read'], project: ['read'], task: ['create','read','update','assign'], label: ['create','read','update'] }`
  - every other right in Kaneo's statement must be refused: `project: update, delete, share`; `task: delete`; `label: delete`; `workspace: update, delete, manage_settings`; `organization: update, delete`; `member: create, update, delete`; `invitation: create, cancel`; `team: create, update, delete`; `ac: create, read, update, delete`
- **Card type to commit type:** story→feat, bug→fix, chore→chore, improvement→refactor, spike→chore, epic→feat, initiative→feat.
- **Valid types:** feat fix refactor chore docs test perf build ci style revert.
- **The watcher never falls back to the user's key file.** `temper-board` run by hand still reads it.
- **No key, password or GitHub token** may appear in comments, events.log, settings files, status.json, transcripts uploaded, or fake request bodies. Add each one to `o.secrets` the moment it exists.
- **Refusal wait:** a bot-login problem at `runWatcher` start waits `o.limits.refusalWaitMs` (default 300,000 ms) before it throws.
- `plugin.json` version goes from 0.14.0 to 0.15.0.

## Review Focus

1. **A watcher killed mid-session (SIGKILL, reboot)** leaves a key file and a live key. The next start must delete both before building. (Task 6: `leftover keys and key files are deleted at startup`.)
2. **The bot losing membership or a right while running** (a role edited by hand): the next new-board check or a 403 must skip that board, not crash the cycle or Block cards. (Task 6: `a 403 from Kaneo on one board skips it for the cycle; the other board builds`.)
3. **A transcript file that's missing** (the session crashed before writing, or Claude wrote it elsewhere): the comment says "no transcript", and nothing throws. (Task 10: `a missing transcript is noted in the session comment`.)
4. **A commit title already in `type(scope): …` form with a different scope:** the hook replaces the scope with the ticket rather than nesting it. A `Merge …` title from git is left to the watcher. (Task 11: `a title with another scope gets the ticket as its scope`.)
5. **Clock skew between the watcher and Kaneo:** swaps go by the watcher's own creation time, never Kaneo's `expiresAt`. (Task 7: `a key swap uses the watcher's clock`.)

---

### Task 1: Bot login file and the `bot=` line

**Files:**
- Modify: `lib/keyfile.mjs`
- Test: `test/keyfile.test.mjs`

**Interfaces:**
- Produces:
  - `BOT_FILE_REL = '.config/temper/kaneo-bot'` and `botFilePath(home): string`
  - `readBotLogin({ home }): { url, email, password }`, which throws `KeyFileError`
  - `readBotEmail({ home }): string | null`, the `bot=` line of the user's key file, null when absent
  - `kaneoCredentials({ env, home })` gains a branch: when `env.TEMPER_KANEO_KEY_FILE` is set, it reads `{url,key}` from that file with the same mode rule. That file's mode problems name the file's path, not `~/.config/temper/kaneo`.
  - The `TEMPER_KANEO_URL`/`TEMPER_KANEO_TOKEN` branch stays.

- [ ] **Step 1: Write the failing tests** in `test/keyfile.test.mjs`, following its existing mode tests:
  - `bot login: refused at 0640, 0604 and 0644, accepted at 0600 and 0400`: the message names `~/.config/temper/kaneo-bot` and `chmod 600`.
  - `bot login: a missing file gives the hidden-prompt hint`: the message includes `read -rs` and `kaneo-bot`.
  - `bot login: a missing email= or password= line is named`.
  - `bot login: the password never appears in any error message`.
  - `readBotEmail returns the bot= line, or null`.
  - `kaneoCredentials reads TEMPER_KANEO_KEY_FILE when set, and re-reads it on every call`: write the file, read it, rewrite it with a new key, then read again and get the new key.
  - `kaneoCredentials refuses a TEMPER_KANEO_KEY_FILE looser than 0600, naming that file`.
- [ ] **Step 2: Run** `node --test test/keyfile.test.mjs`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Factor the existing mode check and `KEY=VALUE` parse into one internal `readValues(file, shownName)` used by all three readers.
- [ ] **Step 4: Run** `node --test test/keyfile.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `add the bot login file and a per-session key file to keyfile`

### Task 2: Identities in the fake Kaneo, and the Kaneo auth module

**Files:**
- Modify: `test/helpers/fake-kaneo.mjs`
- Create: `lib/kaneo-auth.mjs`
- Test: `test/kaneo-auth.test.mjs`

**Interfaces:**
- **Fake (Produces):** `startFakeKaneo({ token, bot = { id: 'u_bot', name: 'AI Snr Dev', email: 'ai-snr-dev@gatebolt.com', password: 'bot-pass-SECRET' }, ... })`.
  - The existing `token` belongs to the owner, user `u_owner` (`owner@example.com`).
  - `state.users`; `state.keys` (`{ id, userId, name, key, start, expiresAt, createdAt }`); `state.sessions` (token → userId).
  - Every request records `userId` in `requests[]`. Comments get `userId`. Status changes and task creation append to `state.activity`: `{ id, taskId, type: 'status_changed'|'created', userId, eventData: { oldStatus, newStatus }, createdAt }`.
  - Auth routes under `/api/auth/`:
    - `POST sign-in/email` `{email,password}` returns `{ token, user: { id, name, email } }`, or 401 `INVALID_EMAIL_OR_PASSWORD`
    - `POST sign-out`
    - `POST api-key/create` `{ name, expiresIn }`: session only, otherwise 401. `expiresIn < 86400` gives 400 `EXPIRES_IN_IS_TOO_SMALL`. Returns `{ id, key, name, start: key.slice(0,6), expiresAt }`.
    - `GET api-key/list`: session only. Returns the session user's keys without `key`.
    - `POST api-key/delete` `{ keyId }`: session only, own keys only
  - An expired key gives 401.
  - Helpers: `state.expireKeys()`, `state.keysOf(userId)`.
- **Module (Produces)**, `lib/kaneo-auth.mjs`:
  - `export async function withSession({ url, email, password, fetch }, fn)`. It signs in, calls `fn(session)`, and always signs out.
  - `session` is `{ user: { id, name, email }, createKey(name): Promise<{ id, key, start, expiresAt }>, listKeys(): Promise<Array<{ id, name, start }>>, deleteKey(id): Promise<void>, listInvites(): Promise<Array<{ id, organizationId, role }>>, acceptInvite(id): Promise<void> }`.
  - `createKey` always sends `expiresIn: 86400`.
  - `export class BotLoginError extends Error { code }`, with codes `SIGN_IN` and `NETWORK`. The message never holds the password or any key.

- [ ] **Step 1: Write the failing tests** in `test/kaneo-auth.test.mjs`:
  - `withSession signs in, runs fn, and signs out even when fn throws`: the fake records sign-out, and `state.sessions` is empty after.
  - `a wrong password is a BotLoginError SIGN_IN, and the password is not in its message`.
  - `createKey makes a 1-day key named as given, and the key authenticates REST calls as the bot`: `GET /api/workspace` with the new key gives 200, and the request's recorded `userId` is `'u_bot'`.
  - `a key can't manage keys`: `api-key/create` with `Authorization: Bearer <key>` gives 401.
  - `listKeys and deleteKey see and remove only the bot's keys`.
  - `an expired key is refused`: after `state.expireKeys()`, a REST call with it gives 401.
- [ ] **Step 2: Run** `node --test test/kaneo-auth.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement the fake's identity model, then the module.** The module uses plain `fetch` with a 30 s timeout, `Authorization: Bearer <session token>`, and no throttle. It makes at most a handful of calls per use.
- [ ] **Step 4: Run** `node --test test/kaneo-auth.test.mjs test/board.test.mjs test/kaneo.test.mjs`. Expected: PASS, and the existing fake users are unchanged.
- [ ] **Step 5: Commit** `add a kaneo auth module and identities in the fake kaneo`

### Task 3: Workspace roles, members and the rights check

**Files:**
- Modify: `test/helpers/fake-kaneo.mjs`
- Create: `lib/rights.mjs`
- Test: `test/rights.test.mjs`

**Interfaces:**
- **Fake:**
  - `state.members` `[{ workspaceId, userId, role }]`, seeded with `{ ws1, u_owner, 'owner' }`
  - `state.roles` `[{ workspaceId, role, permission }]`
  - `state.setRole(workspaceId, role, permission)` and `state.addMember(workspaceId, userId, role)`
  - `POST /api/auth/organization/has-permission` `{ organizationId, permissions }` returns `{ success }`: true when every asked right is in the caller's role in that workspace. The owner holds every right. A non-member gets `success: false`.
  - REST routes for card delete (`DELETE task`) and project update (`PUT project`) return 403 `MISSING_PERMISSION` for a caller whose role lacks the right. Only those two are enforced; enough to prove the role is respected.
- **Module (Produces)**, `lib/rights.mjs`:
  - `BOT_ROLE = 'ai-snr-dev'`
  - `BOT_RIGHTS` (as in Global Constraints)
  - `ALL_RIGHTS` (Kaneo's full statement)
  - `export async function checkRights(client, workspaceId): Promise<{ ok: true } | { ok: false, extra: string[], missing: string[] }>`, with rights named `resource:action`. It asks once with all of `BOT_RIGHTS` (if that fails, it asks each one to name what's missing), and once per right in `ALL_RIGHTS` minus `BOT_RIGHTS`.

- [ ] **Step 1: Write the failing tests** in `test/rights.test.mjs`, each using a bot key from Task 2's `withSession`:
  - `the exact role passes`.
  - `an extra right is named`: the role plus `task:delete` gives `{ ok: false, extra: ['task:delete'], missing: [] }`.
  - `a missing right is named`: the role without `task:assign` gives `missing: ['task:assign']`.
  - `a non-member is refused with every bot right missing`.
  - `the owner's login is refused`: `checkRights` with the owner's token lists extra rights.
- [ ] **Step 2: Run** `node --test test/rights.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement the fake's members and roles, then `checkRights`.**
- [ ] **Step 4: Run** `node --test test/rights.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `add the ai-snr-dev rights check`

### Task 4: Setup creates the role and invites the bot

**Files:**
- Modify: `lib/board.mjs` (`linkProject`, `createProject`), `bin/temper-board` (`project-link`, `project-create` pass `bot`), `commands/setup.md` (pass 4), `test/helpers/fake-kaneo.mjs`
- Test: `test/board.test.mjs`, `test/skills-text.test.mjs`

**Interfaces:**
- **Fake:**
  - `POST /api/auth/organization/create-role` `{ organizationId, role, permission }`: the owner only, otherwise 403.
  - `GET /api/auth/organization/list-members?organizationId=` returns `{ members: [{ userId, role, user: { email } }] }`.
  - `POST /api/auth/organization/invite-member` `{ organizationId, email, role }` returns `{ id }`; `state.invitations`.
  - `GET /api/auth/organization/list-user-invitations`: session only, the caller's own pending ones.
  - `POST /api/auth/organization/accept-invitation` `{ invitationId }`: session only. It adds the member with the invite's role.
- **Produces:**
  - `export async function addBot(client, workspaceId, email): Promise<{ roleCreated: boolean, invited: boolean }>` in `lib/board.mjs`. It creates `ai-snr-dev` with `BOT_RIGHTS` when missing, and invites `email` with that role unless the email is already a member or has a pending invite.
  - `linkProject` and `createProject` take `bot` (an email) in their args, call `addBot` when given, and return `{ ...existing, bot: { roleCreated, invited } }`.
  - `temper-board` fills `args.bot` from `readBotEmail()` when absent.

- [ ] **Step 1: Write the failing tests:**
  - In `test/board.test.mjs`:
    - `project-link creates the ai-snr-dev role with exactly the bot rights and invites the bot email`
    - `project-link run again creates and invites nothing`
    - `project-link skips the invite when the bot is already a member`
    - `project-link with no bot email changes no role or member`
  - In `test/skills-text.test.mjs`: `setup asks for the bot email once and saves it as bot= in the key file`. It asserts that `commands/setup.md` contains `bot=`, `ai-snr-dev` and `AI Snr Dev`.
- [ ] **Step 2: Run** `node --test test/board.test.mjs test/skills-text.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `addBot` and the args. In `commands/setup.md` pass 4, add a step before linking: if `readBotEmail` finds no `bot=` line, ask once for AI Snr Dev's email and append `bot=<email>` to `~/.config/temper/kaneo` (an email, not a secret). Then report `bot.roleCreated` and `bot.invited`, and say the account itself is created by hand once in Kaneo's admin panel, with its email marked verified.
- [ ] **Step 4: Run** `node --test test/board.test.mjs test/skills-text.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `create the ai-snr-dev role and invite the bot when setup links a board`

### Task 5: Card settings deny the bot file

**Files:**
- Modify: `lib/settings.mjs` (`buildSettings`, `writeSessionSettings` take `botFile`), `lib/safety-net.mjs` (`writeSafetyNetConfig` takes `botFile`), and the callers in `lib/watch.mjs` (pass `botFilePath(o.home)`)
- Test: `test/settings.test.mjs`, `test/safety-net.test.mjs`

**Interfaces:**
- Consumes `botFilePath` (Task 1).
- Produces: `permissions.deny` includes `Read(/<botFile>)`, and Safety Net `deny_paths` includes `botFile`. The key folder and transcripts sit under the state dir, which is already denied.

- [ ] **Step 1: Write the failing tests:** `card settings deny reading the bot login file` (settings) and `Safety Net denies the bot login file` (safety-net).
- [ ] **Step 2: Run** `node --test test/settings.test.mjs test/safety-net.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node --test test/settings.test.mjs test/safety-net.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `deny card sessions the bot login file`

### Task 6: The watcher signs in as AI Snr Dev

**Files:**
- Create: `lib/keys.mjs`
- Modify: `lib/watch.mjs` (`resolveOptions`, `memoOf`, `openBoards`, `writeStatus`, `runCycle`, `runWatcher`), `lib/service.mjs` (`status`), `test/watch.test.mjs` (`setup`), `test/helpers/board-fixture.mjs` if it builds clients
- Test: `test/watch.test.mjs`, `test/temper-watch.test.mjs`

**Interfaces:**
- Consumes: `readBotLogin`, `botFilePath` (Task 1); `withSession`, `BotLoginError` (Task 2); `checkRights`, `BOT_ROLE` (Task 3).
- Produces, in `lib/keys.mjs`:
  - `export function keyManager({ login, now, post, secrets, keysDir, board })`. `board` is `(projectId) => board` for card records. It returns:
    - `start(): Promise<{ user }>`: sign in; accept `ai-snr-dev` invites (posting `watch: joined workspace <id> as ai-snr-dev` for each); delete every `temper …` key; delete every file in `keysDir`; create the watcher key `temper watcher <ISO>`; post `watch: acting as AI Snr Dev (ai-snr-dev@gatebolt.com)` and the key line
    - `client(): KaneoClient` (a `createClient` on the current watcher key)
    - `botUser(): { id, name, email }`
    - `maybeSwapWatcherKey(): Promise<void>`
    - `stop(): Promise<void>`: delete the watcher key
  - Every key and the password are pushed to `secrets` on creation.
  - Key lines in events.log look like: `watch: key — created temper watcher <ISO> (id <id>, starts <start>), expires <ISO>`, and likewise `swapped` and `deleted`.
- The memo gains `keys` (the manager), `rights` (a Map from workspaceId to its result) and `skipped` (a Map from projectId to its reason).
- `resolveOptions` no longer reads the user's key file. `o.kaneo = { url: login.url }`, `o.client = m.keys.client()`, and `opts.client` is ignored.
- Rights: `openBoards` runs `checkRights` once per workspace in the memo, again at startup and when a board's workspace is first seen. A failed board is skipped, with the post `watch: skipped — <name>: AI Snr Dev has extra right task:delete` (or `is missing right …`, or `isn't a member: run /temper:setup`). A 403 on a board during a cycle marks its workspace for a re-check and skips that board this cycle.
- `status.json` gains `actingAs` and `skipped: [{ name, reason }]`. `service.status()` prints `acting as: <name> (<email>)` and `skipped: …`.
- `runWatcher` refusals post `watch: refused — <message>`, wait `o.limits.refusalWaitMs`, then throw. A `BotLoginError` or `KeyFileError` from `readBotLogin` counts.

- [ ] **Step 1: Rework the test `setup()`.**
  - Write `~/.config/temper/kaneo-bot` (`url`, the bot email, the bot password, mode 0600).
  - Make the bot a member of `ws1` with role `ai-snr-dev` = `BOT_RIGHTS`.
  - Drop `client` from `opts` (keep the test's owner `client` for the test's own board reads and writes).
  - Add `limits.refusalWaitMs: 5`.
- [ ] **Step 2: Write the failing tests** in `test/watch.test.mjs`:
  - `the watcher acts as AI Snr Dev: every request after start is made with a bot key`: every `fake.requests` entry from the cycle has `userId === 'u_bot'`, and none uses the owner token.
  - `the first events-log lines say acting as AI Snr Dev and log the watcher key, never the key itself`.
  - `a missing, too-open or incomplete kaneo-bot file refuses to start, waits, and never uses the user's key`: three cases. `runWatcher` rejects, `events()` contains `watch: refused`, and no request carries the owner token.
  - `a wrong bot password refuses to start`.
  - `ai-snr-dev invites are accepted at start; an invite with another role is not`.
  - `leftover keys and key files are deleted at startup`: pre-create two `temper …` keys plus one `other` key, and a file in `keys/`. After start, only `other` and the new watcher key remain, and `keys/` is empty.
  - `a board where the bot has an extra right is skipped and named; the other board builds`: give the bot `task:delete` on a second workspace `ws2` that holds APP.
  - `a board where the bot is missing a right is skipped and named`.
  - `a board whose workspace the bot isn't in is skipped with "run /temper:setup"`.
  - `a skipped board builds once its role is fixed, without a restart`.
  - `a 403 from Kaneo on one board skips it for the cycle; the other board builds`.
  - `the watcher key is deleted when runWatcher stops`.
  - `the watcher swaps its own key after 22 hours of fake time`: advance the clock with `advanceClock`. There's a new key with a different id, the old id is gone from `state.keys`, and the events log has `swapped`.
  - In `test/temper-watch.test.mjs`: `status prints acting as and skipped boards`.
- [ ] **Step 3: Run** `node --test test/watch.test.mjs test/temper-watch.test.mjs`. Expected: the new tests FAIL.
- [ ] **Step 4: Implement `lib/keys.mjs` and the watcher wiring.** Fix existing tests that asserted the user's key reached the watcher or that token-in-env behaviour: those behaviours are replaced. Update `'the token never appears in events.log, …'` so it checks every bot key and the bot password.
- [ ] **Step 5: Run** `node --test test/watch.test.mjs test/temper-watch.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit** `run the watcher as ai snr dev with its own rotating key and a rights check`

### Task 7: One key per card session

**Files:**
- Modify: `lib/keys.mjs`, `lib/watch.mjs` (`startCard`, `runCard`, `supervise`)
- Test: `test/watch.test.mjs`

**Interfaces:**
- Consumes: Task 6's `keyManager`.
- Produces:
  - on `keyManager`, `sessionKey({ ticket, sessionId, projectId }): Promise<{ file, record }>`. It creates `temper <TICKET> <sessionId>`, writes `keys/<sessionId>` (0600, `url=`/`key=`) and returns its record `{ name, id, start, createdAt, expiresAt }`.
  - `maybeSwapSessionKey(sessionId): Promise<record|null>`: past 22 h it creates the new key, rewrites the file, deletes the old key and posts a card comment `🔧 temper: Key swapped — <old name> (<old id>, starts <old start>) → <new id>, starts <new start>`.
  - `endSession(sessionId): Promise<record[]>` deletes the key and the file and returns every record the session used.
  - The session id is `crypto.randomUUID()`, passed to `claude` as `--session-id <uuid>` after `-p <prompt>`.
  - The session env gains `TEMPER_KANEO_KEY_FILE` and `TEMPER_SESSION_ID`. It keeps no `TEMPER_KANEO_TOKEN`.
  - `supervise` calls `maybeSwapSessionKey` and `maybeSwapWatcherKey` each tick. `runCard` calls `endSession` in its `finally`, including after a crash or a stop.

- [ ] **Step 1: Write the failing tests:**
  - `each session gets its own key, named temper <ticket> <session id>, and its board moves are made with it`: the `card-move` request from fake claude has `userId === 'u_bot'` and a key id other than the watcher's.
  - `the session's argv carries --session-id <uuid> and its env names the key file, never a key`.
  - `the session key and its file are gone after the session, after a crash, and after a stall stop`.
  - `two sessions of one card use two different keys`.
  - `a session past 22 hours of fake time gets a new key in the same file without being stopped`: script `advanceClock 22h` and then a `card-move`. The move works, the comment `Key swapped` exists, and the old key is gone.
  - `a key swap uses the watcher's clock`: the fake's `expiresAt` is set far in the future and there's still a swap at 22 h.
  - Rework `a card session's temper-board reads the key file` into `a card session's temper-board reads its session key file`.
- [ ] **Step 2: Run** `node --test test/watch.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node --test test/watch.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `give every card session its own short-lived kaneo key`

### Task 8: Assignee hand-off

**Files:**
- Modify: `lib/board.mjs` (`assign`, `history`), `lib/watch.mjs` (claim in `runCard`, `block`), `lib/upkeep.mjs` (the move to In Review), `test/helpers/fake-kaneo.mjs` (`PUT task/assignee/:id`, `GET activity/:taskId`, `assigneeId` on tasks)
- Test: `test/watch.test.mjs`, `test/board.test.mjs`

**Interfaces:**
- Produces, on the board from `createBoard`:
  - `assign(ref, userId|null): Promise<void>` (`PUT /task/assignee/{id}` `{ userId }`)
  - `history(ref): Promise<Array<{ type, userId, eventData, createdAt }>>` (`GET /activity/{id}`)
  - `export async function workspaceOwner(client, workspaceId): Promise<string|null>` (`list-members`, role `owner`)
  - `export function whoSaidGo(history, { readySlug, botId }): string|null`: the latest `status_changed` to `readySlug` whose `userId !== botId`, else the `created`/`create` event's `userId` if it isn't the bot, else null
- For a project card, the person who said go is taken from the Initiative's history (its move to Ready from the user's `go`). Use `whoSaidGo` on the card first, then the Initiative.
- The watcher assigns the bot on claim, and hands back (`whoSaidGo` ?? `workspaceOwner`) on every move to Blocked (`block`) and to In Review (upkeep). Upkeep receives a `handBack(card)` function in its options.

- [ ] **Step 1: Write the failing tests:**
  - `whoSaidGo picks the last non-bot move to Ready, else the creator, else null` (board, pure).
  - `a claimed card is assigned to AI Snr Dev`.
  - `a card sent to Blocked is handed to whoever moved it to Ready`: the test's owner client moves it to Ready as user `u_owner`, and a second user `u_alice` created it. Expect `u_owner`.
  - `a card nobody moved to Ready goes to its creator, else the workspace owner`.
  - `a card moving to In Review is handed back the same way`.
  - `a project card goes back to whoever said go on the project`.
- [ ] **Step 2: Run** `node --test test/watch.test.mjs test/board.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node --test test/watch.test.mjs test/board.test.mjs test/upkeep.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `assign cards to ai snr dev while building and hand them back after`

### Task 9: The session comment

**Files:**
- Create: `lib/session-comment.mjs`
- Modify: `lib/watch.mjs` (`runCard` replaces the one-line comment; `startCard` records `run.startHead` and the last `check: verdict — …` line as `run.verdictLine`)
- Test: `test/session-comment.test.mjs`, `test/watch.test.mjs`

**Interfaces:**
- Consumes: Task 7's records (`endSession`).
- Produces: `export function sessionComment({ sessionId, outcome, ms, costUsd, fixRound, fixRounds, commits, files, verdictLine, keys, transcript }): string`.
  - `commits` is `[{ sha, title }]` (short sha).
  - `files` is `string[]`.
  - `transcript` is `{ links: [{ name, url }] } | { note: string }`.
  - `outcome` is one of `ready to land`, `Done`, `Blocked — <why>`, `stalled`, `over budget`, `crashed — <exit>`.
- Layout, one item per line:

  ```
  Session <id> — <outcome>
  Time <N> min · cost $<x.xx> · fix round <n> of <max>
  Commits: <sha> <title> (each on its own line, or "none")
  Files changed: <count>: <first 20 names, comma-separated>[ and <k> more]
  Check: <verdict text or "not run">
  Keys: <name> (id <id>, starts <start>) <created> → <deleted>
  Transcript: <links or note>
  ```
- The watcher gets commits and files with `git log --format=%h%x00%s <startHead>..<endHead>` and `git diff --name-only <startHead> <endHead>` in the clone, through `safeGit`. With no start head, the range starts at the branch's merge base with its base.

- [ ] **Step 1: Write the failing tests:**
  - In `test/session-comment.test.mjs`:
    - `lists every field`
    - `cuts the file list at 20 and says how many more`
    - `says none for no commits and not run for no check`
  - In `test/watch.test.mjs`:
    - `each session leaves one session comment with its commits, files, check, fix round and keys`: fake claude makes `{worktree}`, `{commit:'feat: one'}`, emits `check: verdict — clean`, then labels ready-to-land.
    - `a crashed session still gets its session comment`
    - `the old Duration/tokens comment is gone`
- [ ] **Step 2: Run** `node --test test/session-comment.test.mjs test/watch.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node --test test/session-comment.test.mjs test/watch.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `post one full comment per card session`

### Task 10: Transcripts kept and uploaded

**Files:**
- Create: `lib/transcripts.mjs`
- Modify: `lib/board.mjs` (`upload`), `lib/watch.mjs` (`runCard` before the session comment), `test/helpers/fake-kaneo.mjs` (`POST task/image-upload/:id` returns `{ uploadUrl, key }`, a `PUT` to `uploadUrl` stores the bytes, `POST task/image-upload/:id/finalize` `{ key }` returns `{ url }`; size over `state.uploadLimit` gives 400), `test/helpers/fake-claude.mjs` (writes a transcript at `$HOME/.claude/projects/<encoded cwd>/<session id>.jsonl`, or with `{transcript: text}` writes that text)
- Test: `test/transcripts.test.mjs`, `test/watch.test.mjs`

**Interfaces:**
- Produces:
  - `export function findTranscript(home, sessionId): string|null`: looks in `$CLAUDE_CONFIG_DIR` or `~/.claude` under `projects/*/<sessionId>.jsonl`.
  - `export function keepTranscript({ from, stateDir, ticket, sessionId }): string`: copies the file to `transcripts/<TICKET>/<sessionId>.jsonl` and returns the path.
  - `export function uploadParts({ file, secrets, limit = 10 * 1024 * 1024 }): Array<{ name, bytes }>`: reads, `redact(text, secrets)` with the `[redacted]` marker, gzips, and splits into `limit - 64 KiB` chunks. One part is named `<id>.jsonl.gz`; several are `<id>.jsonl.part<n>of<m>.gz`.
  - On the board, `upload(ref, { name, bytes }): Promise<{ url }>`.
- `events.mjs`'s `redact` uses `***`. Here, pass a replacement of `[redacted]`, adding an optional third parameter to `redact` that defaults to `***`.
- The upload limit is in `watch.json` as `uploadLimitBytes` (default 10 MiB).
- A failure or a missing transcript is posted in the comment as `Transcript: not uploaded — <reason>; kept on the VM at <path>`, or `Transcript: none found`.

- [ ] **Step 1: Write the failing tests:**
  - In `test/transcripts.test.mjs`:
    - `uploadParts redacts every known secret as [redacted] and gzips`
    - `a file over the limit is split into numbered parts that join back to the gzip`: `Buffer.concat(parts)` gunzips to the redacted text
    - `findTranscript finds the session's file and returns null when there is none`
  - In `test/watch.test.mjs`:
    - `a session's transcript is kept on the VM and linked from its comment`
    - `a large transcript is uploaded in parts`: set `state.uploadLimit` small and `uploadLimitBytes` to match
    - `a failed upload is noted and the card still lands`
    - `a missing transcript is noted in the session comment`
    - `no uploaded transcript contains a key, the bot password or the GitHub token`
- [ ] **Step 2: Run** `node --test test/transcripts.test.mjs test/watch.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node --test test/transcripts.test.mjs test/watch.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `keep each session's transcript and upload it to its card`

### Task 11: The commit-msg hook

**Files:**
- Create: `bin/temper-commit-msg`, `lib/conventional.mjs`
- Modify: `lib/watch.mjs` (`writeCardGitConfig` adds `[core]\n\thooksPath = <share>/hooks`; the watcher writes `<share>/hooks/commit-msg` as a `/bin/sh` wrapper that execs Node on `bin/temper-commit-msg`, beside the wrappers in `wrapperDir`'s parent)
- Test: `test/conventional.test.mjs`, `test/watch.test.mjs`

**Interfaces:**
- Produces, in `lib/conventional.mjs`:
  - `TYPES` (the valid type list)
  - `export function scopeTitle(title, ticket): { ok: true, title } | { ok: false, reason }`. It parses `^(\w+)(\([^)]*\))?(!)?: (.+)$`, requires the type in `TYPES`, and sets the scope to `ticket`, keeping `!`.
  - `export function withTrailers(message, { card, sessions }): string`. It adds or merges `Temper-Card: <card>` and `Temper-Sessions: <a>, <b>`, with no duplicate ids.
  - `export function cardType(card): string` (the map in Global Constraints)
  - `export function prTitle(card): string` gives `<type>(<ticket>): <title>`, lower-casing the first letter of the title unless it's an acronym (two capitals).
- The hook reads `TEMPER_CARD` and `TEMPER_SESSION_ID` from the env, rewrites the message file, and exits 1 with `temper: commit title must be "<type>: <what>" with type one of …` on a bad title. It leaves a message starting with `Merge ` alone, and passes untouched when `TEMPER_CARD` is unset.

- [ ] **Step 1: Write the failing tests:**
  - In `test/conventional.test.mjs`, with real git in a hermetic repo where `core.hooksPath` points at a dir holding the wrapper:
    - `feat: add x becomes feat(KAN-1): add x with both trailers`
    - `a title with no valid type is refused and says the form`
    - `a title already scoped with the ticket is left as it is`
    - `a title with another scope gets the ticket as its scope`
    - `fix!: drop y keeps the bang`
    - `a second session's commit on the same card merges Temper-Sessions without duplicates`
    - `a Merge title is left alone`
    - `prTitle maps each card type`
  - In `test/watch.test.mjs`: `a card session's commits carry the conventional title and trailers`. Fake claude commits `feat: one` with hooks on: the fake's `commit` action must stop passing `--no-verify` and honour `core.hooksPath` from `GIT_CONFIG_GLOBAL`. Check its `ID` flags don't override it.
- [ ] **Step 2: Run** `node --test test/conventional.test.mjs test/watch.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node --test test/conventional.test.mjs test/watch.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `add a commit-msg hook giving card commits conventional titles and trailers`

### Task 12: The watcher's own commits and PR titles

**Files:**
- Modify: `lib/land.mjs` (`squash`, ticket `openPr`, `openProjectPr`), `lib/upkeep.mjs` (`mergeMain`'s merge commit), `lib/watch.mjs` (pass the card's session ids from card state: `state.sessions`, appended in Task 7's `runCard`)
- Test: `test/land.test.mjs`, `test/upkeep.test.mjs`, `test/watch.test.mjs`

**Interfaces:**
- Consumes: `prTitle`, `withTrailers`, `cardType` (Task 11). Card state gains `sessions: string[]`.
- Produces:
  - **Squash title:** `${cardType(card)}(${ticket}): ${title}`. The body keeps the review summary, then trailers `Temper-Card`, `Temper-Sessions` (all of the card's sessions) and the existing `Temper-Branch-Tip`. `cardMerges` still finds it by `Temper-Card`.
  - **Ticket PR:** title `prTitle(card)`. The body ends with the two trailer lines.
  - **Project PR:** `feat(<Initiative ticket>): <title>`, and its body ends with `Temper-Card: <Initiative ticket>`.
  - **Upkeep merge commit:** `chore(<ticket>): merge main` plus the trailers (`git merge --no-edit -m`).

- [ ] **Step 1: Write the failing tests:**
  - `a project card's squash commit is conventional and lists every session` (land)
  - `a ticket PR is titled feat(KAN-1): … and its body ends with the trailers` (land or watch)
  - `a bug card's PR is a fix` (land or watch)
  - `the project PR is feat(<initiative>): …` (land or watch)
  - `main merged into a PR branch is chore(<ticket>): merge main with trailers` (upkeep)
  - Replace old assertions on `<title> (<ticket>)`.
- [ ] **Step 2: Run** `node --test test/land.test.mjs test/upkeep.test.mjs test/watch.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node --test test/land.test.mjs test/upkeep.test.mjs test/watch.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `give the watcher's own commits and prs conventional titles and trailers`

### Task 13: Docs and version

**Files:**
- Modify: `README.md` ("The key file", "Before you run the watcher", "`temper-watch`", "The GitHub flow", "Guardrails", and the `temper-watch` workflow section), `.claude-plugin/plugin.json` (0.15.0), `commands/setup.md` (only if Task 4 left a gap)
- Test: `test/skills-text.test.mjs`, `test/version-manager.test.mjs` (if it pins the version)

**Interfaces:** none.

- [ ] **Step 1: Write the failing text tests** in `test/skills-text.test.mjs`:
  - `README explains AI Snr Dev, the kaneo-bot file and the one step done by hand`: asserts `kaneo-bot`, `ai-snr-dev`, `AI Snr Dev` and `marked verified` in README
  - `README names conventional titles with the ticket as scope and the trailers`: `feat(`, `Temper-Card` and `Temper-Sessions`
- [ ] **Step 2: Run** `node --test test/skills-text.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Write the README sections:**
  - creating AI Snr Dev by hand and verifying its email
  - the bot file and its hidden-prompt creation command
  - what setup does with the role and the invite
  - acting as, skipped boards, key records, the session comment and transcripts
  - commit and PR titles

  Bump the version.
- [ ] **Step 4: Run** `node --test test/skills-text.test.mjs` and `claude plugin validate .`. Expected: PASS.
- [ ] **Step 5: Commit** `document ai snr dev and bump to 0.15.0`
