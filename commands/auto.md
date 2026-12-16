---
description: "Grill an ask onto a Kaneo kanban board, then let a loop build the cards unattended in plain git: nothing calls GitHub, and results land on a local bare repo."
argument-hint: "[ask]"
---

# temper auto

The ask: $ARGUMENTS

This command grills the ask onto a Kaneo board, then starts a loop that builds the
cards with nobody at the keyboard. It runs in plain-git mode: `main` lives in a
local bare repo, and nothing here ever calls GitHub. It wraps temper's skills and
never changes them.

Card sessions run unsandboxed, with the user's own rights, so `/temper:auto` runs
only on Linux, on a dedicated VM: it refuses macOS.

Load `temper:progress` before the first step. Every line this session posts uses
its shape.

This command runs these executables from this plugin, on PATH while it is enabled:

- `temper-preflight`: checks the platform, Node and the Kaneo credentials before anything else;
- `temper-board`: the only code that talks to Kaneo;
- `temper-repo`: the only code that sets up or pushes to the bare repo;
- `temper-loop`: the loop itself, which runs `temper-gates` when it lands a card.

If one isn't found, call it by its full path under this plugin's `bin/`. Besides
these it runs `git`, `tail` (to follow the event log) and `command -v claude`.

## 0. Startup

Run `temper-preflight platform`, then `temper-preflight node`, then
`temper-preflight creds`. If any fails, show its message and stop.

The Kaneo URL and API token reach this session, and everything it starts, only by
inheritance: the user exports `TEMPER_KANEO_URL` and `TEMPER_KANEO_TOKEN` in the
shell that starts `claude`. Never ask for either in chat, never write either into
a command, and never write them to a file, a card, a comment or a log. When
`creds` says they're missing, show the user how to set them, then stop:

```
read -rs TEMPER_KANEO_TOKEN && export TEMPER_KANEO_TOKEN TEMPER_KANEO_URL=https://kaneo.example.com
claude
```

`read -rs` takes the token at a hidden prompt, so it never shows on screen or in
the shell's history. When `creds` prints an HTTP status instead, the URL or the
token is wrong: say which status, and stop.

Every `temper-board` and `temper-loop` call runs bare and
inherits both:

```
temper-board <verb> …
```

Every verb takes `--workspace <id>` and/or `--project <id>` where it needs them,
and its arguments as one `--json '<args>'`. The full form:

```
temper-board card-move --project <id> --json '{"ref":"#12","column":"Ready"}'
```

A card `ref` is its number (`#12`) or its id. Every verb prints JSON. Examples
below show only the verb and its flags.

When `.claude/temper.md` has a `Board:` line, its project names the workspace:
don't ask for one. Pass `--project <id>` from that line on every verb, the
workspace verbs (`projects`, `project-find-by-repo`, `project-find-grilling`)
included, and leave `--workspace` out; they use the project's own.

With no `Board:` line, run `temper-board workspaces`. The API token belongs to the
user's account, not to one workspace, so it sees every workspace the user is in.
With exactly one, use it. With more than one, always ask which to use, listing
them by name, and never pick one yourself; ask once per session. Pass it as
`--workspace <id>` on the verbs that need it.

Done when every preflight check passed, and the `Board:` line named the project
or `workspaces` answered.

## 1. With no argument: resume

A resume runs from the **loop folder**: the new app's clone, the separate loop
clone when the user's folder kept its own remote, or the user's folder itself
otherwise.

With no ask given, run both of these:

- `project-find-by-repo`, with `originPath` taken from the `Origin:` line of
  `.claude/temper.md`, `remoteUrl` from the folder's git remote, and `loopFolder`
  the folder's absolute path, when there are any;
- `project-find-grilling`.

If a project found has a `Loop:` line naming another folder than this one, say so:
the loop resumes there, so ask the user to run `/temper:auto` in that folder, and
stop. Otherwise offer the unfinished Initiatives: those in Grilling, and those
whose tree isn't all Done. List them with `cards`, and let the user pick one.

- A grill in progress goes back to section 2, step 3. One still in Grilling with
  cards of its tree already in Ready had its "go" cut short: run `go` again
  (section 3), then go to section 4.
- A built tree goes to section 4.

Done when the user has picked an Initiative, or none is unfinished and you've said so.

## 2. With an ask: the grill

1. Read the `Board:` line of `.claude/temper.md`, if the folder has one, and use
   that project. With no `Board:` line, run `project-find-by-repo` first, with
   `remoteUrl` set to the folder's remote URL when it has one, or `loopFolder` set
   to this folder's absolute path when it has none.
   - **A match with a `Loop:` line naming another folder:** the folder is already
     attached and its loop runs elsewhere. Tell the user so, and to run
     `/temper:auto "<ask>"` from that `Loop:` folder, then stop.
   - **A match with no `Loop:` line, or one naming this folder:** it was linked or
     created here before a "go". Reuse that project without asking again whether to
     use an existing project or a new one. If `cards` shows an Initiative of it
     still in Grilling, ask whether to resume that grill (step 3, with its record)
     or start a new Initiative for this ask (step 2). Otherwise go to step 2.
   - **No match:** before the grill, run
     `projects --workspace <id> --json '{"repoUrl":"<remote url>"}'` (or
     `'{"loopFolder":"<this folder>"}'` with no remote). Show the projects in the
     workspace by name and key. A project whose `attached` is not null belongs to
     another repo: list it as attached, with its lines (the path or URL), and say it
     can't be chosen. Then ask once: *Use an existing project or create a new one?*
   - **Existing project:** the user names one that isn't attached. Run
     `project-link --project <id> --json '{"repoUrl":"<remote url>"}'` when the folder
     has a remote, or `'{"loopFolder":"<this folder's absolute path>"}'` when it has
     none. It adds only the temper columns the project lacks, after its own, and the
     type labels and `Paused` the workspace lacks. It never renames, reorders or
     deletes a column, and never touches a card. It puts the line in the project's
     description and keeps the rest. Tell the user which columns and labels it
     added (`addedColumns`, `addedLabels`; say so when none were). If it refuses
     because another repo is attached to the project, show its message and ask
     again. The project's own cards stay where they are: the loop builds only
     cards that carry a `type:` label and sit in a temper column. Grill in that
     project.
   - **New project:** ask for the project's key, recommending one: 2 to 6 letters,
     such as `LINK`. It is the slug, and every ticket is the key and a number
     (`LINK-12`), so a key is letters and digits in runs joined by single dashes
     (`APP2`, `LINK-SHORTENER`); `project-create` refuses anything else, and
     `project-link` refuses a project whose key is anything else. Then:
     - `project-create --workspace <id> --json '{"name":"<working name>","slug":"<key, lowercase>","repoUrl":"<remote url, when the folder has one>"}'`
     - `columns-ensure --project <id>`

   Either way, linking or creating the project doesn't touch the repo: the
   `Board:` and `Origin:` lines are committed at the "go" (section 3), always, by
   `temper-repo` with the rest of the setup. With the folder's own remote, they
   arrive with `git pull temper <default>`. Say so when the project is linked or
   created.
2. Create the Initiative in Grilling, with its ask recorded:
   `card-create --project <id> --json '{"type":"initiative","title":"…","description":"<ask>","column":"Grilling"}'`.
3. Grill the ask, one question per message. Don't load
   `mattpocock-skills:grilling`: it asks every open question at once, in rounds.
   Keep the open questions to yourself: every decision the cards need whose own
   prerequisites are settled. Ask the one whose answer settles the most, in this
   shape, and nothing else in the message:

   ```
   ❓ **<title>**: <the question, with its options when it has them>

   ➡️ <your recommended answer, and why, in one line>
   ```

   Word it so "yes" accepts your recommendation. Wait for the reply before
   choosing the next question. Never list or number the questions still to come,
   and never put two in one message, however short. A fact you can find yourself,
   in the repo or a library's docs, you find instead of asking. When the user
   answers several questions in one reply, that is a one-off: take every answer,
   and go on asking one question at a time. Never save a preference to memory
   from a single reply: one question at a time stays the default.
4. After each answer, update the Initiative's grill record
   (`card-update --project <id> --json '{"ref":"#1","description":"<grill record>"}'`),
   and create or update the draft cards in Backlog
   (`card-create … '{"type":"story","title":"…","description":"…","column":"Backlog","parent":"#2"}'`). Fill each card's contents for its type:
   - **Initiative:** ask, grill record, scope, out-of-scope, wrap-up.
   - **Epic:** goal, scope, Constraints, child stories, integration and live-test results.
   - **Story:** user-story line, acceptance criteria, Out of scope, Constraints, task
     checklist, blocked by / blocks, Decisions, activity log, branch name, and review record.
   - **Spike:** question, investigation, decision, affected cards.
   - **Bug:** repro, expected vs actual, Out of scope, Constraints, root cause,
     regression-test link.
   - **Chore:** scope, Out of scope, Constraints, task checklist, Decisions, review record.

   Constraints are the grill decisions that bind the card, each with its reason,
   copied word for word from the Initiative's grill record. Out of scope says what
   the card must not add.
   Every card carries exactly one type label, which `card-create` attaches from
   its `type`: `type:initiative`, `type:epic`, `type:story`, `type:bug`,
   `type:spike`, `type:chore` or `type:improvement`.
5. Link the tree as you build it. Parent to child is a `subtask` link: Initiative
   to Epic, Epic to Story, Bug, Chore, Spike or Improvement. Passing `parent` to
   `card-create` makes it; `card-link --project <id> --json '{"source":"#2","target":"#5","type":"subtask"}'`
   makes it later. A dependency is a `blocks` link from the blocker to the blocked
   card, the same way (`"type":"blocks"`). The Foundations epic blocks every
   feature epic, and a card waits on every blocker of its epic as well as its own.
   A card sits only in Backlog until the "go".
6. Size each story against about 400 hand-written lines, with a hard ceiling of
   2,000. A call that is hard to undo becomes a Spike, decided before the cards
   that depend on it.
7. For every ask, a new app or an existing repo, the grill settles and records one
   decision first: whether the app runs a service (a server, API or UI reached
   over the network) or needs one to run against (a database, queue or cache). If
   it does either, the compose text below applies. If it does neither, it
   records it in the grill record as `No Docker: <reason>`, the exact form copied
   onto cards, and `No Docker: <reason>` is a Constraint on every card, the gates Chore adds no
   compose file and no `e2e` service, and the `Gates:` line runs the integration
   and e2e tests directly.

   For a new app, the first epic is Foundations, and its first card is the gates
   Chore. It brings the repo's `Gates:` line up to standard: the install step
   first (such as `npm ci`), then build, lint, typecheck, committed test layers
   (against `docker compose` when the app runs a service or needs one), and
   coverage. The gates run in a fresh clone of the branch, both in the card and at
   landing, so a line that relies on something installed or built by hand fails.

   When the app runs a service or needs one, it needs a working `docker compose`
   setup. In that case, the Chore adds an `e2e` service to the compose file that
   runs the committed integration and e2e tests against the app by its compose
   service name (`http://app:<port>`), on the compose network. In that case, the
   `Gates:` line runs those tests with `docker compose run --rm e2e`, never
   against the host's `localhost`, so no stack needs a host port: two never clash
   over one, and parallel runs will rely on that.

   Any card whose work changes `.claude/temper.md` says in its body that the
   `Gates:` line separates commands with `; ` (a semicolon and a space), never
   commas or `&&`, as in `- Gates: npm ci; npm run build; npm test`: temper splits
   the line on exactly that.

   The grill can rule out any other temper standard the same way, as a Constraint
   with its reason. Test-first and the 90% changed-line coverage are never ruled out.

Done when the user has no more answers and the tree sits in Backlog.

## 3. The "go"

Show the tree and the setup proposal.

- **Already attached:** the folder's `.claude/temper.md` has both a `Board:` and an
  `Origin:` line, from an earlier ask. Reuse that project, its bare repo and its
  loop folder (the project's `Loop:` line, which `project-find-by-repo` returns):
  there is nothing to set up, so skip `new-app` and `attach` below.
- **New app:** the name; the stack and why; the bare repo (default
  `~/git/<app>.git`); the clone (default `~/Developer/<app>`).
- **Existing repo with a remote:** the bare repo (default `~/git/<repo>.git`); the
  separate loop clone, shown explicitly (default `~/Developer/<repo>-temper`,
  changeable); and a note that the folder's remotes stay untouched and results
  arrive with `git pull temper <default>`.
- **Existing repo without a remote:** the bare repo (default `~/git/<repo>.git`),
  which becomes the folder's `origin`.

Ask once: *Go?* This is the last question of the run. From here on, a question
you'd have asked is a decision you make and record.

**New app:** run `temper-repo new-app --json '{"name":…,"barePath":…,"clonePath":…,"boardLine":"kaneo project <id>"}'`,
then `project-rename --project <id> --json '{"name":"<app>"}'`.

**Existing repo:** run `temper-repo attach --json '{"folder":…,"barePath":…,"loopClonePath":…,"boardLine":"kaneo project <id>"}'`,
leaving out `loopClonePath` for a repo without a remote.
Add the gates Chore first if the `Gates:` line falls short of the standard, and a
Docker Chore, only when the app runs a service or needs one and there is no
compose file, each with the Initiative as its `parent` (`"parent":"#1"`). Link each of them as a blocker of every
feature epic (`card-link`, `"type":"blocks"`, from the Chore to the epic), so no
feature card starts before they are Done. A repo with no `.claude/temper.md`, or
none with a `Gates:` line, gets `- Gates: none` and the other default fields, so the
gates Chore is always needed there. `attach` commits the `Board:` and `Origin:`
lines in the loop folder as `link the kaneo board` and pushes that commit to the
bare repo. Without a remote, the folder must be on its default branch, or `attach`
refuses before changing anything. With a remote, nothing is written into the
user's folder: tell the user the lines arrive with `git pull temper <default>`.

**Both:** record the bare repo and the loop folder on the project, so a later
resume can find them:
`project-set-origin --project <id> --json '{"originPath":"<bare path>","repoUrl":"<folder remote url, if any>","loopFolder":"<loop folder>"}'`.
Then run `go --project <id> --json '{"initiative":"#1"}'`, with the
Initiative's ref. It moves every Backlog card in the Initiative's tree to Ready,
and every card of temper's that blocks one there, then the Initiative to In
Progress, last. Only this Initiative's tree moves: in a
linked project, the cards that were there before stay where they are. If `go`
fails part way, run it again: it moves only what is left. Then run the loop
(section 4). The loop folder is the `loopFolder`
that `temper-repo` returned, always a clone whose `origin` is the bare repo.

Done when the repo is set up, the tree is Ready, and the Initiative is In Progress.

## 4. Run the loop

1. If `~/.claude/temper-auto/<project>/loop.pid` names a live process, a loop is
   already running: say so, skip the start below, and follow its event log
   (step 4) instead of starting a second one.
2. Find the `claude` binary: run `command -v claude` (or `type -P claude` in bash).
   It must print an absolute path to an executable file. If it prints nothing, or
   an alias, tell the user the loop needs `claude` itself on PATH, not only a shell
   alias, and stop.
3. Start the loop from the loop folder, with Bash `run_in_background: true`:

   ```
   cd <loop folder> && temper-loop --project <id> --loop-folder <dir> --origin <bare> --plugin-dir <this plugin's folder> --claude <absolute path of claude>
   ```

   Before each card, the loop writes that card's settings file, named by its
   ticket: `~/.claude/temper-auto/<project>/cards/<ticket>.settings.json`.

   The loop inherits the Kaneo URL and token from this session, and hands them
   to each card session through its environment. The card's commands don't get
   the token, only `temper-board` does, but a card that looks for it can find it:
   it is kept out of commands, files, logs and the board, not secret from a card. Card sessions run with
   `--plugin-dir` of this plugin. The loop writes its pid to
   `~/.claude/temper-auto/<project>/loop.pid`. Closing the terminal, or `/exit`,
   stops the loop. Choosing "Move to background and exit" keeps it running, by the
   user's choice. A later `/temper:auto` that finds `loop.pid` alive says so and
   follows its event log instead of starting a second loop.
4. Load Monitor and watch `tail -n 0 -F ~/.claude/temper-auto/<project>/events.log`.
   A watch ends after at most 30 minutes: re-arm it each time it ends.
5. Relay every line as it arrives, verbatim.
6. Tell the user:
   - **Pausing:** adding the `Paused` label to the Initiative makes the loop
     finish the current card, then pick up nothing until the label is removed. Closing the terminal stops everything at once.
   - **Reviewing:** each Done story's review record holds the `git log` and
     `git diff` commands.
   - **Follow-ups:** a comment on a Done card becomes a follow-up card in Backlog.
   - **Budgets:** the loop limits each card to 20 minutes without progress (a new
     commit, a column change or a fix line), 1 hour in total, and 3 fix rounds. A
     card that hits a limit goes to Blocked with "Needs you: budget exceeded" and
     where it got to. The loop carries on with the cards that don't depend on it.
   - **Blocked cards:** fix or answer on the card, then move it to Ready. The loop
     carries on from the card's branch. To start it over instead, first run, in the
     loop folder, `git worktree remove --force .claude/worktrees/<slug>` and then
     `git branch -D <kind>/<slug>`, with the card's slug and branch.
   - **Resuming:** after a stop, run `/temper:auto` with no argument in the loop
     folder, `<loop folder>`. Say the path.
   - **After the wrap-up:** the loop keeps running, for follow-ups and anything
     moved to Ready, until the terminal closes. It says `auto: idle — nothing Ready`
     once each time it runs out of work.
   - **Scope:** small edits go straight on the board; a scope change goes through
     a re-grill, recorded on the Initiative. Cards In Progress or later are never
     changed mid-build.

Done when the loop is running, the event log is being followed, and the user has
been told how to pause, review and follow up.
