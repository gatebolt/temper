# temper

An agent pipeline that takes rough work to a reviewed pull request.

Tempering is the step that turns hard-but-brittle metal into something tough.
Rough work goes under heat, gets shaped, and has to prove it won't shatter before
it gets out.

## How it's put together

temper writes almost none of the thinking. It sequences skills that already
exist, and owns only what nothing else does: the order, the point after which
nothing is asked, the repo's own gates, and the decision about whether the work
is good enough to propose.

| Part of the job | Comes from | Skills |
|---|---|---|
| Shaping the work | [Matt Pocock's skills](https://github.com/mattpocock/skills) | `grilling`, `research`, `to-spec`, `to-tickets`, `code-review`, `codebase-design` |
| Building it | [Superpowers](https://github.com/obra/superpowers) | `writing-plans`, `subagent-driven-development`, `systematic-debugging`, `requesting-code-review` |
| Isolation and security | Claude Code itself | `EnterWorktree`, `security-review` |
| Gates, refactor steps, review panel, proposing, progress updates, unattended cards | temper | `start`, `baseline`, `reshape`, `check`, `finish`, `progress`, `card`, and one agent: `comments-reviewer` |

The rule behind every choice: if a skill already does the job, use it. temper
has exactly one agent of its own, because the only existing comments pass
rewrites code instead of reviewing it.

## Requirements

- **Claude Code**, with the [GitHub CLI](https://cli.github.com) signed in, in a
  repo with a GitHub remote.
- **`mattpocock-skills`** and **`superpowers`**, which installing temper brings in.
  temper declares both as dependencies from Anthropic's official marketplace, and
  enabling temper for a repo enables them there too.
- **Node 22.21+ or 24+** (Node 23 lacks a proxy setting card sessions need) — only for `/temper:auto`, which also needs `claude` as an
  executable on your PATH, not only a shell alias: its loop starts each card
  session by absolute path, and stops with `auto: stopped — claude not found`
  without one.

If either is missing anyway — turned off by hand, or temper came from a marketplace
that doesn't allow dependencies from other marketplaces — `/temper:setup` stops and
says what to install, because a command that loads a skill which isn't there
improvises the method instead of failing.

**pstack is deliberately not used.** Its session-start hook tells every session,
in every repo, to treat `poteto-mode` as the entry point for all engineering
work — and re-injects that after every compaction, so the longer a temper run
goes, the louder it gets.

## Install

```
/plugin marketplace add junayed711/temper
/plugin install temper@temper
```

That installs `mattpocock-skills` and `superpowers` from `claude-plugins-official`
along with it. Claude Code registers that marketplace the first time it starts
interactively; if it isn't there, add it first with
`/plugin marketplace add anthropics/claude-plugins-official`.

If you already have Matt's skills from his own marketplace, uninstall that copy
first with `/plugin uninstall mattpocock-skills@mattpocock`, so there aren't two
copies of the same skills.

The same commands work from a terminal as `claude plugin …`. Start a new session
afterwards; a running session doesn't pick up new skills.

### From a clone

If you've cloned the repo — because temper isn't in a marketplace yet, or because
you're working on it — there are two ways to run it.

**Install it from the clone.** It stays installed, and its dependencies install with
it:

```
claude plugin marketplace add /path/to/temper
claude plugin install temper@temper
```

The clone acts as the marketplace, so it installs whichever branch is checked out —
usually `main`. If you've already added temper's marketplace from GitHub, remove it
first with `claude plugin marketplace remove temper`, since both are named `temper`.

Installing takes a copy, so later changes in the clone don't reach it on their own.
After a `git pull`, bring them in with:

```
claude plugin marketplace update temper
claude plugin update temper@temper
```

That only takes effect when the pull changed the version in
`.claude-plugin/plugin.json` — the same version counts as up to date. Restart the
session afterwards.

**Load it for one session.** Nothing is installed, and changes in the clone apply as
you make them: run `/reload-plugins` to pick them up.

```
claude --plugin-dir /path/to/temper
```

Use this while changing temper itself. It doesn't install dependencies, so Matt's
skills and Superpowers need to be installed already:

```
claude plugin install mattpocock-skills@claude-plugins-official
claude plugin install superpowers@claude-plugins-official
```

If temper is also installed, the copy loaded this way takes precedence for that
session.

### Keep it to the repos that use it

Superpowers adds its own instructions to every session, in every repo where it's
enabled. To keep it — and temper — to the repos you choose, turn both off
everywhere, then on per repo. The order matters: a plugin can't be turned off while
a plugin that depends on it is still on.

```
claude plugin disable temper@temper --scope user
claude plugin disable superpowers@claude-plugins-official --scope user
```

Then, in each repo that uses temper:

```
claude plugin enable temper@temper --scope project
```

That turns on its dependencies for the repo as well, and writes them to the repo's
`.claude/settings.json` — commit it.

## Set up a repo

Once per repo, from its main checkout, run **`/temper:setup`**. It checks the
skills are installed and that `.scratch/` isn't gitignored. Then it proposes
`.claude/temper.md` and writes it once you agree:

```markdown
# temper

- Gates: pnpm typecheck; pnpm lint; pnpm test
- Risky paths: packages/auth/** (the ledger skill); packages/db/drizzle/** (none)
- Verify: pnpm test:live
- Commits: lowercase subject only, at most 80 characters
```

Commit it, so every worktree has it. temper keeps its settings in its own file, so
the repo's `CLAUDE.md` never has to mention a workflow. There's no need to run
`/setup-matt-pocock-skills`: each run tells Matt's skills to write to `.scratch/`.

Gates, Verify and Commits each take `none` rather than being left empty, so a
repo with no gates says so instead of silently passing. Run it again whenever
those change; it shows what it would change rather than overwriting.

## How to use it

**Start every command from the repo's main checkout, on `main`, with a clean
tree** — except `/temper:review`, which runs inside the worktree it's reviewing,
and `/temper:cleanup`, which runs from the main checkout on any branch or from
inside the worktree you want gone. temper creates the worktree and the branch
itself.

### Build something new

```
/temper:feature add CSV export to the audit page
```

1. Confirm the name it proposes. That becomes the worktree, the branch
   (`feat/csv-audit-export`) and the `.scratch/` folder.
2. Answer the grill. It asks in rounds, each question with a recommended answer
   you can accept in a word, and looks facts up itself rather than asking you.
   It can also conclude the work shouldn't happen, and end the run there.
3. When it stops, type **`/to-spec`**. Matt's skill writes the spec to
   `.scratch/<slug>/spec.md` and asks you to confirm where the tests will sit.
4. Type **`/temper:feature build`**.
5. Look over the task list and say go. **That's the last thing you'll be asked.**
6. Come back to a pull request, or a report of why there isn't one.

### Fix a bug

```
/temper:bug the drift score inverts on renames
```

Four questions — the symptom, what should happen, how to reach it, what's out —
then nothing more. It finds the root cause, fixes it test-first, checks it and
opens the PR. If three fixes in a row fail, it stops: that's a design problem,
not a bug, and it says so.

### Reshape code without changing what it does

```
/temper:refactor pull the scoring rules out of reconcile.ts
```

It checks first that the tests pass, then grills you about the seam. Before
anything moves, it confirms the tests actually cover the code that's moving — a
green suite over untested code proves nothing. Then it moves the code in small
steps with the tests green after each.
**Narrow refactors only**: if the grill finds the change fans out across the
codebase, the run stops and points you to `/temper:overhaul`.

### Reshape code across the codebase

```
/temper:overhaul split the api package into per-surface packages
```

A refactor too wide for one pull request becomes a plan of small ones.

1. Confirm the name it proposes — the **effort**. Keep it short; every step is
   named after it.
2. Answer the grill: the target shape, the seams, and which callers move in which
   batches.
3. Type **`/to-tickets`**. Matt's skill proposes the steps — add the new shape
   beside the old, move callers across in batches, delete the old — and you agree
   the breakdown.
4. Type **`/temper:overhaul publish`**. It opens a pull request with just the plan,
   in `.scratch/<effort>/issues/`. Merge it.
5. From the main checkout, type **`/temper:overhaul next <effort>`**. It picks the
   first ticket nothing is waiting on, confirms it with you, and runs it as a
   narrow refactor: baseline, pin, move, check, pull request. The pull request
   marks the ticket done.
6. Merge, pull, and run `next` again. The last ticket's pull request deletes the
   plan.

### Review work that already exists

From inside the worktree you want reviewed:

```
/temper:review
```

It reviews against `main` by default, or pass a commit, branch or tag. It uses
the branch's spec if temper built it, otherwise it asks you one line about what
the change should do. It reports a verdict and changes nothing — no fixes, no
commits, no PR.

### Clean up after runs

From the main checkout, to see everything:

```
/temper:cleanup
```

It shows every worktree in the project. Each local `feat/`, `fix/`, `refactor/`
or `worktree-` branch gets a number and its details: whether its PR is open,
merged or closed, whether it's already in `main`, whether anything exists only
locally, and whether its worktree has uncommitted changes. Other worktrees are
shown without a number, and `main` is never touched. You name the numbers to
delete, or none.

From inside a worktree, the same command deals with that worktree alone. It
shows the same details, says what it will delete, and asks yes or no. If this
session created the worktree, it steps back to the main checkout first and
carries on there. If it didn't, the worktree is deleted from under it, and it
tells you to close the session and start a new one in the main checkout.

Either way it refuses anything that still holds work, says why, and prints the
commands to remove it by hand. It never runs those itself.

It works locally only: remote branches are never deleted or changed, and the
fetch never prunes. Deleting a worktree also deletes the gitignored files in it,
such as `.env` copies.

### The start line

Each command asks everything up front and then stops asking. After that point a
run never waits on you: when it hits a judgement call it decides, records the
decision, and carries on. Every decision it made on your behalf is listed in the
pull request.

A run posts one-line updates as it goes (gates, each
reviewer, each build task), so there is no need to ask what it's doing.

### When a run stops

Everything stays: the worktree, the branch, every commit, and `.scratch/`. The
report says what stopped it and where it got to.

- **A feature** resumes from where it stopped — run `/temper:feature build`
  again in the same worktree. Superpowers keeps a ledger of finished tasks.
- **A bug or refactor** has no resume; the report tells you what's done.
- **An overhaul step** has no resume either, but the plan is untouched: the
  ticket stays open until a pull request that marks it done is merged.

### After the pull request

temper never merges. The worktree stays for PR feedback; once the work lands,
run `/temper:cleanup` from inside it to remove it and its branch.

## `/temper:auto`

```
/temper:auto a small service that shortens links, with an admin page
```

For work bigger than one pull request: a new app, or a feature that takes several
stories. You describe it once and answer a grill. After that, a loop builds it card
by card on a Kaneo kanban board, with nobody at the keyboard,
and merges each finished card itself.

**Linux is the supported host for unattended runs.** On macOS the loop starts only
with an explicit opt-in, which `/temper:auto` asks for at the go (`temper-loop
--macos yes`), because a process a card or gate starts there in the background can
outlive it: see the known gaps below.

1. **The grill writes to the board as it goes.** It asks one question at a time,
   each with a recommended answer. An Initiative card sits in the Grilling column,
   and draft cards — epics, stories, bugs, spikes, chores, improvements — appear in
   Backlog as the picture forms.
2. **The "go".** It shows you the card tree and, for a new app, the setup: the name,
   the stack, where the bare repo and the working clone go. You answer *Go?* once.
   **That's the last thing you'll be asked.** Every card in the tree moves to Ready.
3. **The loop builds the cards**, one at a time in dependency order, each in a fresh
   unattended Claude session that runs temper's usual pipeline for its kind. Its
   progress appears in your session as one-line updates, each starting with the
   card's number, such as `#12 check: gates — pass (41s)`.
4. **Come back to a board of Done cards**, and a wrap-up on the Initiative: what was
   built, the decisions that mattered, and the gaps, which wait in Backlog for your
   next "go". The loop keeps running after that, for follow-ups and any card you
   move to Ready that carries a `type:` label, until you stop it.

### Plain git: no GitHub

`/temper:auto` never calls GitHub. `main` lives in a **bare repo** on your machine
(by default `~/git/<app>.git`), and a "pull request" is a **kept branch** plus a
**review record** on the card.

- **A new app** gets the bare repo and a working clone (by default
  `~/Developer/<app>`) whose `origin` is that bare repo.
- **An existing repo without a remote** gets the bare repo as its `origin`.
- **An existing repo with its own remote**, such as GitHub, keeps that remote
  untouched. The loop works in a separate clone (by default
  `~/Developer/<repo>-temper`), and your folder gains a second remote called
  `temper`. Fetch the results into your own folder with `git pull temper main`
  (or whatever your default branch is), and push them on yourself when you're
  happy.

Each card is merged into `main` as one squash commit titled
`<card title> (<ticket>)`. Its branch stays on the bare repo for good. The card's
review record says what changed, why, the decisions made on your behalf, how it was
checked, and what wasn't. Once the card lands, the record also holds the merge
commit and two commands to read the change with: `git log main..<branch>` for its
commits and `git diff main...<branch>` for the whole change, run in the loop folder.
When your folder kept its own remote, the record gives the same two for your
folder as well: after `git fetch temper`, `git log temper/main..temper/<branch>` and
`git diff temper/main...temper/<branch>`.

A ticket is the Kaneo project's key and the card's number, such as `LINK-12`.
`/temper:auto` asks for a key of 2 to 6 letters.

### The board

| Column | What's in it |
|---|---|
| Grilling | the Initiative, while the grill runs |
| Backlog | draft cards, and gaps and follow-ups waiting for your "go" |
| Ready | approved and waiting to be built — the only column you move cards into |
| In Progress | being built |
| In Review | being checked: gates and the review panel |
| Testing | being tried live: the e2e tests, then a throwaway run against `docker compose`, from a container on the compose network |
| Done | merged into `main` |
| Blocked | needs you; the card's latest temper comment (`🔧 temper: Moved to Blocked`) holds a `Needs you:` note |

Every card carries a type label (`type:story`, `type:bug` and so on) and is linked
to its parent: Initiative, then epics, then stories and the rest. An epic moves to
In Progress when its first child card starts, and to Testing when its last child
card is Done, and then gets its own card session that
proves the whole flow end to end. A card whose epic is blocked waits too: nothing in
a feature epic starts before the Foundations epic, or the gates and Docker Chores of
an existing repo, are Done.

### A new project or one you already have

The first time you run `/temper:auto` in a repo, before the grill, it lists the
projects in your workspace and asks: *Use an existing project or create a new one?*

- **A new project** gets the columns above, in that order.
- **An existing project** keeps its columns, its order and its cards. temper adds
  only the columns above that it lacks, by name, after yours, and the type labels
  and `Paused` your workspace lacks, and tells you which it added. It writes your
  repo's remote URL, or its folder when there is no remote, into the project's
  description and keeps the rest of the description. It never renames, reorders or
  deletes a column. A project another repo is already attached to is listed as
  attached, with its path or URL, and can't be chosen. Your own cards stay where they are: the loop builds only cards
  that carry a `type:` label and sit in one of temper's columns, so a card in a
  column of yours, such as QA, is never picked up.

Linking or creating the project doesn't touch your repo; the `Board:` and `Origin:`
lines (see [The `Board:` and `Origin:` lines](#the-board-and-origin-lines)) are
committed at the "go", always. With your own remote, they arrive with
`git pull temper <default>`.

### What runs unattended

The loop checks the board every 30 to 60 seconds. Each time round it:

1. does nothing while the Initiative has the `Paused` label;
2. waits, and says why once, while the loop folder has uncommitted changes, is off
   the default branch, or has git config that would make git run a program (see
   below);
3. lands any card labelled `ready-to-land`;
4. moves an epic to In Progress once one of its child cards has started, and to
   Testing once they are all Done;
5. otherwise starts a fresh `claude -p` session on the next card whose blockers are
   Done: an interrupted card first, then Ready cards, then epics in Testing. With
   nothing to start, it says `auto: idle — nothing Ready` once, with the number of
   Blocked cards when there are some.

A card session plans, builds test-first, checks, tests live, writes the review
record and labels the card `ready-to-land`. It never pushes and never merges.
**Landing is the loop's own code, never Claude:** it rebases the branch onto `main`
in a private scratch clone of the bare repo, runs every command on the `Gates:`
line again in a sandbox — the line as it is on `main`, never the card branch's own
copy — squash-merges, and pushes `main` and the branch from that clone to the bare
repo in one step that lands both or neither. A rebase conflict or a red gate sends the card back to In Progress with
the reason, and `main` doesn't change. Anything else that goes wrong while landing
sends the card to Blocked, so one broken card never holds up the rest of the board.

A comment you write on a Done card becomes a follow-up card in Backlog. Once the
Initiative is Done, the loop keeps running for those and for any card you move to
Ready, as long as it carries a `type:` label (a card without one gets a note in the
progress lines and is left alone); a second ask in the same folder starts a new
Initiative on the same board.

A gate that runs longer than 20 minutes fails, as `gate timed out: <command>`, and
stopping the loop stops a gate that is running.

### Guardrails, three layers deep

Nobody is watching a card session, so three independent layers keep it inside its
card:

1. **Only the loop can change `main`.** The bare repo is outside everything a card
   session can write to, and the gates the loop runs before a merge are sandboxed
   the same way. The loop also ignores the repo's git hooks while it lands, since a
   card session could have written them.
2. **A sandbox around every command.** A card session may write only to its own
   worktree under `.claude/worktrees/`, the repo's `.git` (never its `config` or
   `hooks`), and the temp folder. Secret files — other `.env` files, cloud CLI
   configs, SSH and GPG keys, `gh`'s config — can't be read. If no sandbox is
   available, nothing runs.
3. **Deny rules and a guard hook.** These refuse every `git push`, changes to git
   remotes, every `gh` call except one read-only query, `rm` outside the worktree, writes outside the worktree,
   cloud and deploy CLIs, and Kaneo calls that don't go through temper.

What the sandbox means for your project:

- **Card sessions and gates run in the same sandbox.** Both are built from one
  policy, so a gate that passes in the card session passes at land. Only a card
  session reaches Kaneo, and only it writes its worktree and the repo's git dir.
- **A fresh home for every run, and one cache folder per project.** Each card
  session and each gate run gets a new home of its own, made in
  `~/.local/share/temper/run-homes/<project>/`: its commands run with `HOME`, the
  XDG config, data and state dirs and `DOCKER_CONFIG` pointed into it, and it is
  removed when the run ends. temper seeds it, before the run starts, with your git
  identity (`user.name`, `user.email`, `init.defaultBranch`) and where Docker's
  cli-plugins live, and nothing else from `~/.gitconfig` or
  `~/.docker/config.json`. Caches go to `~/.local/share/temper/cache/<project>/`
  instead (`XDG_CACHE_HOME`, npm, the pnpm store, uv, pip, cargo, Go, Playwright,
  corepack, Gradle), which lasts from run to run. Your real home stays read-only:
  `brew install`, `npm i -g` and your own `~/.npm` or `~/.cache` are never written.
  Toolchains (fnm, nvm, volta, rustup and the like) are used where they are,
  read-only.
- **The runner never renames, moves, cleans or follows links in a folder a sandbox
  can write.** That is why every run gets a new home rather than a cleaned one, why
  temper never touches anything inside the cache folder, and why the card session,
  not temper, discards a stopped session's uncommitted work when it resumes. temper
  removes a finished run's home, and a land's scratch clones, only after the run has
  ended, without following links.
- **No private registries or private images.** Because no credentials reach a
  run home (no Docker `auths` or credential helper, no `.npmrc`, no git credential
  helper), gates and card sessions can install only public packages and pull only
  public images.
- **The Docker socket is host-level access.** A card session or gate that can use
  the Docker socket can do anything on your machine: `docker run -v /:/h …` mounts
  your whole disk, and containers get unrestricted network. temper's guard refuses
  the obvious forms (`--privileged`, `--pid=host`, `--network=host`, `--cap-add`,
  and bind mounts from outside the card's worktree), but a compose file can still
  declare a host mount, and a container can reach any host. Everything below about
  network limits applies only to the sandboxed processes themselves, never to
  containers they start. A filtering Docker-socket proxy, which would refuse host
  mounts and host networking at the daemon, is the follow-up that would close this.
- **The sandboxed processes reach only the package registries and your `Network:`
  hosts.** Gates and card sessions may connect to `registry.npmjs.org`, `pypi.org`,
  `files.pythonhosted.org` and the hosts on the default branch's `Network:` line
  (see below); the sandbox refuses any other host. A card session also reaches the
  Kaneo host; a gate doesn't, and never sees the Kaneo token.
- **A refusal is yours, not the card's.** When a gate fails because the sandbox
  refused a write or a host, the card goes to Blocked with
  `Needs you: environment: <what was refused>`, and no fix round is spent. So does
  a land whose gates fail on `main` alone as well as on the card. Moving a Blocked
  card out of Blocked, to any column, gives it a fresh budget.
- **Docker is cleaned up after every run.** Each gate run and card session gets
  its own compose project name, and afterwards temper removes every container,
  network, volume and image labelled with it. It uses the docker CLI's own commands
  for that, never a plugin. A command that names its own project with `-p` escapes
  this cleanup. Docker's build cache is shared across projects, so it is left
  alone.
- **Nothing a card session or gate started outlives it.** When one ends, temper
  kills its process group, then every process below it and every process whose
  environment holds the run's own `TEMPER_RUN_ID` marker, so a process that left the
  group (with `setsid`, say) goes too. On Linux the sandbox already runs each command
  in its own process namespace, which dies with it. See the known gaps for macOS.
- **Tests reach the running service from a container, on macOS and Linux alike.**
  On Linux each sandboxed command has its own loopback, so card sessions and
  gates can't reach the host's `localhost` ports. So anything that hits the running
  service runs as a container on the compose network, against the app by its
  service name: e2e and integration layers, gates that test the stack, and a card's
  live throwaway run. For example, an `e2e` service in the compose file and
  `- Gates: … ; docker compose run --rm e2e`. On macOS a card session can reach
  any service listening on `localhost` (the sandbox opens local ports so tests can
  run a local server), so don't leave anything sensitive listening there unguarded.
- **Linux opens Unix sockets for Docker.** Reaching the Docker socket on Linux
  means allowing every Unix socket in the sandbox (`allowAllUnixSockets`): the
  Linux sandbox can't allow one socket by its path, as macOS's can. temper sets
  that only when it finds a Docker socket. It then hides your session bus,
  systemd, GPG and keyring sockets and the SSH agent's socket from card sessions
  and gates, and drops `SSH_AUTH_SOCK`, `SSH_AGENT_PID`, `DBUS_SESSION_BUS_ADDRESS`
  and `GPG_AGENT_INFO` from their environment.
- **Install `srt` for gates on macOS too.** Gates run under `srt` when it is
  installed, which limits both their writes and their network. Without it, on
  macOS, they fall back to `sandbox-exec`, which limits writes only: a gate's
  network is then open. Containers a gate starts aren't limited either way.
- **The bare repo shares no object with the loop folder.** A card session may
  write the loop folder's `.git`, so temper clones with `--no-hardlinks`: an object
  a card overwrote there can't change what `main` serves. A loop folder cloned the
  old way has its sharing broken when the loop starts, and before every land
  temper runs `git fsck` on the bare repo and refuses to land if it fails.
- **Repo-local git config that runs a program makes the loop wait.** The loop
  refuses to touch a loop folder whose own `.git/config` sets a filter, a diff or
  merge driver, a credential helper, `core.fsmonitor`, `core.hooksPath` or the
  like: it posts `auto: waiting — loop folder git config has <key>; remove it`, and
  a land in that state goes to Blocked. Git LFS (`filter.lfs.*` set in the repo,
  not globally) trips this; set it up globally, or remove it from the loop folder.
  A `core.hooksPath` inside the repo, such as husky's `.husky/_`, is accepted; an
  absolute one, or one that climbs out of the repo, makes the loop wait. The loop's
  own git never runs hooks either way.
- **Card sessions ignore your project's Claude Code settings.** A card session
  loads only your user settings and temper's own: never a project or local
  `.claude/settings.json` or `.claude/settings.local.json`, and no project MCP
  servers from `.mcp.json`. A land whose card adds or changes one of those files, or
  anything under `.claude/hooks/`, in any folder of the repo, or adds a symlink
  under a `.claude` folder, goes to Blocked for you to review and merge.

Known gaps:

- **macOS, only with the `--macos yes` opt-in.** Linux kills everything a run
  started through the sandbox's process namespace; macOS has none, so there:
  - a process that double-forks and clears its environment escapes temper's kill,
    and keeps writing what its run could write;
  - a gate that moves its scratch clone away under `sandbox-exec` leaves that
    clone's `.git` refs, objects and index writable to it;
  - a leftover process can jam later runs by linking the cache folder: each run then
    refuses until you delete the link by hand.
- **On Linux a card session can create `.git/commondir` or `.git/gitdir` in the loop
  folder.** The sandbox there denies a missing file by mounting `/dev/null` in its
  place, and git dies reading a `commondir` it can't read, so those two are denied
  only when present. The loop refuses to go on while one is there, until you remove
  it, but your own git in the loop folder would follow it in the meantime.
- **The cache folder is shared between runs.** A run can leave something in a cache
  that a later run of the same project picks up.
- **temper's own git in the loop folder.** Its fetch and fast-forward there write
  refs by lock and rename, in a `.git` that card sessions can write.

### Budgets

Each card gets:

- **20 minutes without progress** — a new commit, a column change, or a fix
  starting;
- **1 hour** in all;
- **3 fix rounds**, where a fix round is a card sent back from In Review or Testing
  to In Progress, including a land that failed.

A card that hits a limit is stopped and moved to Blocked with
`Needs you: budget exceeded` and where it got to. The loop carries on with the cards
that don't depend on it. Each card's duration and token use are recorded on it.

### Pausing and resuming

- **Pause gently:** add the `Paused` label to the Initiative. The loop finishes the
  card it's on, then picks up nothing until you remove the label.
- **Stop at once:** close the terminal, or `/exit`. The loop stops with it.
- **Resume:** run `/temper:auto` with no argument in the **loop folder**: the new
  app's clone, the separate `-temper` clone when your folder kept its own remote,
  or your folder itself otherwise. It finds the board, offers the unfinished
  Initiatives (including a grill you left halfway), and restarts the loop. A card
  that was interrupted, even one stopped In Review or Testing, drops its
  uncommitted changes and redoes its unfinished task from its last commit. A loop
  that was killed outright leaves its card session running; the next loop stops it
  first.
- **A Blocked card:** answer or fix what its `Needs you:` comment asks, then move it
  to Ready. The loop picks it up again with a fresh budget, carrying on from its
  branch. To start a card over instead, delete its branch first. A ticket with two
  branches is Blocked until you delete one.

### The `Board:` and `Origin:` lines

`/temper:auto` links the repo to its board with two lines in `.claude/temper.md`:

```markdown
- Board: kaneo project <project id>
- Origin: /Users/you/git/shortener.git
```

`Board:` names the Kaneo project; `Origin:` is the bare repo that holds `main`. The
Kaneo project's description records the bare repo too, your remote's URL when there
is one, and the loop folder (`Loop:`), so a later `/temper:auto` finds the board
from either side. Only `/temper:auto` reads these lines; the other commands ignore
them.

### The `Network:` line

A project whose gates download from anywhere besides npm and PyPI names those
hosts on a `Network:` line of `.claude/temper.md`, separated by commas or spaces,
with port 443 unless one is given and `*.` for a wildcard:

```markdown
- Network: playwright.azureedge.net, binaries.prisma.sh, github.com, objects.githubusercontent.com, release-assets.githubusercontent.com
```

GitHub release downloads redirect to `objects.githubusercontent.com` or
`release-assets.githubusercontent.com`, so list those beside `github.com`. temper
reads the line from `main` only, like `Gates:`, so a card can't add a host for
itself: a card that needs one goes to Blocked asking for it, and you add it on
`main`. No line, or `- Network: none`, means no extra hosts.

### Your Kaneo credentials

Export your Kaneo URL and API token in the shell that starts `claude`, before you
start it:

```sh
read -rs TEMPER_KANEO_TOKEN && export TEMPER_KANEO_TOKEN TEMPER_KANEO_URL=https://kaneo.example.com
claude
```

`read -rs` takes the token at a hidden prompt, so it stays out of your screen and
your shell history. Never paste the token into the chat, and never write it to a
file. `/temper:auto` checks both are set, and that Kaneo accepts them, when it
starts; if not, it shows these lines and stops. The session, the loop and the card
sessions get the token only by inheriting that environment: it never appears in a
command, the repo, a config or settings file, the board or the logs, and it's
scrubbed from every progress line.

### Kaneo

Kaneo is an open-source kanban board you host yourself. Run it
anywhere your machine can reach, create an API key in its web app, and export the
URL and that key as above. temper creates the project and its columns, or
links one you already have, through Kaneo's API. An API key belongs to your account,
not to one workspace, so with more than one workspace `/temper:auto` always asks you
which to use, once per session. Kaneo's own webhooks aren't used: the loop polls the board, and the board is
the single source of truth for what's done.

## Uninstall

### Remove the plugin

```
claude plugin uninstall temper@temper --prune
```

`--prune` also removes Matt's skills and Superpowers, but only the copies temper
installed for you — a copy you installed yourself stays. Leave `--prune` off to keep
both. Add `-y` when running it from a script.

Uninstalling always happens user-wide: `--scope project` is refused, because
enabling temper for a repo doesn't install it there.

Then remove the marketplace, and start a new session:

```
claude plugin marketplace remove temper
```

### Clean up each repo that used it

Uninstalling leaves every repo's own files as they were. In each one:

- **`.claude/settings.json`** — delete `temper@temper`,
  `mattpocock-skills@claude-plugins-official` and
  `superpowers@claude-plugins-official` from `enabledPlugins`, then commit. They
  stay listed after an uninstall.
- **`.claude/temper.md`** — delete it, then commit.
- **An overhaul that didn't finish** — its plan is still committed in
  `.scratch/<effort>/`. Delete the folder, then commit.
- **Worktrees and branches runs left behind** — run `/temper:cleanup` from the
  main checkout before uninstalling. It shows each one's PR and merge state,
  deletes the ones you name, and refuses any that still hold work, so you can
  save what you want first.
- **`.superpowers/`** — a build that stopped partway through can leave its
  workspace here. It's gitignored, so delete the folder.

## Workflows

Purple is Matt's skills or Claude Code's own, orange is Superpowers, green is
you, grey is temper. Where a step can end the run or send work back, its box says so.

### `/temper:feature`

```mermaid
flowchart TD
    wt["Worktree from main<br/>EnterWorktree, branch renamed feat/slug"]:::temper
    grill["The grill<br/>grilling, research if it stalls<br/>can end the run here"]:::matt
    spec["You type /to-spec<br/>writes .scratch/slug/spec.md"]:::you
    plan["Write the plan<br/>writing-plans"]:::sp
    pin["Pin temper's rule into plan.md<br/>don't use Superpowers' own finish"]:::temper
    go(["Start line: you okay the task list"]):::temper

    subgraph build["subagent-driven-development"]
        direction LR
        b1["one subagent per task"]:::sp --> b2["task review"]:::sp --> b3["fix loop"]:::sp --> b4["final review"]:::sp
    end

    gates["Gates<br/>the repo's own commands"]:::temper

    subgraph panel["Review, all at once — any fix goes back to the gates"]
        direction LR
        r1["standards<br/>code-review"]:::matt
        r2["spec<br/>code-review"]:::matt
        r3["comments<br/>comments-reviewer"]:::temper
        r4["security, if risky<br/>security-review"]:::matt
        r1 ~~~ r2 ~~~ r3 ~~~ r4
    end

    verify["Verify<br/>the repo's verify command<br/>a fix goes back to the gates"]:::temper
    pr["Clear .scratch, open the PR<br/>decisions made listed in it"]:::temper
    merge(["You review and merge"]):::you

    wt --> grill --> spec --> plan --> pin --> go --> build --> gates --> panel --> verify --> pr --> merge

    classDef matt fill:#EEEDFE,stroke:#534AB7,color:#26215C
    classDef sp fill:#FAECE7,stroke:#993C1D,color:#4A1B0C
    classDef you fill:#E1F5EE,stroke:#0F6E56,color:#04342C
    classDef temper fill:#F1EFE8,stroke:#5F5E5A,color:#2C2C2A
```

### `/temper:bug`

```mermaid
flowchart TD
    wt["Worktree from main<br/>EnterWorktree, branch renamed fix/slug"]:::temper
    grill["The grill, briefly<br/>grilling, answers saved as spec.md<br/>can end the run here"]:::matt
    go(["Start line: nothing is asked after this"]):::temper
    debug["Root cause, then the fix<br/>systematic-debugging<br/>stops after three failed fixes"]:::sp
    gates["Gates<br/>the repo's own commands"]:::temper

    subgraph panel["Review, all at once — any fix goes back to the gates"]
        direction LR
        r1["standards<br/>code-review"]:::matt
        r2["spec<br/>code-review"]:::matt
        r3["comments<br/>comments-reviewer"]:::temper
        r4["security, if risky<br/>security-review"]:::matt
        r5["quality<br/>requesting-code-review"]:::sp
        r1 ~~~ r2 ~~~ r3 ~~~ r4 ~~~ r5
    end

    verify["Verify<br/>the repo's verify command<br/>a fix goes back to the gates"]:::temper
    pr["Clear .scratch, open the PR<br/>root cause in the description"]:::temper
    merge(["You review and merge"]):::you

    wt --> grill --> go --> debug --> gates --> panel --> verify --> pr --> merge

    classDef matt fill:#EEEDFE,stroke:#534AB7,color:#26215C
    classDef sp fill:#FAECE7,stroke:#993C1D,color:#4A1B0C
    classDef you fill:#E1F5EE,stroke:#0F6E56,color:#04342C
    classDef temper fill:#F1EFE8,stroke:#5F5E5A,color:#2C2C2A
```

### `/temper:refactor`

```mermaid
flowchart TD
    wt["Worktree from main<br/>EnterWorktree, branch renamed refactor/slug"]:::temper
    base["Baseline<br/>gates green, output recorded<br/>stops if red"]:::temper
    grill["Grill the seam<br/>grilling, codebase-design<br/>stops if it's too wide"]:::matt
    pin["The pin<br/>a test covers everything that moves<br/>stops if something isn't"]:::temper
    go(["Start line: nothing is asked after this"]):::temper
    move["Move it in steps<br/>inline, tests green after each"]:::temper
    gates["Gates plus every baseline test<br/>the repo's own commands"]:::temper

    subgraph panel["Review, all at once — any fix goes back to the gates"]
        direction LR
        r1["standards<br/>code-review"]:::matt
        r2["spec<br/>code-review"]:::matt
        r3["comments<br/>comments-reviewer"]:::temper
        r4["security, if risky<br/>security-review"]:::matt
        r5["quality<br/>requesting-code-review"]:::sp
        r1 ~~~ r2 ~~~ r3 ~~~ r4 ~~~ r5
    end

    verify["Verify<br/>the repo's verify command<br/>a fix goes back to the gates"]:::temper
    pr["Clear .scratch, open the PR<br/>baseline in the description"]:::temper
    merge(["You review and merge"]):::you

    wt --> base --> grill --> pin --> go --> move --> gates --> panel --> verify --> pr --> merge

    classDef matt fill:#EEEDFE,stroke:#534AB7,color:#26215C
    classDef sp fill:#FAECE7,stroke:#993C1D,color:#4A1B0C
    classDef you fill:#E1F5EE,stroke:#0F6E56,color:#04342C
    classDef temper fill:#F1EFE8,stroke:#5F5E5A,color:#2C2C2A
```

### `/temper:overhaul`

Planned once, then one ticket per pull request until the plan is gone.

```mermaid
flowchart TD
    wt["Worktree from main<br/>EnterWorktree, branch renamed refactor/effort"]:::temper
    grill["Grill the target shape<br/>grilling, codebase-design<br/>stops if one run is enough"]:::matt
    tickets(["You type /to-tickets<br/>expand, migrate in batches, contract"]):::you
    publish["Publish<br/>checks each ticket lands alone, opens the plan's PR"]:::temper
    mergeplan(["You merge the plan"]):::you
    next["next effort<br/>first ticket nothing waits on, confirmed with you"]:::temper
    wt2["Worktree from main<br/>branch refactor/effort-NN"]:::temper
    base["Baseline<br/>gates green, output recorded"]:::temper
    pin["The pin<br/>a test covers everything that moves"]:::temper
    go(["Start line: nothing is asked after this"]):::temper
    move["Move what the ticket names<br/>tests green after each step"]:::temper
    mark["Mark the ticket done<br/>or delete the plan on the last one"]:::temper

    subgraph panel["Gates, review and verify — as /temper:refactor"]
        direction LR
        r1["standards<br/>code-review"]:::matt
        r2["spec<br/>code-review"]:::matt
        r3["comments<br/>comments-reviewer"]:::temper
        r4["security, if risky<br/>security-review"]:::matt
        r5["quality<br/>requesting-code-review"]:::sp
        r1 ~~~ r2 ~~~ r3 ~~~ r4 ~~~ r5
    end

    pr["Clear the step's .scratch, open the PR"]:::temper
    merge(["You merge, then run next again<br/>until the plan is gone"]):::you

    wt --> grill --> tickets --> publish --> mergeplan --> next --> wt2 --> base --> pin --> go --> move --> mark --> panel --> pr --> merge

    classDef matt fill:#EEEDFE,stroke:#534AB7,color:#26215C
    classDef sp fill:#FAECE7,stroke:#993C1D,color:#4A1B0C
    classDef you fill:#E1F5EE,stroke:#0F6E56,color:#04342C
    classDef temper fill:#F1EFE8,stroke:#5F5E5A,color:#2C2C2A
```

### `/temper:review`

```mermaid
flowchart TD
    here["Stay in the worktree under review<br/>stops if on main"]:::temper
    fixed["The fixed point<br/>your argument, or the merge-base"]:::temper
    intent["The intent<br/>the branch's spec, or one line from you"]:::temper
    go(["Start line: nothing is asked after this"]):::temper
    gates["Gates<br/>recorded, never fixed"]:::temper

    subgraph panel["Review, all at once — findings reported, never fixed"]
        direction LR
        r1["standards<br/>code-review"]:::matt
        r2["spec<br/>code-review"]:::matt
        r3["comments<br/>comments-reviewer"]:::temper
        r4["security, if risky<br/>security-review"]:::matt
        r5["quality<br/>requesting-code-review"]:::sp
        r1 ~~~ r2 ~~~ r3 ~~~ r4 ~~~ r5
    end

    verify["Verify<br/>the repo's verify command"]:::temper
    report["Report the verdict<br/>no commit, no PR, nothing deleted"]:::temper
    decide(["You decide what happens next"]):::you

    here --> fixed --> intent --> go --> gates --> panel --> verify --> report --> decide

    classDef matt fill:#EEEDFE,stroke:#534AB7,color:#26215C
    classDef sp fill:#FAECE7,stroke:#993C1D,color:#4A1B0C
    classDef you fill:#E1F5EE,stroke:#0F6E56,color:#04342C
    classDef temper fill:#F1EFE8,stroke:#5F5E5A,color:#2C2C2A
```

### `/temper:cleanup`

```mermaid
flowchart TD
    here{"Where is the session?"}:::temper
    fetch["git fetch --no-prune origin<br/>PR checks if gh works"]:::temper
    find["List every worktree<br/>number temper's: feat/ fix/ refactor/ worktree-"]:::temper
    sort["Details for each<br/>PR, in main, pushed, uncommitted changes"]:::temper
    ask(["You name the numbers to delete<br/>or none"]):::you
    remove["Delete the named ones, local only"]:::temper
    one["Same fetch, then details for this worktree only<br/>stops if it isn't temper's"]:::temper
    yes(["You approve the delete<br/>yes or no"]):::you
    leave["Step back to the main checkout if the session can<br/>then delete, local only"]:::temper
    refuse["Anything that holds work is refused<br/>with the commands to remove it by hand"]:::temper
    report["Report what went and what was refused<br/>and whether to close the session"]:::temper

    here -- main checkout --> fetch --> find --> sort --> ask --> remove --> report
    here -- inside a worktree --> one --> yes --> leave --> report
    remove -.-> refuse
    one -.-> refuse
    refuse --> report

    classDef you fill:#E1F5EE,stroke:#0F6E56,color:#04342C
    classDef temper fill:#F1EFE8,stroke:#5F5E5A,color:#2C2C2A
```

### Side by side

| | `/feature` | `/bug` | `/refactor` | `/overhaul` | `/review` | `/cleanup` |
|---|---|---|---|---|---|---|
| Branch | `feat/<slug>` | `fix/<slug>` | `refactor/<slug>` | `refactor/<effort>`, then `refactor/<effort>-<NN>` | the one you're in | none of its own |
| You type a command | `/to-spec` | — | — | `/to-tickets` | — | — |
| Last question | okay the task list | end of the grill | end of the grill | run this ticket? | the intent | what to remove |
| Built by | Superpowers' build loop | `systematic-debugging` | temper, inline | temper, inline, a ticket at a time | nothing | nothing |
| Review seats | 4 | 5 | 5 | 5 per ticket | 5 | 0 |
| Fixes return to the gates | yes | yes | yes | yes | no | no |
| Ends in | a pull request | a pull request | a pull request | a plan PR, then one PR per ticket | a verdict | removed worktrees and branches, local only |

`/feature` has four review seats rather than five because Superpowers' build loop
already ran the quality review on the whole branch.

## The shared ending

Every command except `/review` and `/cleanup` finishes with the same two skills.

### `check`

1. **Gates.** Commit first, then run the repo's gate commands, recording the
   commit and each command's output. A red gate stops the run.
2. **The review panel, all at once.** Standards and spec from `code-review`,
   given the spec's path; comments from `comments-reviewer`, which follows the
   repo's own comment rules; security from `security-review`, only when the
   branch touches a risky path; quality from `requesting-code-review` when
   Superpowers hasn't already run it.
3. **Fixes.** One fix agent receives every finding. Then back to the gates, and
   only the fixed findings are checked again. Two rounds on the same finding
   stops the run — a fix that needs fixing is bigger than a fix.
4. **Verify** with the repo's own command: pass, fail, or inconclusive.
5. **Decide.** Clean means the commit still matches the last gate run, the tree
   is clean, every gate passed, nothing in the spec is missing, no documented
   rule is broken, security found nothing above Low, and verify didn't fail.

The security pass reports one of three outcomes: ran and clean, ran with
findings, or **not run** — with the reason. A review that found nothing to look
at counts as not run, never as clean. Not run on a risky path doesn't block the
pull request, but it's the first thing under Heads up in the description.

In `/review`, `check` never fixes anything and never loops.

### `finish`

Only when `check` comes out clean:

1. Write the description while `.scratch/` still exists. It opens with a plain
   summary: one sentence, up to four one-line bullets of what changes, and a
   Heads up of up to three lines for what you have to act on or could be caught
   out by. The full record (the spec in brief, every decision Superpowers made
   on your behalf, how it was checked and what wasn't, findings that didn't
   block) sits in a collapsed Details section below. Your own or the repo's pull
   request rules win over this layout.
2. Delete `.scratch/<slug>/` and commit.
3. Run the gates again, because that deletion is a change.
4. Push the branch and open the pull request.

It never merges.

## Where things live

| What | Where | Lifetime |
|---|---|---|
| Worktree | `.claude/worktrees/<slug>` | until `/temper:cleanup` removes it |
| Branch | `feat/`, `fix/` or `refactor/` + slug | until `/temper:cleanup` removes it; the remote copy is yours |
| Spec, plan, research notes, baseline | `.scratch/<slug>/` | committed on the branch, deleted before the PR |
| Build ledger | `.superpowers/sdd/<plan>/` | Superpowers' own, gitignored, deleted when its build finishes |
| Overhaul plan | `.scratch/<effort>/issues/` | committed on the default branch, deleted by the last ticket's PR |
| Repo config | `.claude/temper.md` | permanent |
| `/temper:auto` event log | `~/.claude/temper-auto/<project>/events.log` | permanent; appended to by every board write and the loop |
| Run homes | `~/.local/share/temper/run-homes/<project>/run-*` | one per card session or gate run, removed when it ends (or after a day) |
| Cache folder | `~/.local/share/temper/cache/<project>` | permanent, shared by the project's runs |
| Loop folder | your own folder, or a separate clone (default `~/Developer/<repo>-temper`) when it kept its own remote | permanent |
| Bare repo | default `~/git/<repo>.git` | permanent: it holds `main` and every card's branch |

## Design decisions

- **Matt shapes, Superpowers builds.** Matt's grill and spec are the best thing
  available for deciding *what*; Superpowers' build loop — fresh agent per task,
  review after each, a ledger that survives a long session — is the best for
  *how*. temper doesn't rewrite either.
- **Features use `writing-plans`, not `/to-tickets`.** Superpowers' build loop
  reads one plan file, not a folder of tickets. `/to-tickets` is used only by
  `/temper:overhaul`, where each ticket becomes its own pull request.
- **Specs and plans are deleted before the PR.** Documents left in the repo get
  trusted long after they stop being true. The pull request carries what needs
  to last, attached to the change it explains.
- **Every run gets a worktree from `main`, with a branch named for the work.**
  Claude Code names worktree branches `worktree-<name>`; temper renames them.
- **Nothing is asked after the start line.** A run that waits on you costs your
  whole day; a wrong decision recorded in the PR costs a review comment.
- **Fixes go back through the gates.** A fix is a new commit, so the gates you
  ran no longer describe what would be pushed.
- **A refactor never goes through `writing-plans`.** It makes every task a failing
  test first, and a refactor's steps add no tests — their proof is the baseline
  staying green. So temper moves the code itself, one narrow run at a time.
- **A wide refactor is a series of narrow ones.** `/temper:overhaul` plans it with
  `/to-tickets` as expand, migrate in batches, contract, and runs each ticket as its
  own pull request. Every merge leaves the default branch working, the reviews stay
  small, and the work can pause between any two tickets.
- **An overhaul's plan is committed while it runs.** Every step starts from the
  default branch, so the plan has to be there. It's the one document temper leaves
  in the repo past a pull request, and the last ticket's pull request deletes it.
- **One task at a time.** Parallel builds need integration and conflict handling
  that nothing yet has justified.
- **Nothing in `CLAUDE.md`.** A repo's instructions describe the repo, not the
  workflow used on it. temper's settings live in `.claude/temper.md`, and each
  command carries its own rules. The cost: those rules aren't always loaded the
  way `CLAUDE.md` is.
- **No pstack.** See Requirements.

### Living alongside Superpowers

Superpowers reinjects its own rules at the start of every session and after
every compaction, and its build loop ends by handing off to its own finish —
which asks you whether to merge, open a PR or keep the branch. temper guards
that hand-off three ways: `/temper:feature` tells the build loop to hand back;
temper pins the same rule into the plan file, which the build loop's ledger points
a recovering session back to; and Superpowers is enabled only in repos that use
temper.

## Not yet proven

Everything above has been designed and checked against the skills' source, but
not run. These can only be settled by a real run:

1. Superpowers hands back to temper at the end of its build loop, with the rule
   in the command and the plan rather than in `CLAUDE.md`.
2. The rule pinned in `plan.md` still holds after a long session compacts.
3. `security-review` reviews a committed range rather than only uncommitted work.
4. Enabling temper per repo keeps Superpowers' session instructions out of other
   repos. Per-repo enabling of a plugin and its dependencies was tested with
   stand-in plugins; Superpowers' own hook wasn't.
5. `EnterWorktree` works when called from inside a plugin command.
6. `/to-tickets` writes to `.scratch/<effort>/issues/` when told so in the
   conversation, without `/setup-matt-pocock-skills` having configured a tracker.
7. A run posts its progress lines unprompted. `/temper:review` on any branch is
   the cheapest check.

## Not supported

- **Parallel builds.** One task at a time.
- **Refactors that can't land in green steps.** A wide change whose batches only
  pass together, on a shared integration branch.
- **GitHub or GitLab issue trackers.** Four things depend on local markdown:
  where tickets live, how status is recorded, how `code-review` finds the spec,
  and what gets deleted before the PR.
- **Chores.** A docs or config change doesn't need a pipeline.

## Files

```
temper/
├── .claude-plugin/          plugin and marketplace manifests
├── commands/
│   ├── setup.md
│   ├── feature.md
│   ├── bug.md
│   ├── refactor.md
│   ├── overhaul.md
│   ├── review.md
│   ├── cleanup.md
│   └── auto.md              /temper:auto: grill to board, then the card loop
├── skills/
│   ├── start/               worktree from main, branch named for the work
│   ├── baseline/            a refactor's before: the gates, caching off
│   ├── reshape/             the pin, then the move in green steps
│   ├── check/               gates, review panel, fixes, verify, the decision
│   ├── finish/              clear .scratch, gate again, open the PR
│   ├── progress/            one-line updates while a run works
│   └── card/                one board card, built unattended
├── agents/
│   └── comments-reviewer.md
├── lib/                     /temper:auto's runner: board, loop, land, sandbox, guard
├── bin/                     its commands: temper-board, temper-loop, temper-gates and the rest
├── shims/                   the gh stand-in card sessions get
└── test/                    node --test suites for lib/ and bin/
```
