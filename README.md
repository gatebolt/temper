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
| Gates, refactor steps, review panel, proposing, progress updates, unattended cards | temper | `start`, `baseline`, `reshape`, `check`, `finish`, `progress`, `card`, `kinds`, `standards`, `stack-skills`, and two agents: `comments-reviewer`, `architecture-reviewer` |

The rule behind every choice: if a skill already does the job, use it. temper
has exactly two agents of its own. `comments-reviewer` exists because the only
existing comments pass rewrites code instead of reviewing it.
`architecture-reviewer` exists because the architecture check has to report,
never edit.

## Requirements

- **Claude Code**, with the [GitHub CLI](https://cli.github.com) signed in, in a
  repo with a GitHub remote.
- **`mattpocock-skills`** and **`superpowers`**, which installing temper brings in.
  temper declares both as dependencies from Anthropic's official marketplace, and
  enabling temper for a repo enables them there too.
- **For `/temper:work kaneo`, `/temper:team` and `/temper:board`:** Node 22.21+ or
  24+, a Kaneo board and its key file (see [Board work](#board-work)). They run
  anywhere, macOS included. `/temper:board` needs the key file and no watcher.
- **For the watcher:** a dedicated Linux VM with systemd, and on it:
  - Node 22.21+ or 24+, with `npm`. On Ubuntu 26.04: `sudo apt install nodejs npm`.
    Ubuntu 24.04's own is too old, and with it `temper` only says which Node it
    needs, so take it from
    [NodeSource](https://github.com/nodesource/distributions):

    ```sh
    curl -fsSL https://deb.nodesource.com/setup_24.x | sudo bash -
    sudo apt install -y nodejs
    ```

  - `git`, and `gh` 2.50 or newer, from
    [GitHub's apt repository](https://github.com/cli/cli/blob/trunk/docs/install_linux.md).
  - [Claude Code](https://code.claude.com/docs/en/setup), signed in.
  - Docker, only if your repos' tests use it.

  temper installs none of these. `temper install` checks them and says how to fix
  what is missing.

If either plugin is missing anyway — turned off by hand, or temper came from a
marketplace that doesn't allow dependencies from other marketplaces — `/temper:setup`
stops and says what to install, because a command that loads a skill which isn't
there improvises the method instead of failing.

**pstack is deliberately not used.** Its session-start hook tells every session,
in every repo, to treat `poteto-mode` as the entry point for all engineering
work — and re-injects that after every compaction, so the longer a temper run
goes, the louder it gets.

## Install

```
/plugin marketplace add gatebolt/temper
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
`.claude-plugin/plugin.json` — the same version counts as up to date, and only a
[release](#releasing) raises it. Restart the session afterwards.

**Load it for one session.** Nothing is installed, and changes in the clone apply as
you make them: run `/reload-plugins` to pick them up. Use this while changing
temper itself.

> **Install the dependencies first.** `--plugin-dir` doesn't install them, and
> without them Claude Code drops temper entirely: no `/temper` commands, and no
> error on screen. Run these once:
>
> ```
> claude plugin install mattpocock-skills@claude-plugins-official
> claude plugin install superpowers@claude-plugins-official
> ```

Then load it:

```
claude --plugin-dir /path/to/temper
```

If the `/temper` commands still don't show, the debug log names the missing
dependency. Start the session with `--debug-file` and look for `is not installed`:

```
claude --plugin-dir /path/to/temper --debug-file /tmp/claude-debug.log
grep 'is not installed' /tmp/claude-debug.log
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
skills are installed, `gh` is signed in, and `.scratch/` isn't gitignored. Then it
proposes `.claude/temper.md`'s fields.

Next, it links the repo to a Kaneo project, for the board commands and the
watcher. It needs the repo's `origin` on GitHub and the
[Kaneo key file](#the-key-file); without either it stops and says what to fix.
You pick an existing project or create a new one. Linking an existing one
renames To Do to Backlog when there is no Backlog, adds the temper columns it
lacks, orders every column by flow with the project's own after them, offers to
delete an empty To Do left beside a Backlog, and never moves a card. A column of
the project's own marked final is left as it is, and setup names it. Then it
writes the file. It asks once where `/temper:work` builds by default, suggests
`local`, and writes `- Build: local` or `- Build: kaneo`. Its last pass,
`temper:standards`, is described below the example.

```markdown
# temper

- Gates: pnpm install --frozen-lockfile; pnpm typecheck; pnpm lint; pnpm test
- Risky paths: packages/auth/** (the ledger skill); packages/db/drizzle/** (none)
- Verify: pnpm test:live
- Commits: lowercase description only, at most 80 characters
- Build: local
- Board: kaneo project <id>
- GitHub: <owner>/<repo>
```

Commit it, so every worktree has it. temper keeps its settings in its own file, so
the repo's `CLAUDE.md` never has to mention a workflow. There's no need to run
`/setup-matt-pocock-skills`: each run tells Matt's skills to write to `.scratch/`.

Gates, Verify and Commits each take `none` rather than being left empty, so a
repo with no gates says so instead of silently passing. The gates run in a fresh
clone, so Gates starts with the install step the lockfile calls for. Run it again
whenever those change; it shows what it would change rather than overwriting, and
adds the install step to a Gates line that lacks it.

`temper:standards` looks for recognised lint, format and type tools in the
categories the repo has none for, and offers them. The repo's own tool config
always wins; it's never overridden or extended. New tools, and existing ones that
fail on old code, are scoped to changed files and arrive in their own
`chore/standard-tools` pull request (on a first setup, the new
`.claude/temper.md` travels in it; `/temper:cleanup` removes that branch like the
others). Decline and temper carries on with what exists. It also lists stack
skills that would apply to the repo but aren't installed.

Stack skills are picked automatically. `temper:stack-skills` reads the repo's
manifests and framework config and picks up to four installed skills, for
writing and for reviewing. A framework with no installed skill is reported under
Not checked; it never stops a run. Feature, bug, reshape and card load the
writing side before they build.

## How to use it

One command does one piece of work: **`/temper:work [local|kaneo] <ask>`**.
`local` builds it in this session and ends in a pull request. `kaneo` grills it
into a card on the board, and the watcher builds it. Leave the word out and the
repo's `- Build:` line in `.claude/temper.md` decides; with no such line it is
`local`. `/temper:setup` asks once which to write. Locally it first asks what
kind of work it is, then takes the feature, bug or refactor route below.

**Start every command from the repo's main checkout, on `main`, with a clean
tree** — except `/temper:review`, which runs inside the worktree it's reviewing,
and `/temper:cleanup`, which runs from the main checkout on any branch or from
inside the worktree you want gone. temper creates the worktree and the branch
itself. `/temper:work kaneo` and `/temper:team` only write cards, so they make no
worktree: see [Board work](#board-work).
`/temper:board` runs from anywhere, on any branch, and makes no worktree either;
`fix` needs you to be inside the repo.

### Build something new

```
/temper:work local add CSV export to the audit page
```

1. Confirm the name it proposes. That becomes the worktree, the branch
   (`feat/csv-audit-export`) and the `.scratch/` folder.
2. Answer the grill. It asks in rounds, each question with a recommended answer
   you can accept in a word, and looks facts up itself rather than asking you.
   It can also conclude the work shouldn't happen, and end the run there.
3. When it stops, type **`/to-spec`**. Matt's skill writes the spec to
   `.scratch/<slug>/spec.md` and asks you to confirm where the tests will sit.
4. Type **`/temper:work build`**.
5. Look over the task list and say go. **That's the last thing you'll be asked.**
6. Come back to a pull request, or a report of why there isn't one.

### Fix a bug

```
/temper:work local the drift score inverts on renames
```

Four questions — the symptom, what should happen, how to reach it, what's out —
then nothing more. It finds the root cause, fixes it test-first, checks it and
opens the PR. If three fixes in a row fail, it stops: that's a design problem,
not a bug, and it says so.

### Reshape code without changing what it does

```
/temper:work local pull the scoring rules out of reconcile.ts
```

It checks first that the tests pass, then grills you about the seam. Before
anything moves, it confirms the tests actually cover the code that's moving — a
green suite over untested code proves nothing. Then it moves the code in small
steps with the tests green after each.
**Narrow refactors only**: if the grill finds the change fans out across the
codebase, the run stops and points you to `/temper:team`, which plans it as
Chores on one project branch and ends in one pull request.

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

It shows every worktree in the project. Each local `feat/`, `fix/`, `refactor/`, `chore/`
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

- **A feature** resumes from where it stopped — run `/temper:work build`
  again in the same worktree. Superpowers keeps a ledger of finished tasks.
- **A bug or refactor** has no resume; the report tells you what's done.

### After the pull request

temper never merges. The worktree stays for PR feedback; once the work lands,
run `/temper:cleanup` from inside it to remove it and its branch.

## Board work

For work you hand off and walk away from. Two commands grill the work and write it
as cards on a Kaneo board (an open-source kanban you host). They never build
anything, and they run anywhere, macOS included. The watcher, a service on a Linux
VM, is the only builder: it turns the board's Ready cards into GitHub pull
requests. Merging them is always yours.

### Before you start

1. **Create the key file** on each machine where you run the commands (see
   [The key file](#the-key-file)).
2. **Make the AI Snr Dev account** in Kaneo, once (see
   [The AI Snr Dev account](#the-ai-snr-dev-account)).
3. **Run `/temper:setup`** in the repo. It links the repo to a Kaneo project,
   invites AI Snr Dev, and adds `Board:` and `GitHub:` lines to
   `.claude/temper.md`. Commit that file and get it onto the default branch on
   GitHub: the watcher builds from what is there.
4. **Install the watcher** on the VM, once (see
   [The `temper` command](#the-temper-command)). It finds every linked board
   itself, so for a new repo you only add it to the
   [GitHub token](#before-you-run-the-watcher).

### The key file

On your own machine, `/temper:setup`, `/temper:work kaneo`, `/temper:team` and
`/temper:board` act as you. They read the Kaneo URL and your API key from `~/.config/temper/kaneo`, two
lines:

```
url=https://kaneo.example.com
key=<your API key>
```

Create it in a shell. The prompt is hidden, so the key never shows on screen or
lands in your history:

```sh
umask 077; mkdir -p ~/.config/temper
read -rs KEY && printf 'url=https://kaneo.example.com\nkey=%s\n' "$KEY" > ~/.config/temper/kaneo; unset KEY
```

Only you may read it: mode 600 or 400. temper refuses a looser file and says
what to run, `chmod 600 ~/.config/temper/kaneo`. Never paste the key into the
chat. temper keeps it out of commands, cards, comments and the logs. The watcher
doesn't use this file, so the VM needs none.

### The AI Snr Dev account

The watcher never uses your key. It signs in as a Kaneo account of its own,
**AI Snr Dev**, so the board shows what the bot did and what you did. You make
the account once, by hand, in Kaneo's admin panel, with an email address of its own
that is not yours. Make sure its email is marked verified there: a Kaneo that
requires verified emails refuses the sign-in until it is.

`temper install` asks for the account's email and password on the VM, and keeps
them in `~/.config/temper/kaneo-bot`, which only the VM's user can read.

`/temper:setup`, run as you, creates the `ai-snr-dev` role and invites the
account. The role can read the workspace and projects, create, read, update and
assign tasks, and create, read and update labels. It can't delete anything. Setup
asks once for the account's email, with no suggested address, and saves it as a
`bot=` line in your key file; it refuses an `example.com`, `example.net` or
`example.org` address, which can only be a placeholder. When the account is
already in the workspace with another role, setup tells you that role and asks
before changing it to `ai-snr-dev` (`temper-board bot-role`); until then the
watcher skips that workspace's boards. It never changes an owner's role. The
watcher accepts `ai-snr-dev` invites when it signs in.

### `/temper:work`

```
/temper:work kaneo add a health endpoint
```

The `kaneo` route. With `- Build: kaneo` in `.claude/temper.md`, the word can be
left out: `/temper:work add a health endpoint`. The `local` route is described
under [How to use it](#how-to-use-it).

Grills one piece of work into one card: a Story, Bug, Chore, Improvement or Spike, with
no parent.

1. **The grill.** It asks in rounds. Each round lists every open question at
   once, numbered, each with a recommended answer. Answer by number; a number you
   skip takes its recommendation, and "yes" takes them all. Facts it can find in
   the repo or a library's docs, it finds itself.
2. **The card.** It writes the card in Backlog: acceptance criteria,
   Constraints, Out of scope, and the rest its type needs.
3. **Ready?** It asks once whether to move the card to Ready. In Ready, the
   watcher builds it on its next poll. In Backlog, it waits until you move it.

It first settles the ask's kind (bug, improvement, feature, refactor, new app or
research) and asks that kind's questions, and switches kind if the grill shows it
was something else.

If the grill shows the work is too big for one card (past about 400 hand-written
lines, or pieces that could ship on their own), or its kind needs a project (a
new app, a wide refactor, or a feature that needs the design step), it offers to
switch to `/temper:team` and carries on there with the grill so far.

### `/temper:team`

```
/temper:team a small service that shortens links, with an admin page
```

It refuses `local`: the team is the watcher's, so it needs the board.

For an ask of any size. A bug, improvement or story becomes one card with no
Initiative, built on its own branch and pull request. Bigger work becomes an
Initiative tree: an Initiative, its Epics and their cards, on one project branch.
Every built card gets Fibonacci points (1, 2, 3, 5, 8 or 13) that you confirm,
as a `points:N` label: only a card of 5 or less is built, and an 8 or a 13 is
split with you. The size is decided once the grill is done.

1. **The grill.** The same numbered rounds as `/temper:work kaneo`, by the ask's kind.
   The Initiative sits in Grilling with the grill record and is labelled
   `kind:<kind>`; the draft cards appear in Backlog as you go.
2. **The design.** A new app, a wide refactor, or a feature that changes the data
   model, a public API or a cross-module interface gets a design step first: a
   `## Design` section on the Initiative and an explicit "Design OK?". Its first
   Chore, `Record the design`, commits `docs/architecture.md` and any ADRs, and
   blocks every epic. Card sessions read `docs/architecture.md` before planning.
3. **The "go".** First the repo needs a QA file, `.claude/skills/qa/SKILL.md`
   (`/temper:setup` offers a starter); without one on the default branch, it
   suggests setup. You approve the cards once. They move to Ready, and an
   Initiative to In Progress. That's the last thing you're asked, no plan
   approval follows, and the command ends there.

A wide refactor is planned here as Chores on one project branch: add the new shape
beside the old, move callers in batches, delete the old. It ends in one pull
request.

With no argument it resumes a grill still in Grilling. A new app's first epic is
Foundations, whose first card brings the `Gates:` line up to standard. An existing
repo gets that Story too when its `Gates:` line falls short.

### `/temper:board`

```
/temper:board check
/temper:board fix
```

Two modes, for keeping a board's columns the way `/temper:setup` gives them.

- **`/temper:board check [workspace]`** looks at every board in one workspace and
  says what is off on each. Name the workspace, or leave it out when there is only
  one. It changes nothing until you answer one question: fix all of them, some, or
  none. A board it couldn't read is shown as an error, never as right.
- **`/temper:board fix`** arranges the board linked to the repo you are in,
  without asking first. It asks only which board, when several are linked, and
  before deleting an empty To Do column. With no linked board it says so and points
  to `/temper:setup`. Put nothing after `fix`: extra words change nothing, and it
  tells you `check` fixes other boards.

Both offer to delete an empty To Do column that stands beside Backlog. With no
mode, or any other word, it explains the two modes and changes nothing. When a
workspace or board name matches more than one, it asks which, by id.

It never moves or deletes a card, and never writes a label, a project's `GitHub:`
line, a member, a role or an invitation.

### Before you run the watcher

The watcher pushes to GitHub with the token that `gh` holds on the VM, and card
sessions run on the same machine. Limit what that token can reach:

- **Make a fine-grained GitHub token, limited to the watched repos**, at
  [github.com/settings/personal-access-tokens](https://github.com/settings/personal-access-tokens).
  Give it Contents and Pull requests, read and write, and nothing else with write.
  Add Actions and Commit statuses, read-only: the watcher reads CI from them, since
  a fine-grained token can't be given the Checks permission. `temper install` asks
  for the token.
- **Turn on branch protection for main** (or a ruleset) in each watched repo
  where your plan has it, requiring a pull request. It's recommended: the token
  can push branches, so this is what keeps anything but a reviewed pull request
  off main. Private repos need GitHub Pro, Team or Enterprise for it; without it,
  only the review of each pull request stands between the watcher and main.
- **Card sessions share the watcher's Linux user.** The guards below keep a card
  from the token and from the watcher's own files by matching commands, which a
  script can get past: give the VM nothing that user shouldn't have. Sandboxing
  has a setting and a setup, in [docs/sandbox.md](docs/sandbox.md), but cards
  can't run in it yet.

### The `temper` command

`temper` sets up the watcher on the VM and looks after it. Run it there, as the
watcher's user, never with `sudo`. `temper <command> --help` says more about each
command.

npm must be able to write its global folder without `sudo`. With Node from `apt` it
can't at first: follow
[npm's own steps](https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally),
then:

```sh
npm install -g @gatebolt/temper
temper install
```

`temper install` checks the VM and changes nothing until all is right. Then it asks
for AI Snr Dev's sign-in and the GitHub token, and tests them. It adds Superpowers
and Matt's skills if they are missing, saves the token and the sign-in, and starts
the `temper-watch` service. With `--paused` no card is built until `temper resume`.
Run it again at any time to repair the setup.

- **`temper status`** checks everything the watcher needs, says how to fix what is
  broken, and shows who the watcher acts as and what it is doing. It exits with 1
  when something is broken.
- **`temper logs`** shows the last 50 lines, then new ones until Ctrl-C.
  `temper logs LINK-20` shows only that card. `--no-follow` ends after the last line.
  `temper logs --sessions` shows one row per card session instead (ticket, type, minutes,
  outcome, tokens per model and cost), and takes a ticket and `--no-follow` the same way.
  While a card session posts nothing for 5 minutes, the watcher adds a line every 5
  minutes, such as `ROW-46 build: task 2/5 — still running: docker compose run --rm e2e (6 min)`,
  so a busy build doesn't look stuck.
- **`temper tree`** draws the running build's agents as a tree, marked ✓ done, ⏳ running
  or ✗ failed, and draws it again every 2 s until the build ends or you press Ctrl-C.
  `temper tree LINK-20` shows that card's latest build, `temper tree --list` numbers the
  20 most recent builds (and any running build older than those), and
  `temper tree <number>` opens one of them. It also runs on
  your Mac, from inside a repo, for the builds of that repo and its worktrees. The
  comment the watcher leaves when a card's session ends carries the final tree.
- **`temper session`** prints a build's readable record: what each agent said, the
  tool calls it made and the first line of each result, one timed line each. A running
  build shows every agent's lines in time order, each named by its agent, and in a
  terminal prints new lines every 2 s until the build ends or you press Ctrl-C. A
  finished build is printed once, summary first, as the file the watcher attaches to
  the card. It chooses the build as `temper tree` does (`LINK-20`, `--list`,
  `<number>`); a card with several sessions shows the latest and lists the others.
  `--agent <n>` shows only agent `<n>`, counted as `temper tree` draws them. On the VM
  the watcher's secrets are redacted, and once a card's session files are gone it
  lists the card's sessions, says which have no readable record, and prints the latest
  one the watcher attached. A session over the watcher's 200 MB size limit is not
  read. It also runs on your Mac, unredacted, for the builds of the repo you're in.
- **`temper rotate github`** asks for a new GitHub token, with
  [the same permissions](#before-you-run-the-watcher). The watcher uses it at once.
  Then delete the old token on GitHub, as it tells you.
- **`temper rotate kaneo`** asks for AI Snr Dev's new password. Change it in Kaneo
  first, then run this soon: the old one stops working at once. The watcher restarts
  after the card being built, or at once with `--now`. To change the Kaneo URL or the
  email instead, run `rm ~/.config/temper/kaneo-bot`, then `temper install`.
- **`temper sandbox incus`** or **`off`** sets the sandbox cards run in, `incus` after
  the same checks as `temper install`. The watcher restarts for it after the card being
  built, or at once with `--now`. `temper sandbox` says which is set. See
  [docs/sandbox.md](docs/sandbox.md).
- **`temper boards`** ([limit a watcher](#limit-a-watcher-to-some-boards)) shows the boards the watcher can see and which it builds from.
  `temper boards GateBolt/TEMPER` builds from only those, and `--all` from every one.
- **`temper auto-update on`** or **`off`** sets whether the VM updates itself each
  night, as [Update it](#update-it) says. `temper auto-update` says which is set.
- **`temper limits`** shows the stall time (15 minutes by default) and the cost limit per
  card (none by default). `temper limits stall 30` lets a session go quiet for 30 minutes
  before an Investigator looks at it;
  `temper limits cost 40` stops building a card once its sessions have cost $40 (type it
  without a `$`); `off` removes either. A running watcher uses a change from its next
  card. See [Budgets](#budgets).
- **`temper prune`** lists what is left on the VM of unlinked repos, and of cards that
  are Done or deleted in Kaneo, and asks before it deletes it. It keeps, and names,
  anything with work that GitHub doesn't have.

#### Pause it or stop it

| | `temper pause` | `temper stop` |
|---|---|---|
| The card being built | is finished | is cut off, after asking you, and built again later |
| New cards | wait | wait |
| Open PRs | are still followed | are not followed |
| After a reboot | still paused | still stopped |
| To undo it | `temper resume` | `temper start` |

#### Update it

```sh
temper update
```

It waits for the card being built, then updates temper, Superpowers and Matt's
skills, and starts the watcher again. When temper is the newest already, it leaves the
two plugins as they are. `--now` cuts the card off instead, and it is
built again later. Plain `npm install -g` updates neither plugin, and a card being
built then may use files from both versions.

Each VM also runs `temper update` by itself each night after 03:00, waiting for the
card being built. A version with a new first number (1.0.0) is left for you to
install with `temper update`. `temper status` shows the last run and the next, and
`temper logs` the history (`auto-update:` lines). `temper auto-update off` stops it,
and `temper auto-update on` starts it again.

If you install temper again under another Node (as with nvm or fnm) or in another
global npm folder, run `temper install` after it. The service runs the old copy until
then, and `temper update` changes nothing and says so.

To go back from a bad version (`npm view @gatebolt/temper versions` lists them all):

```sh
npm install -g @gatebolt/temper@<the old version>
temper start
```

If `temper status` then doesn't show the watcher running on the old version, run
`temper stop`, then `temper start`. The two plugins aren't rolled back.

### How the watcher works

Every 30 to 60 seconds the watcher reads every linked board and fetches each repo
from GitHub into its own bare mirror, under `~/.local/share/temper-watch/mirrors/`.
From the mirror it keeps a clone of each repo, under
`~/.local/share/temper-watch/repos/`, where cards are built. It builds one card at
a time, as a team: **one role session per stage** (Tech lead, Engineer,
Reviewer, QA, Check, Investigator), each a fresh `claude -p` session that reads
the last one's written handoff. The watcher is the **Flow lead**: it starts the
sessions and never waits on one. A separate `temper-watchdog` service watches it
and keeps a checklist ticket on the board: the watcher counts as frozen when its
last poll is older than `watchdogFrozenMinutes` in `watch.json` (default 15).

- **Roles and models.** Each task in a plan names a tier, and `modelTiers` in
  `watch.json` maps tiers to models: by default `basic` is Haiku, `standard`
  Sonnet and `strong` Opus.
- **Points.** The Tech lead sizes each card in Fibonacci points; at over 5 it
  plans nothing and the card asks you. Answer with a split, and the Tech lead's
  drafts become cards in Grilling under it, the card their epic, for your Go.
- **QA.** QA runs the real product by the QA file, at three levels: L1 a card's
  criteria, L2 an Epic's journeys, L3 the whole regression list.
- **Questions.** A role's questions go to the Tech lead first, then to you once
  a task has asked more than `questionsPerTask` or the card more than `questionsPerCard`
  (both 3 by default in `watch.json`). A quiet session is looked at up to
  `maxLooks` times (default 3) before it is stopped.

- **Order.** A card already In Progress is resumed first. Then Ready cards, top of
  the column first: drag a card up to have it built sooner. Across boards, it
  takes the first board's top card, then goes round-robin. A card waits until its
  blockers are Done.
- **Acting as AI Snr Dev.** The watcher won't start without a working bot login,
  and never falls back to your key. It skips any board where the bot doesn't have
  exactly the agreed rights.
- **Keys.** The watcher makes its own Kaneo keys, one for itself and one for each card
  session. Each lasts a day, and it replaces and deletes them by itself. Their names
  start with `temper-` and a short code for the VM. It never touches another VM's
  keys, or yours.
- **Assignee.** AI Snr Dev while it builds. At In Review, Blocked or Done the card
  is handed to whoever said go, else the card's creator, else the workspace owner.
- **The session comment.** Each session leaves one comment: its id, outcome, time,
  tokens, cost, fix round, the versions it used, commits, files, check, keys and
  transcript. Tokens or a cost the session never reported say `unknown`.
- **Transcripts.** Kept on the VM until `temper uninstall` deletes them, under
  `~/.local/state/temper-watch/transcripts/<TICKET>/`. A gzipped copy, with known
  secrets replaced by `[redacted]`, is uploaded to the card. That needs Kaneo's
  file storage (S3). A copy over `uploadLimitBytes` in `watch.json` (default
  10 MiB) is split into parts, `<session id>.jsonl.part1of3.gz` and so on. The
  parts are one gzip stream cut in pieces: download them all, join them in order,
  then unzip, `cat <id>.jsonl.part{1..3}of3.gz | gunzip > <id>.jsonl`. Claude Code
  keeps a copy of its own in `~/.claude/projects`, which temper never deletes.
- **Pausing.** Add the `Paused` label to an Initiative: nothing more of that
  project is built until you remove it. `temper pause` pauses every project.
- **Time entries.** After every card session and every land, the watcher logs a
  time entry on the card: `temper: card session — tokens in … / out …, $…`, or
  `temper: landing — landed` or `failed: <reason>`. A session that ended without
  reporting its figures says `tokens unknown, cost unknown`. The watcher writes
  entries and the table below as AI Snr Dev, whose role already holds the
  `task:update` and `task:read` they need. A refused entry shows as a `watch: note`; it never
  blocks the card.
- **Time and cost of a project.** The watcher keeps a `## Time and cost` table in
  the Initiative's description, added up from those entries: a row per card, a
  subtotal per epic, and a total that counts each session once. Time includes
  landings. A cost it doesn't know shows as `unknown` and isn't in the sum.
- **A docs-only Chore**, whose plan touches only Markdown files, adds no tests
  and skips QA.
- **A Blocked card** says why in its latest comment, which starts `Needs you:`.
  Only your own `Answer:` comment on the card answers it: an `Answer:` comment answers and unblocks it, and a move to Ready retries.
- **Follow-ups.** A comment you leave on a Done card becomes a follow-up card in
  Backlog.
- **Between builds.** PR upkeep runs between card sessions, so a PR you merge or
  close shows on the board (merged to Done, say) once the current session ends.

### The GitHub flow

- **Titles and trailers.** One set of conventions, whether the watcher builds a
  card or you build the work locally. Commit and PR titles are Conventional
  Commits, with the ticket as scope when there is one, such as
  `feat(TEMPER-6): add the health endpoint`. The ticket keeps its exact case, as
  the board writes it, in titles and branches; only the words after the colon are
  lowercase. A run with a ticket works on `<kind>/<ticket>-<slug>`, one without on
  `<kind>/<slug>`. Every PR for a ticket ends with temper's trailers: `Temper-Card`,
  plus `Temper-Sessions` on the watcher's. The watcher's commits carry them too,
  the second once the card has a recorded session; local commits carry no
  trailers. Nothing carries Claude
  Code attribution: no `Co-Authored-By: Claude` and no "Generated with Claude
  Code" line. On the watcher, a commit-msg hook refuses a title with no valid
  type, adds the scope and trailers, and strips a `Co-Authored-By: Claude` line
  (one naming a person stays); the guard denies `git commit --no-verify`. The
  repo's own git hooks (`.git/hooks`, or husky's or lefthook's `core.hooksPath`)
  still run, after temper's.
- **A ticket** gets a branch, `<kind>/<ticket>-<slug>` (such as
  `feat/KAN-12-health-endpoint`), from `origin/main`. When its session ends ready
  to land, the watcher's own code, never Claude, runs the gates in a fresh clone,
  pushes the branch and opens a pull request to the default branch.
- **A project** gets one branch, `project/<initiative ticket>-<slug>` (such as
  `project/KAN-1-billing`), from `origin/main` when its first card starts; one
  made before with a lowercase ticket is still found and reused. Each card branches from it, and each finished
  card is gated and squash-merged onto it, then moves to Done: no pull
  request per card. Once every epic is Done and QA level 3 passes on the
  Initiative, the watcher opens one pull request from the project branch. A card
  built after the project's pull request merged (its Initiative Done) is built
  as a ticket, with its own pull request to main.
- **GitHub having a bad moment.** A land that fails on `gh` or the network
  leaves the card labelled and tries again next cycle.
- **CI.** Green moves the card (or the Initiative) to In Review with the PR link.
  Red sends it back with the failed log, for up to two fix tries; still red after
  that, it goes to Blocked. With no CI at all, it moves to In Review once two
  checks have found none.
- **Upkeep that keeps failing.** When following a PR fails the same way five
  times in a row over at least 15 minutes (a token missing a permission, say), its
  card goes to Blocked with a `Needs you:` comment naming the error, and the error
  is no longer logged every cycle. Fix the cause and move the card out of Blocked: the watcher follows the PR again.
- **Keeping PRs current.** When main moves, the watcher merges main into the PR's
  branch and pushes. It never rebases or force-pushes. A conflict sends the card
  back with a `Conflict:` comment naming the files, for a session to resolve; one
  that can't goes to Blocked.
- **A Blocked card holds back only what depends on it.** The cards it blocks
  wait; the rest of its project, and the board, keep building.
- **Merging is yours.** A merged PR moves the card or Initiative to Done; one
  closed without merging moves it to Backlog. Either way the watcher removes its
  local worktree and branch. The remote branch is left to GitHub's auto-delete
  setting.

The VM's GitHub token needs push and pull request rights only (see
[Before you run the watcher](#before-you-run-the-watcher)), so the watcher can
never merge to a protected main or change the repo's settings.

### Limit a watcher to some boards

By default a watcher builds from every linked board the bot can see. To limit it, add
a `watch` list to `~/.config/temper/watch.json`, as
`{"watch": ["GateBolt/*", "temper-rig/rig"]}`. Each entry is `<workspace>/<board>`,
written as Kaneo shows them. The board key matches in any case (`GateBolt/temper` is
`GateBolt/TEMPER`); the workspace name doesn't. A `*` as a whole side means
every one. With no `watch` key, it builds from all boards. An entry that matches
nothing, or a malformed list, stops the watcher, at start-up or later.

`temper boards` shows what it builds from. `temper boards <entry>...` checks each
entry, warns about In Progress or In Review cards on boards being dropped, and asks
before it saves (`--yes` answers for you). `temper boards --all` goes back to every
board, and also clears a malformed list. `temper status` shows what it builds from,
and a bad entry as broken. A running watcher picks up the change after its current
card, with no restart.

### Budgets

There is no total time limit. A card goes to Blocked when it runs past a limit
you set, or its fix rounds:

- **A stall time of 15 minutes unless a longer one is set.** A session that goes
  that long without any event it streams (a command, a result or a message) gets
  an Investigator, which says whether it is still working or stuck; a stuck one
  is stopped and retried once. `temper limits stall 30` sets it to 30 minutes;
  below 15, or off, it is 15. A running watcher picks the change up on its next
  cycle.
- **No cost limit unless one is set.** `temper limits cost 40` caps a card at $40,
  summed over all its sessions. It is checked before each session starts, so one
  session can run past it. A running watcher picks the change up from its next
  card.
- **3 fix rounds.** A fix the session starts itself (an unclean check, a red gate)
  is a round, and so is each time the watcher sends the card back: a failed land,
  red CI or a conflict with main.

Moving a card out of Blocked resets its budgets.

### Guardrails

**Run the watcher only on a dedicated Linux VM.** Card sessions run unsandboxed,
with your rights, so a card can do anything your user can. The watcher refuses
macOS. Sandboxing (TEMPER-1) is being built: [docs/sandbox.md](docs/sandbox.md)
sets up the VM and the image, but cards can't run in it yet, and the watcher refuses
to start while the sandbox is set to `incus`. What temper does about it:

- **CC Safety Net** ([kenryu42/cc-safety-net](https://github.com/kenryu42/cc-safety-net),
  pinned at 2.9.6, in strict mode) guards every card session's commands. The
  watcher installs it with `npm` when it first starts. It
  refuses destructive commands and reading secrets, including the key file, the
  watcher's state folder and its mirrors. temper adds rules to it: no `git push`
  in any form, and no `docker compose -p` aimed at another stack. If the hook
  fails, the command is refused.
- **temper's own guard** keeps what Safety Net can't express: `gh` only for the
  default-branch query, `temper-board` only for the card's own project and never
  its admin verbs, no Kaneo API calls but through `temper-board`, no cloud or
  deploy CLIs, no privileged Docker runs, no `temper` command, and writes only
  inside the card's worktree and the temp folder.
- **Only the watcher pushes**, never forced, and only from its own mirror. All
  its GitHub git (fetch, ls-remote, push) runs there, naming GitHub by its URL,
  with `gh`'s credential given on the command line. It takes a card's commits
  from the clone into the mirror with the clone's hooks and config programs off,
  and gates them in a scratch clone made from the mirror. So nothing a card
  writes in the clone's git config (a proxy, a URL rewrite, another remote) or
  hooks reaches GitHub, and the watcher refuses a clone whose config has any
  `http.*` key or a URL on a remote other than `origin`. Every git the watcher
  runs ignores global and system git config, with hooks and fsmonitor off.
- **Card sessions can't write the mirrors**, under
  `~/.local/share/temper-watch/mirrors/`: both guards refuse it, and it is never
  a card session's folder. The watcher checks a mirror before every GitHub call
  too: its config must hold only the keys `git init --bare` wrote, with no
  `alternates`, `commondir`, `gitdir` or `grafts` file and no symlink on its path.
  Otherwise the board waits with a note naming the mirror; remove it and the
  watcher rebuilds it on its next fetch.
- **The bot account** is the only Kaneo identity the watcher uses, with the
  `ai-snr-dev` role and no delete rights. Its file is denied to card sessions,
  and its session keys expire after a day.
- **The gates** it runs come from the default branch, so a card can't weaken
  them.
- **A project card that changes `.claude/`** (other than `.claude/temper.md`) or
  a `.mcp.json` goes to Blocked for you to review, since it would land with no
  pull request of its own. A ticket isn't checked: you review its pull request.
- **Docker containers and processes** a card started are removed when it ends.

Both guards match command text, so a script can get past them. They are guards,
not a sandbox.

### For your project

- **Gates** run as plain commands, in a fresh clone. Start the `Gates:` line with
  the install step, such as `npm ci`.
- **Tests hit the running app from a container**, with `docker compose run --rm
  e2e` against its service name, never `localhost`. No stack needs a host port, so
  stacks never clash. That holds when the app runs a service or needs one, such as
  a database. Otherwise the grill records a `No Docker` Constraint, and tests run
  the built program directly.
- **`.claude/temper.md`** gains a `Board:` line (the Kaneo project) and a
  `GitHub:` line (`<owner>/<repo>`). Only the board commands and the watcher read
  them.

## Uninstall

### Remove the watcher

On the VM:

```sh
temper uninstall
npm uninstall -g @gatebolt/temper
```

`temper uninstall` stops the watcher and deletes the keys it made in Kaneo (if Kaneo
can't be reached, they end by themselves within a day). Then it asks whether to delete temper's files
too: logs and transcripts, its copies of your repos, AI Snr Dev's sign-in, and its
cards' Docker containers, networks, volumes and images. It first names any work that
exists only on the VM. If you say no, a later `temper install` carries on where it was.

The tools, the plugins, the GitHub token in `gh`, your own Kaneo key file and Claude's
copies of the transcripts stay. It ends by saying where they are or how to remove
them. If no other VM uses AI Snr Dev, delete the account in Kaneo.

### Remove the plugin

On each machine that has it:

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

Your key file stays, on every machine that has one. To delete it:
`rm ~/.config/temper/kaneo`.

### Clean up each repo that used it

Uninstalling leaves every repo's own files as they were. In each one:

- **`.claude/settings.json`** — delete `temper@temper`,
  `mattpocock-skills@claude-plugins-official` and
  `superpowers@claude-plugins-official` from `enabledPlugins`, then commit. They
  stay listed after an uninstall.
- **`.claude/temper.md`** — delete it, then commit.
- **Worktrees and branches runs left behind** — run `/temper:cleanup` from the
  main checkout before uninstalling. It shows each one's PR and merge state,
  deletes the ones you name, and refuses any that still hold work, so you can
  save what you want first.
- **`.superpowers/`** — a build that stopped partway through can leave its
  workspace here. It's gitignored, so delete the folder.
- **The Kaneo project** keeps its `GitHub:` line until you edit its
  description. Without it, the watcher no longer builds that board.

## Workflows

Purple is Matt's skills or Claude Code's own, orange is Superpowers, green is
you, grey is temper. Where a step can end the run or send work back, its box says so.

### `/temper:work local`: a feature or an improvement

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

### `/temper:work local`: a bug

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

### `/temper:work local`: a refactor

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
    find["List every worktree<br/>number temper's: feat/ fix/ refactor/ chore/ worktree-"]:::temper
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

### `/temper:work kaneo` and `/temper:team`

They only write cards. Nothing is built until the watcher picks a card up.

```mermaid
flowchart TD
    pre["Startup<br/>Board: and GitHub: lines, Node, the Kaneo key file"]:::temper
    kind{"Which command?"}:::temper
    tgrill["The grill, in numbered rounds<br/>can offer a switch to /temper:team"]:::temper
    card["One card in Backlog<br/>Story, Bug, Chore, Improvement or Spike"]:::temper
    ready(["You answer Move it to Ready now?"]):::you
    init["An Initiative in Grilling"]:::temper
    pgrill["The grill, in numbered rounds<br/>draft cards appear in Backlog"]:::temper
    size{"One card or a tree?<br/>decided after the grill"}:::temper
    go(["You answer Go? once<br/>the card or tree moves to Ready"]):::you
    watch["The watcher builds it"]:::temper

    pre --> kind
    kind -- work kaneo --> tgrill --> card --> ready --> watch
    kind -- team --> init --> pgrill --> size
    size -- one card --> go
    size -- tree --> go
    go --> watch
    tgrill -. too big .-> init

    classDef you fill:#E1F5EE,stroke:#0F6E56,color:#04342C
    classDef temper fill:#F1EFE8,stroke:#5F5E5A,color:#2C2C2A
```

### The watcher

```mermaid
flowchart TD
    boards["Signed in as AI Snr Dev. Every 30 to 60 s<br/>read every linked board, fetch each clone"]:::temper
    upkeep["Upkeep of open PRs<br/>CI, main moved, merged or closed"]:::temper
    land["Land what is ready-to-land<br/>the watcher's own code, never Claude"]:::temper
    next["Next card: In Progress first,<br/>then the top of Ready, round-robin across boards"]:::temper

    subgraph card["A fresh claude -p session per card, guarded by CC Safety Net and temper's guard"]
        direction LR
        c1["plan and build<br/>Superpowers"]:::sp --> c2["check<br/>review panel"]:::temper --> c3["live test<br/>compose, or the built program"]:::temper --> c4["gates in a fresh clone<br/>ready-to-land"]:::temper
    end

    ticket["Ticket: gates, push the branch<br/>open a PR to main"]:::temper
    project["Project card: gates, squash-merge<br/>onto the project branch, Done"]:::temper
    wrap["Every epic Done, QA level 3 passed<br/>one PR from the project branch"]:::temper
    ci{"CI on the PR"}:::temper
    review["In Review, with the PR link"]:::temper
    back["Red CI, a failed land or a conflict<br/>back to In Progress, a fix round"]:::temper
    blocked["Over a budget, or needs you<br/>Blocked; the cards it blocks wait"]:::temper
    merge(["You review and merge<br/>merged: Done, closed: Backlog"]):::you

    boards --> upkeep --> land --> next --> card
    card --> land
    land --> ticket --> ci
    land --> project --> wrap --> ci
    ci -- green or no CI --> review --> merge
    ci -- red --> back
    land -.-> back
    back -.-> card
    card -.-> blocked
    back -.-> blocked

    classDef sp fill:#FAECE7,stroke:#993C1D,color:#4A1B0C
    classDef you fill:#E1F5EE,stroke:#0F6E56,color:#04342C
    classDef temper fill:#F1EFE8,stroke:#5F5E5A,color:#2C2C2A
```

### Side by side

| | local feature | local bug | local refactor | `/review` | `/cleanup` | kaneo | `/project` |
|---|---|---|---|---|---|---|---|
| Branch | `feat/[<ticket>-]<slug>` | `fix/[<ticket>-]<slug>` | `refactor/[<ticket>-]<slug>` | the one you're in | none of its own | `<kind>/<ticket>-<slug>` | `project/<ticket>-<slug>`, and `<kind>/<ticket>-<slug>` per card |
| You type a command | `/to-spec` | — | — | — | — | — | — |
| Last question | okay the task list | end of the grill | end of the grill | the intent | what to remove | Move it to Ready now? | Go? |
| Built by | Superpowers' build loop | `systematic-debugging` | temper, inline | nothing | nothing | the watcher, unattended | the watcher, a fresh session per card |
| Review seats | 5 | 6 | 6 | 6 | 0 | a Reviewer per task, then 6 | a Reviewer per task, then 6, per card |
| Fixes return to the gates | yes | yes | yes | no | no | yes | yes |
| Ends in | a pull request | a pull request | a pull request | a verdict | removed worktrees and branches, local only | a pull request | one pull request for the project |

The local feature route has five review seats rather than six because Superpowers' build loop
already ran the quality review on the whole branch. On the board, a Reviewer on
another model checks each task's diff, and then the Check runs the full panel on
the whole branch.

## The shared ending

Every command except `/review` and `/cleanup` finishes with the same two skills.

### `check`

1. **Gates.** Commit first, then run the repo's gate commands, recording the
   commit and each command's output. A red gate stops the run.
2. **The review panel, all at once.** Standards and spec from `code-review`,
   given the spec's path; standards are judged against the repo's rules plus
   recognised standards and the stack skills. Architecture from
   `architecture-reviewer`, which uses `codebase-design` and skips a diff with no
   code. Comments from `comments-reviewer`, which follows the repo's own comment
   rules; security from `security-review`, only when the branch touches a risky
   path; quality from `requesting-code-review` when Superpowers hasn't already
   run it. A light panel (used by board cards) seats Standards, Spec,
   Architecture and Quality.
3. **Fixes.** One fix agent receives every finding. Then back to the gates, and
   only the fixed findings are checked again. Two rounds on the same finding
   stops the run — a fix that needs fixing is bigger than a fix.
4. **Verify** with the repo's own command: pass, fail, or inconclusive.
5. **Decide.** Clean means the commit still matches the last gate run, the tree
   is clean, every gate passed, nothing in the spec is missing, no documented
   rule or recognised standard is broken, architecture found no framework
   breach, new circular dependency or layer-boundary import, security found
   nothing above Low, and verify didn't fail.

The security pass reports one of three outcomes: ran and clean, ran with
findings, or **not run** — with the reason. A review that found nothing to look
at counts as not run, never as clean. Not run on a risky path doesn't block the
pull request, but it's the first thing under Heads up in the description.

In `/review`, `check` never fixes anything and never loops.

### `finish`

Only when `check` comes out clean:

1. Write the description while `.scratch/` still exists. Its title and last line
   follow [Titles and trailers](#the-github-flow). It opens with a plain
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
| Branch | `feat/`, `fix/` or `refactor/` + slug, or + `<ticket>-<slug>` with a ticket (and setup's `chore/standard-tools`) | until `/temper:cleanup` removes it; the remote copy is yours |
| Spec, plan, research notes, baseline | `.scratch/<slug>/` | committed on the branch, deleted before the PR |
| Build ledger | `.superpowers/sdd/<plan>/` | Superpowers' own, gitignored, deleted when its build finishes |
| Repo config | `.claude/temper.md` | permanent |
| Kaneo key file | `~/.config/temper/kaneo`, on your own machine | permanent; mode 600 or 400 |
| AI Snr Dev's sign-in | `~/.config/temper/kaneo-bot`, on the VM | until `temper uninstall` deletes temper's files; mode 600 |
| Watcher settings | `~/.config/temper/watch.json`, on the VM | until `temper uninstall` deletes temper's files; optional: `stallMinutes` and `cardCostLimitUsd` (both set by `temper limits`; absent means no limit), `uploadLimitBytes`, `watch` (see [Limit a watcher to some boards](#limit-a-watcher-to-some-boards)), and `sandbox` (`"off"` or `"incus"`, default `"off"`, see [docs/sandbox.md](docs/sandbox.md)) |
| Watcher service | `~/.config/systemd/user/temper-watch.service` | until `temper uninstall` |
| Watcher state | `~/.local/state/temper-watch/` | until `temper uninstall` deletes temper's files: card budgets, open PRs, transcripts, `status.json`, Safety Net |
| Watcher event log | `~/.local/state/temper-watch/events.log` | the same; `temper logs` shows it |
| Watcher session log | `~/.local/state/temper-watch/sessions.jsonl` | the same as the event log; one JSON line per card session; `temper logs --sessions` shows it |
| Watcher mirrors | `~/.local/share/temper-watch/mirrors/<owner>/<repo>.git` | until `temper prune` (an unlinked repo) or `temper uninstall`; bare, the watcher's only, where all its GitHub git runs; card sessions can't write it |
| Watcher clones | `~/.local/share/temper-watch/repos/<owner>/<repo>` | the same; fetched from the mirror; a card's worktree and branch go once its work lands or its PR closes |

## Design decisions

- **Matt shapes, Superpowers builds.** Matt's grill and spec are the best thing
  available for deciding *what*; Superpowers' build loop — fresh agent per task,
  review after each, a ledger that survives a long session — is the best for
  *how*. temper doesn't rewrite either.
- **Features use `writing-plans`, not `/to-tickets`.** Superpowers' build loop
  reads one plan file, not a folder of tickets. `/to-tickets` isn't used by any
  temper command.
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
- **A wide refactor is a project.** The local refactor route stops when the change is too
  wide for one run. `/temper:team` plans it as Chores: add the new shape beside
  the old, move callers in batches, delete the old. They build on one project
  branch and end in one pull request.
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
that hand-off three ways: `/temper:work local` tells the feature build loop to hand back;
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
6. A run posts its progress lines unprompted. `/temper:review` on any branch is
   the cheapest check.
7. The sandbox setup in `docs/sandbox.md` works. Its steps haven't been run end to
   end.

## Not supported

- **Parallel builds.** One task at a time.
- **Refactors that can't land in green steps.** A wide change whose batches only
  pass together, on a shared integration branch.
- **GitHub or GitLab issue trackers.** Four things depend on local markdown:
  where tickets live, how status is recorded, how `code-review` finds the spec,
  and what gets deleted before the PR.
- **Chores, outside the board.** A docs or config change doesn't need a
  `/temper:work local` pipeline. A Chore card, from `/temper:work kaneo`
  or `/temper:team`, is the exception.
- **Hosts other than GitHub, for the watcher.** It opens pull requests with `gh`.
- **Merging by temper.** The watcher never merges a pull request into the default
  branch, and it doesn't rework a PR after your review.

## Files

```
temper/
├── .claude-plugin/          plugin and marketplace manifests
├── commands/
│   ├── setup.md
│   ├── review.md
│   ├── cleanup.md
│   ├── work.md              /temper:work: one piece of work, local or on the board
│   ├── team.md              /temper:team: grill a card or Initiative tree onto the board
│   └── board.md             /temper:board: check and fix a board's columns
├── skills/
│   ├── start/               worktree from main, branch named for the work
│   ├── baseline/            a refactor's before: the gates, caching off
│   ├── reshape/             the pin, then the move in green steps
│   ├── check/               gates, review panel, fixes, verify, the decision
│   ├── standards/           setup's pass 6: offer missing lint, format and type tools
│   ├── stack-skills/        pick up to four installed skills for the repo's stack
│   ├── finish/              clear .scratch, gate again, open the PR
│   ├── kinds/               the ask's kind and its grill questions, for work and project
│   ├── progress/            one-line updates while a run works
│   ├── work-feature/        a local feature or improvement: grill, then build after /to-spec
│   ├── work-bug/            a local bug: short grill, root cause, fix test-first
│   ├── work-refactor/       a local refactor: baseline, grill the seam, small moves
│   ├── work-kaneo/          one card on the board for the watcher
│   └── card/                one board card, built unattended
├── agents/
│   ├── architecture-reviewer.md
│   └── comments-reviewer.md
├── docs/
│   └── sandbox.md           the sandbox VM and the image cards' containers start from
├── lib/                     the watcher: board, cycle, land, PR upkeep, guard, Safety Net
│   └── vm/                  the temper command: install, status, update and the rest
├── bin/                     temper, and the helpers temper-board, temper-gates and others
├── scripts/                 the npm build, and the version bump for a release
└── test/                    node --test suites for lib/, bin/, scripts/ and these docs
    └── live/                the bot's path against a real Kaneo in Docker, opt-in
```

## Contributing

You need Node 22.21+ or 24+, and pnpm. After `pnpm install`, run `pnpm typecheck`,
`pnpm lint` and `pnpm test`. Pull requests don't raise the version: a
[release](#releasing) does.

The plugin runs the `.ts` files in `lib/` directly, so use only what Node can strip: no
enums, namespaces or decorators. The npm package holds JavaScript, which `pnpm build`
writes to `dist/`.

`pnpm test` uses a fake Kaneo, and deletes its temp folders when it ends unless
`TEMPER_KEEP_TEMP=1` is set. To check the bot's path against a real one, with
Docker running, run `node --test test/live/kaneo.live.mjs`. It uses throwaway
containers and made-up accounts, and takes a minute or two once the images are
pulled. `KANEO_IMAGE` picks another Kaneo release than the pinned one.

The role sessions have eval cases, two per role, in `evals/`. Run them on demand or before
a release, never in the gates: they need the network and cost model time.

```
claude plugin eval . --case 'role-*' --trust-plugin --scaffold --allow-tools Write Edit Bash --ablation none --max-cost-usd 20
```

`--scaffold` builds each case's tiny repo from its `scaffold.sh`, and the tool grants let the role
write its handoff and commit it. Each case stands in for the board with a note file holding the
card, then checks the handoff file's keys.

## Releasing

On GitHub: **Actions > Release > Run workflow**, on `main`, with patch, minor or major.
It runs CI, raises the version in `package.json` and `.claude-plugin/plugin.json`
through a pull request, approves CI on that pull request and merges it itself once it
passes, publishes `@gatebolt/temper` to npm, then tags the commit and creates the
GitHub release.

If a run fails, read its error, then choose **Re-run failed jobs**: it carries on
where it stopped. Pressing the button again makes the next version instead. Do that
when the error says so, as when `main` has changed meanwhile.

If a published version is bad, run
`npm deprecate @gatebolt/temper@<version> "<why>"`, then release a patch with the fix.
Don't unpublish it: npm never takes the same number again.

### Set it up once

1. On GitHub, in Settings > Actions > General > Workflow permissions, turn on "Allow
   GitHub Actions to create and approve pull requests". For a repository in an
   organisation, it is usually greyed out until you turn on the same setting in the
   organisation's Settings > Actions > General first.
2. In Settings > Environments, create an environment named `npm`. Under "Deployment
   branches and tags", choose "Selected branches and tags" and add a rule for the
   branch `main` only. Do this before the first press of the button, as GitHub makes a
   missing environment by itself, without limits.

   npm can't be limited to a branch, so only this and step 4 together keep a changed
   `release.yml` on another branch from publishing; the file can't do that alone.
3. Publish the first version by hand, since npm can only trust a workflow for a
   package that exists. From a clean, up-to-date `main`, signed in to npm as
   `gatebolt` (`npm whoami` shows it):

   ```
   pnpm install --frozen-lockfile
   pnpm build
   npm publish
   ```

   Build first: npm checks the `bin` file before its own build step runs, so without
   `dist/` it warns "No bin file found at dist/bin/temper". npm asks for a one-time
   password if the account uses two-factor sign-in.

   After this first publish, npmjs.com may show a "0.0.0-stage" placeholder version
   and a "Validating" status for a while. Both are normal.

   Then tag the commit with the version in `package.json`. For 0.0.1:

   ```
   git tag v0.0.1
   git push origin v0.0.1
   ```

4. On npmjs.com, in the settings of `@gatebolt/temper`, add a
   [trusted publisher](https://docs.npmjs.com/trusted-publishers) for GitHub Actions:
   organisation `gatebolt`, repository `temper`, workflow filename `release.yml`
   (don't rename it), environment `npm`, and `npm publish` as an allowed action.
5. Make a release with the button within 2 days, or npm drops the trusted publisher.
   It gets the next number: 0.0.2 after 0.0.1, with patch.
6. A VM already on 0.19.0, from before the version numbers started again, never
   moves to 0.0.1 by itself: `temper update` installs only a higher version, and
   the nightly update that `temper auto-update on` sets up sees 0.0.x as older and
   does nothing. Once, on each such VM, run:

   ```
   npm install -g @gatebolt/temper@0.0.1
   temper start
   ```
