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
| Gates, refactor steps, review panel, proposing, progress updates | temper | `start`, `baseline`, `reshape`, `check`, `finish`, `progress`, `kinds`, `standards`, `stack-skills`, and two agents: `comments-reviewer`, `architecture-reviewer` |

The rule behind every choice: if a skill already does the job, use it. temper
has exactly two agents of its own. `comments-reviewer` exists because the only
existing comments pass rewrites code instead of reviewing it.
`architecture-reviewer` exists because the architecture check has to report,
never edit.

Cards on a board are built by temper's own code and a team of Claude sessions, one
role each: see [The team](#the-team).

## Requirements

- **Claude Code**, with the [GitHub CLI](https://cli.github.com) signed in, in a
  repo with a GitHub remote.
- Four plugins, which installing temper brings in: **`mattpocock-skills`** and
  **`superpowers`** from Anthropic's official marketplace, and the Tech writer's
  **`plain-english-content`** and **`avoid-ai-writing`**, each from its own
  marketplace at a pinned commit. temper declares all four as dependencies, and
  enabling temper for a repo enables them there too.
- **For `/temper:project` and `/temper:board`:** Node 26+, a Kaneo board and its key
  file (see [Board work](#board-work)). They run anywhere, macOS included.
  `/temper:board` needs the key file and no watcher.
- **For the watcher:** a dedicated Linux VM with systemd, and on it:
  - Node 26+, with npm, from
    [NodeSource](https://github.com/nodesource/distributions) (Ubuntu's own package
    is too old, and with it temper only says which Node it needs):

    ```sh
    curl -fsSL https://deb.nodesource.com/setup_26.x | sudo bash -
    sudo apt install -y nodejs
    ```

  - `git`, and `gh` 2.50 or newer, from
    [GitHub's apt repository](https://github.com/cli/cli/blob/trunk/docs/install_linux.md).
  - [Claude Code](https://code.claude.com/docs/en/setup) 2.1.324 or newer, signed in.
  - Docker, only if your repos' tests use it.

  temper installs none of these. `temper install` checks them and says how to fix
  what is missing.

If any of them is missing anyway — turned off by hand, or temper came from a
marketplace that doesn't allow dependencies from other marketplaces — `/temper:setup`
stops and says what to install, because a command that loads a skill which isn't
there improvises the method instead of failing.

**pstack is deliberately not used.** Its session-start hook tells every session,
in every repo, to treat `poteto-mode` as the entry point for all engineering
work — and re-injects that after every compaction, so the longer a temper run
goes, the louder it gets.

## Install

```
/plugin marketplace add OpenHands/extensions@a98e22f5b2a75c10cd11ca4191575b3b940974b7
/plugin marketplace add wshobson/agents@9b7e23a38c2224c4e5d04bcda73b690a529f9e97
/plugin marketplace add gatebolt/temper
/plugin install temper@temper
```

That installs the four plugins along with temper. The first two lines add the Tech
writer's marketplaces, each at the commit temper pins: without them those two
plugins can't install, and neither can temper. A pinned commit needs Claude Code
2.1.324 or newer.

`mattpocock-skills` and `superpowers` come from `claude-plugins-official`. Claude
Code registers that marketplace the first time it starts interactively; if it isn't
there, add it first with `/plugin marketplace add anthropics/claude-plugins-official`.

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
> claude plugin marketplace add OpenHands/extensions@a98e22f5b2a75c10cd11ca4191575b3b940974b7
> claude plugin install plain-english-content@openhands-extensions
> claude plugin marketplace add wshobson/agents@9b7e23a38c2224c4e5d04bcda73b690a529f9e97
> claude plugin install avoid-ai-writing@claude-code-workflows
> ```
>
> The last two are the Tech writer's skills. Each marketplace is added at the commit
> whose files were read in full, and nothing updates it. When one is at another
> commit, `temper status` says so and gives the commands to run.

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
writes the file. It proposes removing an existing `- Build:` line, since temper
no longer reads it. Its last pass, `temper:standards`, is described below the
example.

```markdown
# temper

- Install: pnpm install --frozen-lockfile
- Gates: pnpm install --frozen-lockfile; pnpm typecheck; pnpm lint; pnpm test
- Risky paths: packages/auth/** (the ledger skill); packages/db/drizzle/** (none)
- Verify: pnpm test:live
- Commits: lowercase description only, at most 80 characters
- Board: kaneo project <id>
- GitHub: <owner>/<repo>
```

Commit it, so every worktree has it. temper keeps its settings in its own file, so
the repo's `CLAUDE.md` never has to mention a workflow. There's no need to run
`/setup-matt-pocock-skills`: each run tells Matt's skills to write to `.scratch/`.

Install, Gates, Risky paths, Verify and Commits each take `none` rather than being left
empty, so a repo with no gates says
so instead of silently passing. Install is the one line that sets up a fresh
checkout: the watcher runs it in a card's worktree before the team starts. The gates
run in a fresh clone, so Gates starts with the same install step. Separate several
commands with `; `. Run setup again whenever those change; it shows what it would
change rather than overwriting, and adds an Install line, or an install step at the
start of Gates, to a file that lacks it.

The watcher also needs `.claude/skills/qa/SKILL.md` in the repo, for every card but a
[docs-only Chore](#docs-only-chores). You write it: it says how to start and reach the
product, and the team's QA follows it. temper only checks that the file is there, so its
shape is up to you. For a web app, it could be:

```markdown
---
name: qa
description: How to start this app and try it. Use when testing a change as a user would.
---

# Try the app

1. Start it: `docker compose up -d --wait`. It is ready when that command returns.
2. Reach it from a container: `docker compose run --rm e2e`, at `http://web:3000`.
3. Sign in as `demo@example.com` with the password `demo`, from `seed.sql`.
4. Stop it: `docker compose down -v`.
```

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
Not checked; it never stops a run. The local feature, bug and refactor routes load the
writing side before they build.

## How to use it

One command does one piece of work: **`/temper:work <ask>`**. It builds it in
this session and ends in a pull request. It first asks what kind of work it is,
then takes the feature, bug or refactor route below. To put work on the board
instead, use `/temper:project`, which writes one card or an Initiative tree.
`/temper:work` refuses a `.claude/temper.md` with a `- Build:` line, since temper
no longer reads it: delete the line.

**Start every command from the repo's main checkout, on `main`, with a clean
tree** — except `/temper:review`, which runs inside the worktree it's reviewing,
and `/temper:cleanup`, which runs from the main checkout on any branch or from
inside the worktree you want gone. temper creates the worktree and the branch
itself. `/temper:project` only writes cards, so it makes no worktree: see
[Board work](#board-work).
`/temper:board` runs from anywhere, on any branch, and makes no worktree either;
`fix` needs you to be inside the repo.

### Build something new

```
/temper:work add CSV export to the audit page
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
/temper:work the drift score inverts on renames
```

Four questions — the symptom, what should happen, how to reach it, what's out —
then nothing more. It finds the root cause, fixes it test-first, checks it and
opens the PR. If three fixes in a row fail, it stops: that's a design problem,
not a bug, and it says so.

### Reshape code without changing what it does

```
/temper:work pull the scoring rules out of reconcile.ts
```

It checks first that the tests pass, then grills you about the seam. Before
anything moves, it confirms the tests actually cover the code that's moving — a
green suite over untested code proves nothing. Then it moves the code in small
steps with the tests green after each.
**Narrow refactors only**: if the grill finds the change fans out across the
codebase, the run stops and points you to `/temper:project`, which plans it as an
Initiative with Chores for [the watcher to build](#how-a-project-is-built).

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

For work you hand off and walk away from. `/temper:project` grills the work and
writes it as cards on a Kaneo board (an open-source kanban you host). It never
builds anything, and it runs anywhere, macOS included. The watcher, a service on a
Linux VM, is the only builder: it turns the board's Ready cards into GitHub pull
requests. Merging into main is always yours. It builds
[single cards and whole projects](#what-temper-builds-today), but no Spikes yet.

### Before you start

1. **Create the key file** on each machine where you run the commands (see
   [The key file](#the-key-file)).
2. **Make the AI Snr Dev account** in Kaneo, once (see
   [The AI Snr Dev account](#the-ai-snr-dev-account)).
3. **Run `/temper:setup`** in the repo. It links the repo to a Kaneo project,
   invites AI Snr Dev, and adds `Board:` and `GitHub:` lines to
   `.claude/temper.md`. Write `.claude/skills/qa/SKILL.md` too. Commit both files
   and get them onto the default branch on GitHub: the watcher reads them there.
4. **Install the watcher** on the VM, once (see
   [The `temper` command](#the-temper-command)). It finds every linked board
   itself, so for a new repo you only add it to the
   [GitHub token](#before-you-run-the-watcher).

### The key file

On your own machine, `/temper:setup`, `/temper:project` and `/temper:board` act
as you. They read the Kaneo URL and your API key from `~/.config/temper/kaneo`,
two lines:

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

### `/temper:project`

```
/temper:project add a health endpoint
/temper:project a small service that shortens links, with an admin page
```

It grills an ask into one card or an Initiative tree, and settles which before it
drafts any card. It first settles the ask's kind (bug, improvement, feature,
refactor, new app or research) and asks that kind's questions, and switches kind
if the grill shows it was something else.

The grill asks in rounds. Each round lists every open question at once,
numbered, each with a recommended answer. Answer by number; a number you skip
takes its recommendation, and "yes" takes them all. Facts it can find in the
repo or a library's docs, it finds itself.

With no argument it resumes a grill still in Grilling.

#### One card

An ask fits one card when it runs to about 400 hand-written lines or less,
doesn't split into pieces that could ship on their own, and needs no design step.
An ask that passes that test, most often a bug, an improvement or research,
becomes one card: a Story, Bug, Chore, Improvement or Spike, with no parent. The
Initiative the grill started in moves to Done, noted *Became a single card*.

1. **The card.** It writes the card in Backlog: acceptance criteria numbered from
   C1, Constraints, Out of scope, and the rest its type needs.
2. **Ready?** It asks once whether to move the card to Ready. In Ready, the card is
   built when its turn comes; only a Spike goes to Blocked for now. In Backlog, it
   waits until you move it.

If the grill then shows the work is too big for one card, it offers to grill it
as an Initiative tree instead, and reuses the same Initiative.

#### An Initiative tree

For work bigger than one card: an Initiative, its Epics and their cards. temper builds it
[as one project](#how-a-project-is-built).

1. **The grill.** The Initiative sits in Grilling with the grill record and is
   labelled `kind:<kind>`; the draft cards appear in Backlog as you go.
2. **The design.** A new app, a wide refactor, or a feature that changes the data
   model, a public API or a cross-module interface gets a design step first: a
   `## Design` section on the Initiative and an explicit "Design OK?". temper's Architect
   starts from it. The project's last ticket, `Record the architecture`, writes
   `docs/architecture.md` and any ADRs from what was built.
3. **The tests.** Each Epic with more than one ticket gets a QA card, and the project gets one
   last one. The grill writes their tests with you, step by step: what is done, and what is
   seen. It asks about every vague word.
4. **The "go".** The command checks the tree with temper's own code, and shows you the cards, their
   order and the tests. You approve all of it once. The cards move to Ready and the Initiative to
   In Progress, and the command ends there.

A wide refactor is planned here as Chores: add the new shape beside the old, move
callers in batches, delete the old.

A new app's first epic is Foundations, whose first card brings the `Gates:` line
up to standard. An existing repo gets that Story too when its `Gates:` line falls
short. A repo without a [QA file](#set-up-a-repo) gets a card before that which writes one.
You merge its pull request.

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
- **Let temper merge into project branches.** In each repo's settings on GitHub, keep both "Allow
  squash merging" and "Allow merge commits" on. temper squashes a ticket into its project's branch,
  and keeps main's history with a merge commit. A rule on `project/**` that asks for a pull request,
  a review or a linear history stops it.
- **Card sessions share the watcher's Linux user.** The guards below keep a card
  from the token and from the watcher's own files by matching commands, which a
  script can get past: give the VM nothing that user shouldn't have.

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
for AI Snr Dev's sign-in and the GitHub token, and tests them. It adds a plugin that
is missing and switches on one that is switched off. Then it saves the token and the
sign-in, and starts the `temper-watch` service. With `--paused` no card is built until
`temper resume`.
Run it again at any time to repair the setup.

- **`temper status`** checks everything the watcher needs, says how to fix what is
  broken, and shows who the watcher acts as and what it is doing. It exits with 1
  when something is broken.
- **`temper logs`** shows the last 50 lines, then new ones until Ctrl-C.
  `temper logs LINK-20` shows only that card. `--no-follow` ends after the last line.
  `temper logs --sessions` shows one row per card session instead (ticket, type, minutes,
  role and outcome, tokens per model and cost), and takes a ticket and `--no-follow` the same way.
- **`temper tree`** draws the agents of one session as a tree, marked ✓ done, ⏳ running
  or ✗ failed, and draws it again every 2 s until the session ends or you press Ctrl-C.
  On the VM each role's session counts as a build of its own.
  `temper tree LINK-20` shows that card's latest one, `temper tree --list` numbers the
  20 most recent builds (and any running build older than those), and
  `temper tree <number>` opens one of them. It also runs on
  your Mac, from inside a repo, for the builds of that repo and its worktrees.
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
  one the watcher attached. On a split card, the sessions of a part are then on its
  sub-ticket: `temper session KAN-2`. A session over the watcher's 200 MB size limit is not
  read. It also runs on your Mac, unredacted, for the builds of the repo you're in.
- **`temper rotate github`** asks for a new GitHub token, with
  [the same permissions](#before-you-run-the-watcher). The watcher uses it at once.
  Then delete the old token on GitHub, as it tells you.
- **`temper rotate kaneo`** asks for AI Snr Dev's new password. Change it in this order:
  1. `temper pause`.
  2. Wait until `temper status` says `Building: nothing`.
  3. Change the password in Kaneo.
  4. `temper rotate kaneo`, which restarts the watcher.
  5. `temper resume`.

  Otherwise the card being built stops and goes to Blocked: the old password stops
  working at once, and each role signs in with it. `--now` doesn't wait for that card,
  and cuts it off as [`temper stop`](#pause-it-or-stop-it) does. To change the Kaneo URL
  or the email instead, run `rm ~/.config/temper/kaneo-bot`, then `temper install`.
- **`temper boards`** ([limit a watcher](#limit-a-watcher-to-some-boards)) shows the boards the watcher can see and which it builds from.
  `temper boards GateBolt/TEMPER` builds from only those, and `--all` from every one.
- **`temper auto-update on`** or **`off`** sets whether the VM updates itself each
  night, as [Update it](#update-it) says. `temper auto-update` says which is set.
- **`temper limits`** shows the stall time, the cost limit per card and the context limit.
  `temper limits stall 30` sets how long a role is quiet before temper looks at it, and
  how long it waits before each next look: any whole number of minutes from 1. `off`
  means the default, 15. `temper limits cost 40` stops building a card once its sessions
  have cost $40 (type it without a `$`), and `off` removes that limit.
  `temper limits context 150000` sets how full a role's memory may get, in tokens: any
  whole number from 100000. `off` means the default, 200000. A running watcher uses new
  limits from its next card. See [Budgets](#budgets).
- **`temper prune`** lists what is left on the VM of unlinked repos, and of cards that
  are Done or deleted in Kaneo, and asks before it deletes it. It keeps, and names,
  anything with work that GitHub doesn't have.

#### Pause it or stop it

| | `temper pause` | `temper stop` |
|---|---|---|
| The card being built | is finished | is cut off, and goes to Blocked |
| A pull request being opened | is opened | is opened after `temper start` |
| New cards | wait | wait |
| Open PRs | are still followed | are not followed |
| After a reboot | still paused | still stopped |
| To undo it | `temper resume` | `temper start` |

`temper stop` shows each step once it is done:

```
TEMPER-200 is being built: the Engineer is on task 2.
Stopping the Engineer... stopped.
Saving its unfinished work... saved on the branch and on GitHub.
Writing PROGRESS on the card... written.
```

Then it says that temper is off, where the card is and how to go on with it:
`TEMPER-200 is in Blocked. To go on: type temper start, then move the card to Ready.`
A step that failed says so, and why. Ctrl-C doesn't keep temper on: it stops all the same.

A card that is cut off is not built again by itself: move it to Ready, and temper goes on
where it stopped. If Kaneo can't be reached at that moment, the card stays In Progress and
goes to Blocked after the next start.

`temper start` ends with the cards that wait for you and what each one needs, such as
`Waiting for you: TEMPER-200 (move it to Ready), TEMPER-198 (answer its question).` It
waits up to 30 seconds until the watcher has read the boards. A board that it couldn't
read has a line of its own, `Not read:`, with the reason, and its cards aren't listed.
`temper status` shows the cards in its `Blocked:` line. "See the card" means that temper doesn't know what the card
needs, or that Ready and an answer are not enough. While temper is off, `temper resume`
ends a pause and tells you to type `temper start`.

Cards that wait for you in Blocked, or that you put on hold, keep their place: see
[After a restart or a crash](#after-a-restart-or-a-crash).

#### Update it

```sh
temper update
```

It waits for the card being built, then updates temper, Superpowers and Matt's
skills, and starts the watcher again. Cards that wait for you keep their place, as
after [any restart](#after-a-restart-or-a-crash). It also adds a plugin that is missing and
switches on one that is switched off. It never moves the Tech writer's two plugins:
when one is at another commit than temper pins, it warns and gives the commands to
run. When temper is the newest already, it leaves the plugins as they are.
`--now` cuts the card off instead, and it goes to Blocked with a NEEDS YOU comment. It
shows each step, as [`temper stop`](#pause-it-or-stop-it) does. A pull request being
opened is opened after the next start. Plain `npm install -g` leaves all four plugins as
they are, and a card being built then may use files from both versions.

Each VM also runs `temper update` by itself each night after 03:00, waiting for the
card being built. When that card waits for your usage limit to reset, or its role is quiet and
can't be looked at before then, the nightly run gives up, and the next night tries again.
A version with a new first number (1.0.0) is left for you to install with `temper update`.
`temper status` shows the last run and the next, and `temper logs` the history
(`auto-update:` lines). `temper auto-update off` stops it, and `temper auto-update on`
starts it again.

Some versions change what a plan must hold, such as the `- Proof:` line that each task now
needs. A card whose plan is older then stops with a message, also one that is Blocked or on
hold, and a finished one with an open pull request that gets a comment. Before such an update,
finish the cards and merge their pull requests, and run `temper auto-update off` on each VM so
that it doesn't update at night until then.

If you install temper again under another Node (as with nvm or fnm) or in another
global npm folder, run `temper install` after it. The service runs the old copy until
then, and `temper update` changes nothing and says so.

To go back from a bad version (`npm view @gatebolt/temper versions` lists them all):

```sh
npm install -g @gatebolt/temper@<the old version>
temper start
```

If `temper status` then doesn't show the watcher running on the old version, run
`temper stop`, then `temper start`. Superpowers and Matt's skills aren't rolled back.

### How the watcher works

Every 30 to 60 seconds the watcher reads every linked board and fetches each repo
from GitHub into its own bare mirror, under `~/.local/share/temper-watch/mirrors/`.
From the mirror it keeps a clone of each repo, under
`~/.local/share/temper-watch/repos/`, where cards are built. It builds one card at
a time, with a [team](#the-team) of Claude sessions. Open pull requests are followed on
every round, also while a card is being built.

- **Order.** Ready cards, top of the column first: drag a card up to have it built
  sooner. Across boards, it goes round-robin. A card waits until its blockers are Done.
  One that waits for a [sub-ticket](#when-a-card-is-too-big) is free once that is Done. It
  is then built from main, which doesn't have the sub-ticket's code until you merge the parent.
  A finished pull request that [needs a fix](#when-something-goes-wrong) or has
  [new comments](#comment-on-a-finished-pull-request) comes before any new card. So does a
  card that goes on after your answer or a move to Ready. All of them wait for the card
  being built.
  A card found In Progress that temper neither builds nor holds, as after a restart or
  when you drag a new card there, goes to Blocked first. Some go on by themselves: a stopped
  card that was moved there, by you or by temper, and had not started again, a card that
  the team had finished, and a QA card or a ticket from a comment whose result was on
  the card already. Move a card that went to Blocked to Ready, and temper
  [goes on where it stopped](#after-a-restart-or-a-crash), or builds a new card.
- **Acting as AI Snr Dev.** The watcher won't start without a working bot login,
  and never falls back to your key. It skips any board where the bot doesn't have
  exactly the agreed rights.
- **Keys.** The watcher makes its own Kaneo keys, one for itself and one for each role's
  session. Each lasts a day, and it replaces and deletes them by itself. Their names
  start with `temper-` and a short code for the VM. It never touches another VM's
  keys, or yours.
- **Assignee.** AI Snr Dev while it builds. At In Review, Blocked or Done the card
  is handed to whoever said go, else the card's creator, else the workspace owner.
- **Transcripts.** Each session's transcript is kept on the VM until `temper uninstall`
  deletes it, under `~/.local/state/temper-watch/transcripts/<TICKET>/`. A gzipped copy
  and a readable record, with known secrets replaced by `[redacted]`, are attached to
  the card and linked from its REPORTS comment. That needs Kaneo's file storage (S3); if
  Kaneo refuses a file, the card goes to Blocked. A copy over `uploadLimitBytes` in
  `watch.json` (default 10 MiB) is split into parts, `<session id>.jsonl.part1of3.gz`
  and so on. The parts are one gzip stream cut in pieces: download them all, join them
  in order, then unzip, `cat <id>.jsonl.part{1..3}of3.gz | gunzip > <id>.jsonl`. Claude
  Code keeps a copy of its own in `~/.claude/projects`, which temper never deletes.
- **Pausing.** Add the `Paused` label to an Initiative: temper finishes the card that it is
  building, then builds and merges nothing more of that project until you remove it.
  `temper pause` pauses every project.
- **Time entries.** After every role's session and every land, the watcher logs a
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
- **Follow-ups.** A comment you leave on a Done card becomes a follow-up card in
  Backlog, an Improvement. It is outside any project. Put it under the Initiative and in Ready
  to have it built with the rest. An `Answer:` on a Done card makes one too: write answers while
  the card is in Blocked. A comment on a [sub-ticket](#when-a-card-is-too-big) makes no card.

#### What temper builds today

temper builds a single card into a pull request to main, and [a whole project](#how-a-project-is-built)
into one pull request for all its cards. A card's type decides who works on it:

| Card | Who works on it, in order |
|---|---|
| Story, Improvement or Chore | [the whole team](#the-team), starting with the Architect |
| Bug | the Investigator, who finds the cause. Then the Tech lead and everyone after. The Architect works before the Tech lead only when the fix changes the structure. When a first fix didn't help [a test of a project](#how-a-project-is-tested), the Tech lead starts, and finds out why |
| Chore with the label `docs-only` | [the Tech writer, then the Check](#docs-only-chores) |
| QA card | [QA, which runs the e2e tests on the card](#how-a-project-is-tested) |

The team also [fixes what goes wrong](#when-something-goes-wrong) on the way, and
[splits a card that is too big](#when-a-card-is-too-big).

- **A Bug** starts with a command that fails because of the bug. The Tech lead plans the fix
  from it, and the Engineer turns it into the first failing test. The Investigator asks you
  when it can't make the bug happen, or when the docs or the tests show that the behaviour is
  intended. The card then lists what it tried. Answer, and it tries again. When it isn't a bug
  after all, move the card to Done, and close its draft pull request if there is one. When a test of a
  QA card led to it, put that test right first.
- **A Chore** changes no behaviour, so its tests pass before the first change and after the last.

Once temper has started a card, it goes on as the type it was started as, also when you change
its type label. Only the title of the pull request follows the label as it is when temper lands
the card.

temper doesn't build these:

- **A Spike** goes to Blocked until TEMPER-154, research cards. The card says what you can do
  until then.
- **A card with no `type:` label** is never built. One in Ready goes to Blocked, and
  the card says to give it a label.
- **An Epic that is not directly under an Initiative** goes to Blocked with its cards unbuilt. The
  card asks you to put it under one.

TEMPER-154 and the other number like it in these docs are cards on temper's own board,
which you can't open. Each is work on temper that isn't done yet:

- TEMPER-1: a sandbox for the team's sessions
- TEMPER-154: research cards, so that a Spike gets its answer

A card is built only when all of these are there:

- on the card, a `## Acceptance criteria` section with checkboxes numbered in order
  from C1, such as `- [ ] C1: the export has a header row`
- in the repo's `.claude/temper.md`, an `- Install:` line and a `- Gates:` line (either
  can say `none`)
- in the repo, `.claude/skills/qa/SKILL.md`. A docs-only Chore doesn't need it

The watcher reads both files from the default branch on GitHub, or from the project branch for a
ticket of a project, never from the card's branch. When something is missing, the card goes to
Blocked before anything is built.

#### How a project is built

You plan a project with [`/temper:project`](#an-initiative-tree). One "go" then starts all of it.

```
 Go
  ▼
 The Architect designs the whole project
  ▼
 Each ticket: its own small design, built and tested by the team,
 its own small pull request, which temper merges into the project branch
  ▼
 The last ticket of an Epic is Done ──► the Epic's QA card: its e2e tests
  ▼
 Everything else is Done ──► the last QA card: all e2e tests again
  ▼                          a test fails: a Bug card, a fix, and the tests again
 One last pull request to main ──► you merge it, or comment: a ticket, and the tests again
```

| Card | What it does |
|---|---|
| Initiative | The whole project. Its design is attached to it, and so is the last pull request |
| Epic | A group of tickets. temper never builds it. It is Done when all its cards are |
| Story, Improvement, Bug, Chore | A ticket. The same people build it as [a single card](#what-temper-builds-today) |
| QA card, `type:qa` | Tests the tickets of its Epic together. An Epic with one ticket has none |
| The last QA card | Directly under the Initiative. Stands for the tests of every Epic, run once more at the end |

**The project branch** is `project/<ticket>-<slug>`, made from main. Each ticket starts from it, so
it has the work of the tickets before it. Where these docs say main, read the project branch for a
ticket of a project. After each ticket temper brings the newest main into it, once the gates pass
on the two together. When they don't go together, temper makes a Chore for it, and the team
settles it. temper never merges anything into main.

**What waits for what:**

- A ticket waits for the cards that block it, and for those that block its Epic.
- A QA card waits for every other card beside it. A card of your own without a `type:` label counts
  too: temper never builds it, so move it to Done or take it out of the project.
- A Blocked ticket holds up only what waits for it. The rest of the project goes on.
- An Epic or an Initiative in Blocked holds up every card below it.
- With the label `Paused` on the Initiative, temper finishes the card that it is building. Then it
  builds nothing and merges nothing in the project until you take the label off. On an Epic, the
  label does the same for the cards in it.

**When you are asked.** The card goes to Blocked and [says what you can do](#when-a-card-stops):

| Where | When |
|---|---|
| Initiative | A QA card is missing. The Architect has a question about the design. The last pull request can't open or be made ready, comments on it can't be read, or its checks stay red after two fixes. main still doesn't go in after its Chore. main itself is broken |
| Epic | It has no cards, or it is not directly under an Initiative |
| QA card | temper can't read its tests, or it isn't linked to all that it tests. QA has a question. A test [fails for the third time](#how-a-project-is-tested) |
| Ticket | As on any card. Also when it can't follow the project's design, or when [your comment](#comment-on-a-projects-pull-request) isn't clear |

Two kinds of small pull requests wait in In Review instead, for you to merge into the project
branch: one with a comment on it that is still open, and one that changes what Claude Code loads,
in `.claude/` or `.mcp.json`. In a repo without a [QA file](#set-up-a-repo), the first ticket writes
that file, so you merge one near the start. A change of `.claude/temper.md` doesn't wait for you.

**The last pull request** opens when every card of the project is Done. It says what you get and
whether all e2e tests passed, and lists each ticket with its small pull request, the bugs fixed on
the way and what the reviews left open.

- The Initiative moves to In Review once GitHub's checks are green, or once two looks have found
  none. Merge the pull request, and it moves to Done. Close it, and it moves to Backlog.
- For a change, [comment on it](#comment-on-a-projects-pull-request): temper makes a ticket of your
  comment. Or make a card in Ready under the Initiative yourself.
- While a card of the project is not Done, the pull request is a draft, where your GitHub plan has
  drafts, and the Initiative is in In Progress. So it is after a comment or a new card of yours,
  when main doesn't go together with the project, or after red checks. For red checks temper makes
  a Bug card. After each of these the last QA card runs all e2e tests again, but not after a comment
  that asks for no change. When you moved that card to Done yourself, it stays there after your
  comment or your card: move it to Ready to have the tests run.

#### How a project is tested

When the other cards of an Epic are Done, QA runs the tests on the Epic's QA card, on a fresh
checkout of the project branch. It goes by the tests, your [QA file](#set-up-a-repo) and the docs,
and not by the design or the plan. It does each step in full, however long that takes: one command
may run for up to 3 hours. When a step fails, QA leaves out the later steps of that test. What it
didn't see is never a pass. The last QA card runs the tests of every Epic again, and then its own.

Each run is a new comment on the QA card. The screenshots are attached to the card's REPORTS comment:

```markdown
## Run 1: failed

| Test | Result | Failed at | Expected | Saw | Bug card |
|---|---|---|---|---|---|
| J1: A click is counted | fail | step 3 | It prints `clicks: 1` | It printed `clicks: 0` | [KAN-19: Bug: A click is counted fails at step 3](https://kaneo.example.com/dashboard/workspace/w1/project/p1/task/t19) |
| J2: A deleted link is gone | pass |  |  |  |  |

Tested: commit 4f2a91c, 30 December 2026, 14:05 UTC
Screenshots: j1-step-3.png
```

- **All tests pass.** The card moves to Done. When a ticket was added meanwhile, the card moves to
  Ready instead, and tests again after that ticket.
- **A test fails.** Each failed test gets a Bug card of its own, and wrong docs get a docs-only
  Chore. The Bug card has what the terminal printed, when QA saved it. temper starts on them without
  asking you. The QA card waits in Ready, and then runs all its tests again.
- **The same test fails again.** It gets a second Bug card. The Tech lead first finds out why the
  first fix didn't help, and temper writes that on the card. For docs there is a second Chore,
  without that look.
- **It fails a third time.** The QA card goes to Blocked and names both cards that were made
  for it. Your `Answer:` stands on the next one. Or fix it on the project branch yourself, or change the
  test when that is what is wrong, and move the QA card to Ready. Each of these gives the test two new
  tries. Or move the card to Done, and temper goes on although the test failed.

When you stop temper while QA tests, or it restarts, the QA card goes to Blocked. Move it to Ready, and
it runs all its tests again.

<details>
<summary>A Bug card that temper makes</summary>

~~~markdown
Found by: [KAN-14: QA: e2e test of Short links](https://kaneo.example.com/dashboard/workspace/w1/project/p1/task/t14) (run 1, J1)

Try: 1 of 2

## Steps to reproduce

### J1: A click is counted

Start: the app is running, with no links in it

| Step | Do | Expect |
|---|---|---|
| J1.1 | Run `linkctl add https://example.com` | It prints a short code |
| J1.2 | Open the short link in a browser | example.com opens |
| J1.3 | Run `linkctl stats <code>` | It prints `clicks: 1` |

## Expected

```text
It prints `clicks: 1`
```

## What happened

```text
It printed `clicks: 0`
```

## Evidence

Tested: commit 4f2a91c, 30 December 2026, 14:05 UTC

Screenshots: `j1-step-3.png`

QA's whole report of this run is in the REPORTS comment of the card above.

## Earlier tries

none

## Acceptance criteria

- [ ] C1: J1 passes from step 1 to the last step
~~~

</details>

#### Comment on a project's pull request

On the project's last pull request, and on a small one that is merged, temper makes a ticket of what
you write. On a small one that is still open,
[the team of that ticket](#comment-on-a-finished-pull-request) reads it.

Say these three things in plain words, and temper seldom has to ask:

1. **Where:** the page, the command or the message. A comment on a line of code says it already.
2. **What happens now.** temper can often find this in the code.
3. **What should happen after.** Only you can say this. temper takes it from your words and never
   guesses it.

Before anything is built, the Tech lead reads your comment and the code. The ticket then says what
temper understood, where each part comes from, and how it will be tested. For example:

```markdown
Asked on: pull request 44 (comment-2101234567)

https://github.com/acme/links/pull/44

You asked:

> ```text
> The error for a wrong link should say which link was wrong.
> ```

We understood: The error must name the link that the user typed.

Where: the error for a wrong link (src/errors.ts:12)

Now: "Link not found" (src/errors.ts:12)

After: "Link not found: abc123" ("should say which link was wrong")

## Acceptance criteria

- [ ] C1: opening the unknown link abc123 shows "Link not found: abc123"
```

The team then builds it like every other ticket, as an Improvement, a Bug or a docs-only Chore, and
the last QA card runs all e2e tests again.

When something is missing, or your comment can mean two things, nothing is built. The ticket goes to
Blocked and asks you. **Answer on the ticket, not on GitHub:** write a comment there that starts with
`Answer:`. A new comment on GitHub becomes a ticket of its own. When there are two to four meanings,
you pick one by its letter, as in `Answer: B`.

temper replies on the pull request, below a quote of your comment and with a link to the ticket:

| The reply | When |
|---|---|
| `🔧 temper: I made KAN-21 of this. The Tech lead reads it first, and I say here what we understood. Don't merge yet.` | The ticket is made |
| `🔧 temper: We understood: The error must name the link that the user typed. The team builds it on KAN-21. Is that wrong? Say so in a new comment. Don't merge yet.` | Your comment is clear |
| `🔧 temper: before anything is built, I need an answer from you: What should be different in the error for a wrong link? Answer on KAN-21. A new comment here becomes a ticket of its own.` | It isn't clear |
| `🔧 temper: KAN-21 is in the project now. All e2e tests run again before this is ready to merge.` | The change is made |
| `🔧 temper: KAN-21 is Done, and nothing was changed for it. You only say thanks.` | Nothing had to change |

There is a reply too when the ticket has stopped and needs you, and when the last QA card stays in
Done because you moved it there.

- **Whose comments count.** Those of people with write access to the repo, and not those of bots.
- **Comments left together are one ticket,** up to 20. temper looks every 30 to 60 seconds. To leave
  several at once, send them as one GitHub review.
- **An edit isn't read** once temper has read the comment. Write a new one.
- **Before you merge,** wait until temper has replied to each comment that its ticket is in the project,
  or that nothing was changed, and the Initiative is back in In Review. Until then the change is
  missing or not tested. Nobody reads a comment after the last pull request is merged. When you merge a small one before its team has made a change that it
  promised, that change is lost: comment again.
- **While the Initiative is `Paused`,** or in Blocked or Backlog, comments wait.

#### Docs-only Chores

Give a Chore the label `docs-only` when only text has to change. You add it by hand, in Kaneo,
before you move the card to Ready: once the whole team has started, the label comes too late. So
when `/temper:project` asks whether to move the card to Ready, say no, add the label, and then move
the card yourself. Only in an Initiative tree does `/temper:project` add it, on the cards that write
docs. The watcher puts it only on the Chores that it makes itself in a project, and never takes it off. `/temper:setup` makes it when it
links a board. If your workspace doesn't have it yet, make one with exactly that name.

- **Who works on it.** The Tech writer makes the change. temper merges the newest main and takes
  out the `.scratch/` files. The Check judges the branch, gates included, and temper lands it.
  There is no design, plan, Engineer, Reviewer or QA, and the card is never split.
- **What may change.** Only docs: Markdown files, and files in the docs and examples folders.
  When the card needs a change in code, temper asks you. Take the label off and answer, and the
  whole team builds it. Or answer with what the text should say.
- **The title** of the pull request starts with `docs`.
- **On a Story, an Improvement or a Bug** `docs-only` doesn't go with the card's type label. temper
  builds nothing, moves the card to Blocked and asks which one you meant.

You can still change the label once temper has started the card:

- **You take it off.** The whole team builds the card, starting with the Architect. Text that is
  already written stays. temper reads the label when the card next comes back to the team, such as
  after your answer, your move to Ready or your comment on the pull request. Until then the build
  goes on as it was. The repo needs its QA file by then, or the card goes to Blocked.
- **You put it on a Chore that the whole team builds.** The team goes on. The same happens when
  you take the label off, the Architect starts, and you put it back. Take the label off again, as
  the title of the pull request would start with `docs`.
- **You put it on a card of another type.** Nothing changes.

The title of the pull request follows the label as it is when temper lands the card.

#### The team

temper makes a branch and a worktree from the newest main and runs the Install line.
Then each role works in turn, in a fresh `claude -p` session of its own. On a Story, an
Improvement or a Chore:

1. The Architect designs the change and names every file it touches.
2. The Tech lead splits it into tasks and sizes the card. One above 5 points
   [becomes a parent with sub-tickets](#when-a-card-is-too-big). Each task has a `- Proof:`
   line with the command that runs one of its test files, or `none` when it has no tests: when
   the line is missing or wrong, temper doesn't accept the plan, REPORTS says why, and the
   Tech lead tries once more. Each acceptance criterion
   goes to a task, or to the Tech writer when only docs can meet it.
3. For each task, an Engineer builds it, then a Reviewer reviews it.
4. The Tech writer updates the docs, and meets the criteria that the plan gives them. It fixes
   what the card made wrong without asking. It asks before a large rewrite would replace text that
   is still right and is, or may be, your project's own.
5. temper merges the newest main into the branch.
6. QA tries the product against each criterion. For each one it names what it ran and what
   it saw, and temper checks in the session's log that it ran.
7. temper takes the run's `.scratch/` files out of the branch.
8. Check judges the whole branch, gates included.
9. temper lands the card: it runs the gates in a fresh clone, pushes the branch and
   marks the pull request ready.

On a Bug, the Investigator works before all of these, and step 1 is there only when the fix
changes the structure. On the second Bug card for [a test of a project](#how-a-project-is-tested),
the Tech lead looks before the Investigator. On a ticket made of
[your comment](#comment-on-a-projects-pull-request), the Tech lead reads the comment first. A
docs-only Chore has steps 4, 5, 7, 8 and 9.

The roles hand over in files committed under `.scratch/`. New commits are pushed at the
watcher's next round, 30 to 60 seconds later. The first push opens a draft pull request.
Where the repo's plan has no drafts, the pull request opens at step 9 instead.

While a role works, the card has its label, such as `role:architect`. On a split card, the
label is on the sub-ticket whose part is planned or built, and on the parent for all other work.

When temper can't accept a role's report, or a role ends without one, temper starts that
role once more in a new session. Its note says why, and the files of the first try are
still there. When a plan is refused, the note lists every problem found in it. If the
second report isn't accepted either, the card goes to Blocked with both reasons.

A role that has a question asks the colleague who can answer it, such as the Architect or
the Researcher. The answer goes back to the role, and STATUS shows both. You are asked
when the choice is yours, when the colleague is itself waiting for an answer, when two
roles are already waiting, or after three questions about the same task. An answer from
you sets that count back to zero.

#### When a card is too big

The Tech lead splits a card above 5 points into parts of at most 5 points each. The card
becomes the parent, and temper makes a sub-ticket under it for each part, with its share of the
acceptance criteria and the card's own type. You aren't asked first. STATUS on the
parent says what the card was split into.

- **One branch, one pull request, one merge.** The parts are built one after another on the
  parent's branch, and the Tech lead plans each one when its turn comes. The Tech writer, QA and
  the Check work once at the end, on everything together.
- **The columns.** A sub-ticket waits in Ready, goes to In Progress once its part is planned,
  and to Done when its tasks are reviewed. That is before you merge the parent. While its part
  is being planned, it is still in Ready and has the label `role:tech-lead`.
- **A card is split once.** When a part turns out to be above 5 points itself, or the card can't
  be split at all, temper asks you. Your answer can say that it goes on as it is.

**Watch the parent.** It has every question and NEEDS YOU, QA, the Check, the pull request, the
total cost and a line for each sub-ticket. Write your answers and comments there: temper doesn't
read comments on a sub-ticket. A sub-ticket has the details of its own part, for when you want to
look something up: the steps and cost in its STATUS, the notes, the reports, the test runs, the
investigations and the full memory. Attached files are kept on the parent and linked from the
sub-ticket.
While the parent waits in Blocked, its list of sub-tickets stays as it was, and follows your moves
once the card goes on.

**You can move a sub-ticket**, and your move wins:

| Its part | You move the sub-ticket to | What temper does |
|---|---|---|
| waits for its turn | Backlog or Done | builds the card without it |
| waits for its turn | any other column, such as Grilling or Blocked | puts it on hold and builds the other parts. When only parts on hold are left, the parent waits in Blocked |
| is being planned or built | Backlog or Done | stops the role, takes the unfinished code out of the branch, and builds the card without this part |
| is being built | any other column, such as Grilling or Blocked | stops the role, and the parent waits in Blocked |
| is being planned | any other column, such as Grilling or Blocked | drops the plan for it, puts it on hold and builds the other parts |
| is being built | Ready | stops the role, starts it again and moves the sub-ticket back to In Progress |
| waits for its turn, or is being planned or built | In Progress | nothing |
| is on hold | Ready or In Progress | goes on with it |
| is on hold | Backlog or Done | builds the card without it |
| was taken out | Ready or In Progress | plans it again and builds it. If the docs, QA or the Check have begun, the role at work finishes first, and they run again afterwards |
| is finished | any column | nothing: the sub-ticket stays where you put it |

- **What you take out** no longer counts for QA and the Check. Its tasks that were already
  reviewed stay in the branch, and the pull request names the part and its criteria. When a file
  with unfinished code has other work in it too, the parent stops once and asks you to clean it up.
- **Late is fine.** You can bring a part back until you merge. When the pull request is open
  already, the parent goes back to the team and the part is built on the same pull request. While
  the parent is in Blocked or Testing, the part waits with it. When a half built part was taken
  out and comes back, its unfinished work comes out of the branch, its reviewed tasks stay, and
  the rest is planned again.
- **Nothing left.** When you take out every unfinished sub-ticket and no criterion is left to
  test, the parent waits in Blocked until you bring one back.
- **A question on the parent** isn't answered by moving a sub-ticket to Ready. Taking out the
  part that the question is about does end it.
- **A deleted sub-ticket** is built all the same, with its details on the parent, whose STATUS says
  so. To leave a part out, move its sub-ticket to Backlog.
- **When you move the parent** to Backlog or Done, its unfinished sub-tickets go with it, also one
  that you put in Ready. They come back and are built when the parent does. Once the parent is
  merged, a part that was not built needs a card of its own, and the sub-ticket says so.

#### When a role's memory is full

Each role's session can hold [a limited number of tokens](#budgets). At 60% of the limit, STATUS
has a warning. When the memory is full, temper stops the role, saves its work on the branch and
goes on:

| Who is full | What temper does |
|---|---|
| An Engineer on a task | The Tech lead splits the task into smaller ones, and the work so far is kept. |
| Any other role, or an Engineer who fixes the whole card | A fresh session of the same role goes on from the saved work. When that one fills up too, it may go on past the limit for as long as it makes progress. |

This is no failure, and it uses up no try. You are asked only when the Tech lead can't split the
task, or when there is no progress. That means an Engineer on a task that was already split has
made no commit, or a role that went on past the limit has made no commit and changed no file
since its memory was last full. Your answer can say that it goes on as it is.

After each plan, STATUS lists the estimated size of every unfinished task, such as
`Task 2: ~90k, 45%`: about 90,000 tokens, 45% of the limit. It goes by the size of the files that
the task names. It is only an estimate, and stops nothing.

On a split card, the warnings and sizes for a part are in the STATUS of its sub-ticket. The sizes
that come with the split itself are on the parent.

#### When something goes wrong

A problem that the team can fix goes back to the team, so it doesn't stop the card the
first time:

| What went wrong | Who fixes it | Who then looks again | When somebody senior decides first |
|---|---|---|---|
| The Reviewer blocks | the Engineer | the Reviewer | the 2nd time in a row if the same finding is still open, or else the 3rd |
| The Tech writer finds a problem in the code | the Engineer | the Reviewer, the Tech writer | the 2nd time in a row if the same finding is still open, or else the 3rd |
| QA: a criterion fails that was not given to the Tech writer | the Engineer | the Reviewer, QA | the 2nd time in a row |
| QA: only the docs fail, or a criterion given to the Tech writer | the Tech writer | QA | the 2nd time in a row |
| QA: both fail | the Engineer, then the Tech writer | the Reviewer, QA | the 2nd time in a row |
| The Check blocks | the Engineer | the Reviewer, QA, the Check | the 2nd time in a row |
| Landing, CI or a conflict with main | the Engineer | the Reviewer, QA, the Check, landing | the 2nd time in a row |

A test that fails on a QA card gets [a card of its own](#how-a-project-is-tested) instead.

On a [docs-only Chore](#docs-only-chores) nobody senior decides, so you are asked instead:

| What went wrong | Who fixes it | Who then looks again | When you are asked |
|---|---|---|---|
| The Check blocks | the Tech writer | the Check | the 2nd time in a row |
| Landing, CI or a conflict with main | the Tech writer | the Check, landing | the 2nd time in a row |
| The card or a fix needs a change in code | nobody | nobody | at once |

- **Somebody senior decides.** The Tech lead decides what the next fix does differently.
  After the Check, it is the Architect or the Tech lead, whichever the Check names. They can
  change the design or the plan, but not a task that is finished. Then the fix gets one more
  round. If that fix fails too, the card goes to Blocked, and NEEDS YOU lists what was tried.
  Move it to Ready for one more try. An `Answer:` starts the counts again.
- **A fix that needs a file outside the design** goes to the Architect, without a question to
  you. The Architect adds the file to the design, or has temper make a new card for it in
  Grilling, linked to this one, when it is separate work. That counts as the senior decision.
  Only when the Architect can't decide are you asked. On a Bug without a design, the Architect
  says whether the card may change the file.
- **Models.** Each round, the Engineer gets a stronger model, up to Opus.
- **Minor findings** never start a fix. They go into the pull request's description.
- **A page that the Tech writer rewrote** is named in the pull request's description too, with
  why and what was kept.
- **What fails on main too.** When a gate fails, in the Check or at landing, temper runs the
  gates a second time, on main. If a gate or a GitHub check fails on main too, the card goes
  straight to Blocked, as a fix on the card's branch can't help. The card also goes to Blocked
  when temper can't tell whether the gate fails there.
- **Red CI that needs no change.** When CI failed by chance, the Engineer can say that there
  is nothing to fix. Then only landing runs again. On a docs-only Chore the Tech writer can say so,
  and the Check looks again first.
- **A finished pull request.** Before a fix, temper takes the newest branch from GitHub, with
  your commits. It makes the pull request a draft again and moves the card to In Progress.
  In a repo without drafts, the pull request stays as it is and STATUS says not to merge
  yet. If GitHub refuses the draft for a reason temper doesn't know, the card goes
  straight to Blocked with GitHub's exact message.
- **After a restart,** also on a new computer, the team fixes a finished pull request that
  breaks, or a landing that fails, as it did before. temper first reads back from the card
  and its branch what the team did, and installs the packages again. When it can't, the card
  goes to Blocked, and NEEDS YOU says why. A half-built card
  [goes on where it stopped](#after-a-restart-or-a-crash).

#### What the card tells you

temper keeps six comments on the card and edits them in place:

- **PROGRESS** says where the card is: each step that is done with its commits, what
  happens now, why, and what comes next. temper goes on from it after a restart, so leave
  it as it is. On a card that temper split, PROGRESS is on the parent only.
- **STATUS** says what is happening now and what comes next. It links the pull request,
  and lists each step with its result and cost. A role's second try is named there and in
  NOTES, as in `The Architect (try 2 of 2)`. A page that the Tech writer rewrote is named there
  too, with why and what was kept.
- **NOTES** holds what temper told each role, with each start message attached.
- **REPORTS** holds what each role wrote back and how its session ended: errors, times,
  tokens, cost, versions and keys, with its transcript attached, and QA's screenshots.
  One over `uploadLimitBytes` stays on the VM, and the card says where.
  A report that temper can't accept has the line `report not accepted: <why>`.
- **TEST RUNS** is there from the first test on. It lists every test and gate that a role ran,
  with its time, result and command, from the log of its session: test tools and scripts, the
  task's test files, the proof commands, the gates and what QA's report says it ran, except
  commands that only read or handle files. A command refused before it started isn't listed.
  In a command, `⏎` is a line break and `.` can stand for the card's worktree. A run whose result
  can be hidden is marked `(a pipe, ; or line break can hide its result)`. When a log or some of
  its commands can't be read, the list says so. It has three known gaps:
  - A test inside another command, such as `docker compose exec` or a script that hides it, or
    with a tool that temper doesn't know, such as `make test`, is missed unless it names a test
    file or is one of the commands above.
  - A QA that is cut off when temper stops has no report, so a wrapped command such as
    `docker compose run` isn't listed for it, unless it names a test file.
  - A look of the Investigator that was running when temper was killed has no entry.
- **INVESTIGATIONS** is there from the first [look at a quiet role](#budgets) on: for each
  look, what the Investigator found, with its evidence, and what temper did.

A seventh, **FULL MEMORY**, is there from the first [full memory](#when-a-roles-memory-is-full) on.
It has a numbered block for each time, always with the same lines: the time, the role and its
task, the size and the limit, the commit with the saved work, what temper did, and the result.
The result is `not known yet` until the role has finished, its task is split, or its memory is
full again.

On a QA card, each run of the tests is [a comment of its own](#how-a-project-is-tested).

A long comment goes on in further parts. Each time the card stops and waits for you,
temper writes a new comment, [**NEEDS YOU**](#when-a-card-stops).

#### Comment on a finished pull request

This is about the pull request of a single card, and a project's small one while it is open. On the
others of a project, your comment [becomes a ticket](#comment-on-a-projects-pull-request).

Write what you want in plain words: a comment on the pull request, a comment on a line, or a
review with a text. No fixed word is needed. temper brings the card back to In Progress at
its next look at the pull request, also while it builds another card. The pull request then
becomes a draft again, and a reply says that temper has read your comment, and which card it
finishes first, if there is one. In a repo without drafts there is only the reply. If you mark
the pull request ready by hand, it stays so until your next comment, or until the team starts.
The Tech lead reads every new comment and decides what
happens with it. A change goes through the Engineer, the Reviewer, QA and the Check, and to
the same pull request.

- **On a docs-only Chore** the Tech writer reads the comments and makes the changes in the same
  round. Then the Check looks. When a comment needs a change in code, the card asks you.
- **Whose comments count.** Those of people with write access to the repo. Comments by
  GitHub bots don't count.
- **An approval with a text**, such as "LGTM", is a comment too. The Tech lead then says that
  nothing changes.
- **"Never mind"**, in any words, drops an earlier comment or question. When its change is on
  the branch already, the team takes it out again.
- **An edit doesn't count.** temper reads each comment once. To change what you asked for,
  write a new comment.
- **While the card waits for its turn**, a new comment joins the same round, and gets a reply
  of its own. One round has at most 100 new comments. The rest go into the next.
- **While the team works on the card**, a new comment waits. It starts the next round once the
  team has finished this one. A comment also waits while its card is in Testing, Blocked, Backlog
  or Done.
- **While another finished card lands**, temper reads new comments only after that landing.

temper replies on the pull request, from your GitHub account. Each reply names who speaks:

| The reply | What it means |
|---|---|
| `🔧 temper: I have read this …`, under your quoted comment | The team starts on it now, as soon as it can, or after the card that the reply names. |
| `🔧 temper: Tech lead: …`, under your quoted comment | The Engineer makes the change, no change is needed, or the comment is unclear. Answer an unclear one in a new comment. |
| `🔧 temper: Tech writer: …`, under your quoted comment | The same on a docs-only Chore, but a change is made already. It is still to be checked. |
| `🔧 temper: Engineer: … (a1b2c3d)` | The change is made, in that commit. It is still to be reviewed and tested. |
| `🔧 temper: … Ready to merge.` | The team is done, and GitHub's checks have passed, if the repo has any. When a question of the Tech lead or the Tech writer is still open, the reply quotes your comment and says that instead of "Ready to merge." |
| `🔧 temper: the team has stopped: …` | The card needs you, or you moved it away, for example to Backlog. The reply says in one line what happened. When a role has a question for you, the reply shows it whole. When the card needs you, its NEEDS YOU has the rest, and what you can do. |

The Tech lead's reply ends with "Don't merge yet." when a change will be made, and the Tech
writer's when one was made. So do a reply that temper has read your comment and one that the
team has stopped. When GitHub can't be reached, the work goes on and the replies come later,
in order.

What temper and the team say there is cleaned first. Taken out are the secrets that temper
knows, the name of its machine, private IPv4 addresses, those of Tailscale too, and paths in
these folders: temper's home, `~`, `/home`, `/Users`, `/root`, `/tmp`, `/private`, `/var`,
`/opt`, `/srv`, `/mnt`, `/run` and `/Volumes`. A path in another folder, such as `/etc`, is
shown. A file of your repo is named by its path in the repo. The card shows the paths and
addresses in full.

A question that nobody answers doesn't hold the pull request back: you can merge without an
answer. The team reads it again with your next comment, whatever that one is about.

**After a restart**, such as an update, comments go on as before on the same machine, unless the
update [changes what a plan must hold](#update-it). temper reads what you wrote while it was
off, a question stays open, and an answer that it still owed you comes once it runs again. If
you deleted one of its replies, that one can come once more. When there is a new comment and
temper can't go on with the card, the card goes to Blocked, and its NEEDS YOU says why. Put
that right and move the card to Ready: temper then reads the comment.

#### When a card stops

The card goes to Blocked, and its NEEDS YOU comment says what happened and what you can
do. Every commit stays on its branch. The comment always has the same parts in the same order.
Each choice has numbered steps, and says what temper does then. For example:

```markdown
✋ **NEEDS YOU**

**Card:** [KAN-12: The export comes out empty](https://kaneo.example.com/dashboard/workspace/w1/project/p1/task/t1)
**What happened:** This card has two labels that don't go together. type:bug means the code must be fixed. docs-only means only text may change.
**Built so far:** Nothing yet.

**What you can do:**

**A (recommended): Fix the code**
1. Remove the label `docs-only`
2. Move the card to Ready

Then: the team finds the cause and fixes it.

**B: Change only text**
1. Replace the label `type:bug` with `type:chore`
2. Move the card to Ready

Then: the Tech writer changes the text.
```

These stop a card:

- **Before the build:** a card or repo that isn't ready, as above, labels that don't go
  together, or a card that has a branch from earlier work.
- **The install:** it fails, one of its commands runs for more than 20 minutes, or it
  leaves changed files that aren't committed.
- **A role:** it reports that it can't go on, has a question that only you can settle, such as a
  bug that it can't make happen, fails two tries, or leaves changed files that aren't committed.
  A try fails by a crash, by a report temper can't accept, or when temper stops the role because
  a [look](#budgets) finds it stuck. A role that can't be started stops the card at once, except
  when the machine has no file handles left: that counts as a failed try. A full memory is no
  failed try, but temper [sometimes has to ask you](#when-a-roles-memory-is-full) how to go on.
- **Claude's login or billing:** Claude doesn't accept the sign-in, or can't be paid for. No
  other card starts until you have put it right and moved this card to Ready. If you move
  the card elsewhere or delete it, temper tries the next one.
- **The work:** the Tech lead sizes one part of a [split card](#when-a-card-is-too-big) above
  5 points, or a fix still fails [after somebody senior decided](#when-something-goes-wrong). On a
  docs-only Chore: the Check, landing, CI or a merge with main fails for the 2nd time in a row, or a
  change in code is needed.
- **A QA card:** a test [fails for the third time](#how-a-project-is-tested).
- **A ticket from a comment:** temper [can't tell what you want](#comment-on-a-projects-pull-request).
- **A sub-ticket:** you put the part that is being built on hold, only parts on hold are left, or
  you took out parts until no criterion is left to test.
- **A push:** GitHub refuses it, as when somebody else pushed to the branch. This can
  happen at any point in the build, and at landing.
- **A gate:** one of the [two guards](#for-your-project) refuses it, it can't run, it fails on main too,
  or temper can't tell whether it does.
- **After a restart:** the card was being built when temper ended, or its finished pull
  request needs the team and temper can't go on with it.
- **The finished pull request:** a GitHub check fails on main too, or temper keeps failing
  to follow it.
- **The start of a fix:** the branch was deleted on GitHub, the card's worktree has files
  left over that aren't committed or are in the way of your commits, or GitHub refuses to
  make the pull request a draft again.
- **The run:** the card reaches its [cost limit](#budgets), or the watcher stops.

NEEDS YOU says which of these brings the card on:

- **Answer.** Write a comment that starts with `Answer:` while the card is in Blocked.
  Anyone on the board can answer. temper gives it to the role that goes on, with every
  other `Answer:` since the card stopped.
- **Move the card to Ready.** Put right what NEEDS YOU names first. What stopped is then
  tried again. If a role had asked you something, it decides itself or asks again.
- **Move a sub-ticket.** When the card waits for one, move that sub-ticket and not the card. The
  card then goes on by itself.

The card then goes on where it stopped, after the card being built and before new cards.
When NEEDS YOU doesn't offer an answer and you write one all the same, temper replies that
it can't help.

A finished pull request is still followed after a restart, and a card that stopped before
its build still starts from Ready.

What you can do depends on where it stopped:

- **Something was missing before the build.** Put it right and move the card to Ready.
- **The build stopped.** Do what NEEDS YOU says: an `Answer:`, a move to Ready, or a move of a
  sub-ticket. Or finish it yourself from the card's branch, or start again.
  - To finish it, work in your own clone and not on the watcher's machine, as a role can
    write git hooks there. First take temper's notes out of `.scratch/`, which stay on the
    branch until the team is done. On the branch, run the commands below, then commit and push.
    They put `.scratch/` back as it is on main, also when main has nothing there. If the
    pull request is a draft, mark it ready. Then merge it. Leave the card in Blocked: it
    moves to Done when you merge. In Ready or In Progress, the team goes on with it. If
    there is no open pull request, open one, and move the card to Done once it is merged.

    ```sh
    git fetch origin HEAD
    git restore --source=$(git merge-base HEAD FETCH_HEAD) --staged --worktree :/.scratch
    ```

    For a ticket of a project, put the project branch in place of `HEAD` in the first line, such
    as `git fetch origin project/KAN-1-ship-it`: the project's design has to stay there. NEEDS YOU
    gives the command with the right branch.

  - To start again, make a new card with the same type and description, and with `docs-only` if
    the old one has it. Move that one to Ready. The old card's branch keeps its commits.
- **The branch is gone from GitHub.** Restore it first, with the button on its pull
  request. Then move the card to Ready, and temper goes on. Or finish the card yourself, or
  start again, both as above.
- **Somebody else pushed to the branch.** Keep both sets of commits: the comment gives
  the commands to run on the VM, as the watcher's user. They run no git hooks, which a
  role can write there, so do nothing else in that worktree. Then move the card to Ready:
  temper goes on, and tests and checks their code too. Or finish the work from the branch
  in your own clone, as above. If the team was already done, mark the pull request ready, or
  open one if there is none, merge it and move the card to Done.
- **A gate fails on main too, or a guard refuses it.** Put it right on main first. Then move the card to Ready:
  temper merges main into the branch and goes on. Or finish the card yourself, after merging
  main into its branch, or start again, both as above.
- **A GitHub check on its finished pull request fails on main too.** Put it right on main
  first, then move the card to Ready. temper merges main into the branch and follows
  the pull request again. Or close the pull request, and the card moves to Backlog.
- **temper couldn't give its finished pull request to the team after a restart**, on red CI, a
  conflict, new comments or a red gate at landing. NEEDS YOU says why. Put that right and move
  the card to Ready. Or, when it broke, fix it on the branch, push, and move the card to Ready.
  Or close the pull request, and the card moves to Backlog.

A usage limit or an outage of Claude doesn't stop the card, and uses up no try. The card stays
in In Progress, and no other card starts. temper goes on by itself: one minute after the limit
resets, or, when Claude gives no time, after 1 minute and then longer each time, up to 15
minutes. STATUS and `temper status` say until when. Finished pull requests are followed
meanwhile. If temper ends during the wait, the card goes to Blocked, as always.

When the program `claude` is missing, as during its own update, temper looks for it for 10
minutes before the watcher stops.

When GitHub or Kaneo can't be reached during a build or a land, the card doesn't stop.
temper tries GitHub again on every round. With Kaneo down, it waits 65 seconds, then
twice as long each time, up to 10 minutes; new commits still go to GitHub meanwhile.
STATUS says when it waits for GitHub, except while a role is at work: a push that fails
then shows only in `temper logs`. So does an outage of Kaneo, since the card can't be
written to. A finished pull request that temper can't follow for long does go to
Blocked, unless the card is in Backlog or Done: see "Upkeep that keeps failing" in
[The GitHub flow](#the-github-flow).

You can move a card at any time:

| You move it to | A card being built, or stopped | A card with a finished pull request |
|---|---|---|
| Ready | goes on where it stopped, or back to Blocked when it waits for a sub-ticket | temper follows its pull request again |
| Backlog | is on hold: the role stops, and its work is saved and pushed | is on hold: no pushes, no fixes, and it stays in Backlog when the checks turn green |
| Done | the role stops, its work is saved on the VM, and nothing more is pushed | nothing more is pushed, and the pull request is yours |

For a card being built, or stopped, In Progress does the same as Ready, but not always
[after a restart](#after-a-restart-or-a-crash). Any other column, Blocked included, stops a
build as Backlog does. Move the card to Ready to go on: an `Answer:` does nothing on a card
that you stopped yourself. Bring a finished card back with Ready too.

temper never closes a pull request, and merges only a project's small ones, into the project
branch. On all others it notices what you do: merged moves the card to Done, closed moves it to
Backlog unless it is in Done. Merging or closing the pull request also ends a build.

##### After a restart or a crash

However temper ended, there is one way to go on:

1. The card that was being built goes to Blocked. Its NEEDS YOU says what is done, what is
   not finished and where that is.
2. You move it to Ready. temper never goes on by itself.
3. temper reads PROGRESS, and checks that the report and the commits of each step are on
   the branch. After a crash it has done so before step 1. `temper logs` has a line for each
   step that it checked, and one for where the card goes on.
4. When something is unclear, the Architect looks first.
5. A new session starts at the first step that isn't proven done.

What it costs you:

- **A restart** that doesn't wait for the card, as with `temper update --now`, or
  `temper stop`: the role that was at work starts a new session from its saved files. The
  packages are installed again.
- **A crash or a reboot:** the same. temper saves the unfinished files, puts the role's log on
  the card and deletes what the old sessions left on the machine when it starts again.
- **A computer that is gone:** what wasn't on GitHub yet, such as the files of the role that
  was at work, and its log. Move the card to Ready on the new computer. temper there finds
  the finished pull requests again from their cards and follows them as before, also one that
  you merged or closed in the meantime. A finished card whose PROGRESS it can't read goes to
  Blocked. What it says from then on is in new comments on the card.

Cards that already wait in Blocked, or in Backlog, stay there and keep their place. An
`Answer:` that you write while temper is off counts. A stopped card that was moved to
In Progress, by you or by temper, and had not started again, goes on by itself after a
restart, also when it was on hold in Backlog. So does a finished card that waited there for
its fix. No role was at work on either. A card that was cut off and has an open blocker or a
`Paused` label goes to Blocked once that is gone. For a stopped card, temper reads a changed
`Install:` line only after it has started again. A card whose branch is gone everywhere can't
go on, unless no step was done yet: then it is built from the start.

### The GitHub flow

- **Titles and trailers.** One set of conventions, whether the watcher builds a
  card or you build the work locally. Commit and PR titles are Conventional
  Commits, with the ticket as scope when there is one, such as
  `feat(TEMPER-6): add the health endpoint`. The ticket keeps its exact case, as
  the board writes it, in titles and branches; only the words after the colon are
  lowercase. The watcher's titles follow the card's type: `feat` for a Story or an
  Improvement, `fix` for a Bug, `refactor` for a Chore and `docs` for a docs-only one. A
  local run with a ticket works on `<kind>/<ticket>-<slug>`, one without on
  `<kind>/<slug>`. Every PR for a ticket ends with temper's trailers: `Temper-Card`,
  plus `Temper-Sessions` on the watcher's, except while it is a draft. The commits of
  the watcher's roles carry both; local commits carry no trailers. Nothing carries Claude
  Code attribution: no `Co-Authored-By: Claude` and no "Generated with Claude
  Code" line. On the watcher, a commit-msg hook refuses a title with no valid
  type, adds the scope and trailers, and strips a `Co-Authored-By: Claude` line
  (one naming a person stays); the guard denies `git commit --no-verify`. The
  repo's own git hooks (`.git/hooks`, or husky's or lefthook's `core.hooksPath`)
  still run, after temper's.
- **A ticket** gets a branch, `feat/<ticket>-<slug>` whatever its type (such as
  `feat/KAN-12-health-endpoint`), from `origin/main`. Its draft pull request to the
  default branch opens with the first push. Once the team is done, the watcher's own
  code, never Claude, runs the gates in a fresh clone, pushes the branch, writes the
  pull request's description and marks it ready.
- **A project** gets a branch, `project/<ticket>-<slug>`, from main. Its tickets branch
  from it, and their pull requests go into it. temper merges those as one commit each.
  [One pull request](#how-a-project-is-built) takes the whole project to main.
- **GitHub having a bad moment.** A land that fails on `gh` or the network
  leaves the card labelled and tries again next cycle.
- **CI.** Green moves the card to In Review with the PR link. Red sends it
  [back to the team](#when-something-goes-wrong) for a fix. A check that fails on main too
  moves it to Blocked instead, with the end of the failed log in a comment of its own. While
  that check still runs on main, temper waits for it. With no CI at all, the card moves to
  In Review once two checks have found none. A card that you moved to Backlog or Done stays
  there. A project's ticket doesn't wait in In Review: temper merges it into the project branch
  instead, unless it [is left to you](#how-a-project-is-built).
- **Upkeep that keeps failing.** When following a PR fails the same way five
  times in a row over at least 15 minutes (a token missing a permission, say), its
  card goes to Blocked with a NEEDS YOU comment naming the error, and the error
  is no longer logged every cycle. Fix the cause and move the card to Ready: the
  watcher follows the PR again. A card in Backlog or Done stays there. While
  the team is still building the card, the build goes on instead.
- **Keeping PRs current.** When main moves, the watcher merges main into the finished
  PR's branch and pushes. It never rebases or force-pushes. A conflict sends the card
  [back to the team](#when-something-goes-wrong) for a fix. While the card is in Backlog or
  Done, temper does neither.
  Into a project's last pull request main comes only
  [once the gates pass on the two together](#how-a-project-is-built).
- **A Blocked card holds up only what waits for it.** The rest of its project goes on, and
  the Initiative stays where it is.
- **Merging into main is yours.** A merged PR moves the card to Done; one closed without
  merging moves it to Backlog, unless it is in Done. temper won't build that card again
  while its branch exists, on GitHub or in the watcher's clone: make a new card to have it
  built again.
- **Clearing up.** Once the PR is merged or closed, the watcher removes the card's
  worktree and branch from its clone, but only when GitHub has every commit on that
  branch. Otherwise, or when it can't tell, it keeps both and says so in `temper logs`.
  Files that were never committed are lost with a worktree that is removed. temper
  never deletes the branch on GitHub. GitHub's own setting, "Automatically delete head
  branches", does so only after a merge.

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

There is no total time limit, and no cost limit unless you set one:

- **Cost.** `temper limits cost 40` caps a card at $40, summed over all its sessions.
  It is checked before each role starts, so one session can run past it. The card then
  goes to Blocked. A running watcher picks the change up from its next card.
- **Context.** A role's memory may hold 200,000 tokens by default, and
  `temper limits context 150000` makes that 150,000. The lowest is 100,000, as Claude Code
  accepts no less. temper passes the limit to each role's Claude Code session. Claude Code
  compacts a full memory, that is, it replaces what it holds with a summary. It does so
  before the limit, by about 33,000 tokens: near 167,000 with the default, and near 67,000
  with the lowest. As a role can use 50,000 before its real work starts, the lowest is for
  testing. temper then [steps in](#when-a-roles-memory-is-full). A running watcher uses a
  new limit from its next card.
- **Stall.** A role that prints nothing for the stall time gets a look. 15 minutes is the
  default, and `temper limits stall 30` makes it 30; any whole number from 1 will do. The
  Investigator, in a session of its own beside the role, reads the role's log and worktree,
  and looks at what runs on the machine. It changes nothing there, and the role goes on
  meanwhile. A look takes at most 15 minutes. The next look comes one stall time after the
  last one ended, for as long as the role stays quiet. Use very short times, such as 1,
  only for testing: four looks can then pass within minutes, so temper may stop a slow but
  healthy role. What each look found is on the card, and its cost counts as the card's.
  When a look finds the role stuck, or the fourth look in a row finds no progress, temper
  stops the role and tries once more, in a new session that goes on from its work. The
  second time, the card goes to Blocked. When Claude doesn't accept the sign-in or has a
  billing problem, the Investigator can't look: temper leaves the role alone, the card's
  STATUS says what is wrong and how to put it right, and `temper status` names the problem
  and the card. The next look still comes after the stall time. When a look meets your
  usage limit or an outage of Claude, the role is left alone too, and STATUS and
  `temper status` say why it can't be looked at, and when the next look comes at the
  earliest. In an outage with a short stall time, the looks come further and further
  apart, up to 15 minutes.

The team can't go on fixing the same step for ever: see
[When something goes wrong](#when-something-goes-wrong). The cost limit counts fixes too.

When a card leaves Blocked, by your answer or your move, its cost starts again from zero.

### Guardrails

**Run the watcher only on a dedicated Linux VM.** The team's sessions run unsandboxed,
with your rights, so a card can do anything your user can. The watcher refuses
macOS. Sandboxing is TEMPER-1; its earlier code is kept on the
`archive/sandbox-container` branch.
What temper does about it:

- **CC Safety Net** ([kenryu42/cc-safety-net](https://github.com/kenryu42/cc-safety-net),
  pinned at 2.9.6, in strict mode) guards every card session's commands. The
  watcher installs it with `npm` when it first starts. It
  refuses destructive commands and reading secrets, including the key file, the
  watcher's state folder and its mirrors. temper adds rules to it: no `git push`
  in any form, and no `docker compose -p` aimed at another stack. If the hook
  fails, the command is refused.
- **temper's own guard** keeps what Safety Net can't express: `gh` only for the
  default-branch query, `temper-board` only to read cards, and only in the card's own
  project, no Kaneo API calls but through `temper-board`, no cloud or deploy CLIs, no
  privileged Docker runs, no `temper` command, and writes only inside the card's
  worktree and the temp folder. The Engineer's test commands run only by
  themselves, so that each result is recorded. A test run in the background counts by
  its exit code, if no file changed while it ran.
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
  them. A card that changes the `Gates:` line has to pass both lines.
- **The install** runs without temper's keys in its environment, but as the watcher's
  user and with neither guard on it. So a package's install script can read that user's
  files on the VM, until the sandbox (TEMPER-1).
- **Docker containers and processes** a session started are removed when it ends.

Both guards match command text, so a script can get past them. They are guards,
not a sandbox.

### For your project

- **Gates** run as plain commands, in a fresh clone. Start the `Gates:` line with
  the install step, such as `npm ci`. The Check runs them too, through CC Safety Net and
  temper's own guard, so a gate can't do what those refuse, such as touch `.env`.
  `/temper:setup` checks that, and temper checks it again before any role starts and after
  each merge of main.
- **Tests hit the running app from a container**, with `docker compose run --rm
  e2e` against its service name, never `localhost`. No stack needs a host port, so
  stacks never clash. That holds when the app runs a service or needs one, such as
  a database. Otherwise the grill records a `No Docker` Constraint, and tests run
  the built program directly.
- **`.claude/temper.md`** has an `Install:` line, and gains a `Board:` line (the Kaneo
  project) and a `GitHub:` line (`<owner>/<repo>`). Only the board commands and the
  watcher use them.
- **`.claude/skills/qa/SKILL.md`** says how to start and reach the product, for QA.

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

`--prune` also removes the four plugins, but only the copies temper installed for
you — a copy you installed yourself stays. Leave `--prune` off to keep them. Add
`-y` when running it from a script.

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
  `mattpocock-skills@claude-plugins-official`,
  `superpowers@claude-plugins-official`,
  `plain-english-content@openhands-extensions` and
  `avoid-ai-writing@claude-code-workflows` from `enabledPlugins`, then commit. They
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

### `/temper:work`: a feature or an improvement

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

### `/temper:work`: a bug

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

### `/temper:work`: a refactor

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

### `/temper:project`

It only writes cards. Nothing is built until the watcher picks a card up.

```mermaid
flowchart TD
    pre["Startup<br/>Board: and GitHub: lines, Node, the Kaneo key file"]:::temper
    init["An Initiative in Grilling<br/>then the ask's kind"]:::temper
    kind{"One card or a tree?"}:::temper
    tgrill["The grill, in numbered rounds<br/>can offer an Initiative tree instead"]:::temper
    card["One card in Backlog<br/>Story, Bug, Chore, Improvement or Spike"]:::temper
    ready(["You answer Move it to Ready now?"]):::you
    pgrill["The grill, in numbered rounds<br/>draft cards appear in Backlog"]:::temper
    go(["You answer Go? once<br/>the tree moves to Ready"]):::you
    watch["The watcher builds the card or the whole tree<br/>and blocks a Spike for now"]:::temper

    pre --> init --> kind
    kind -- one card --> tgrill --> card --> ready --> watch
    kind -- tree --> pgrill --> go --> watch
    tgrill -. too big .-> pgrill

    classDef you fill:#E1F5EE,stroke:#0F6E56,color:#04342C
    classDef temper fill:#F1EFE8,stroke:#5F5E5A,color:#2C2C2A
```

### The watcher

```mermaid
flowchart TD
    boards["Signed in as AI Snr Dev. Every 30 to 60 s<br/>read every linked board, fetch each mirror"]:::temper
    upkeep["Upkeep of open PRs<br/>CI, main moved, merged or closed"]:::temper
    land["Land what is ready-to-land: gates in a fresh clone, push,<br/>mark the PR ready. The watcher's own code, never Claude"]:::temper
    next["Go on with the card being built, or take the next:<br/>the top of Ready, round-robin across boards"]:::temper
    can{"temper builds this card,<br/>and the repo is ready?"}:::temper

    subgraph team["The team, as on a Story: a fresh claude -p session per role, guarded by CC Safety Net and temper's guard"]
        direction LR
        t0["temper: worktree,<br/>install"]:::temper --> t1["Architect,<br/>Tech lead"]:::temper --> t2["per task: Engineer,<br/>Reviewer"]:::temper --> t3["Tech writer"]:::temper --> t4["temper:<br/>merge main"]:::temper --> t5["QA"]:::temper --> t6["temper:<br/>clear .scratch/"]:::temper --> t7["Check"]:::temper
    end

    ci{"CI on the PR"}:::temper
    broken{"Fails on main too?"}:::temper
    review["In Review, with the PR link"]:::temper
    into["A project's ticket: temper merges it<br/>into the project branch, and it is Done"]:::temper
    blocked["Blocked, with a NEEDS YOU comment"]:::temper
    you(["You do what the comment says"]):::you
    merge(["You review and merge<br/>merged: Done, closed: Backlog"]):::you

    boards --> upkeep --> land --> next --> can
    can -- yes --> team
    can -- no --> blocked
    team -->|ready-to-land| land
    land -- PR ready --> ci
    ci -- "green or no CI, into main" --> review --> merge
    ci -- "green or no CI, a project's ticket" --> into --> next
    ci -- red --> broken
    land -- a gate fails --> broken
    upkeep -- conflict with main --> broken
    broken -- no: the team fixes it --> team
    broken -- yes --> blocked
    team -. "a role or a step stops, or a fix fails<br/>after somebody senior decided" .-> blocked
    land -. the push is refused .-> blocked
    blocked --> you
    you -- "Answer: or Ready" --> next

    classDef you fill:#E1F5EE,stroke:#0F6E56,color:#04342C
    classDef temper fill:#F1EFE8,stroke:#5F5E5A,color:#2C2C2A
```

### Side by side

| | local feature | local bug | local refactor | `/review` | `/cleanup` | `/project`, one card | `/project`, tree |
|---|---|---|---|---|---|---|---|
| Branch | `feat/[<ticket>-]<slug>` | `fix/[<ticket>-]<slug>` | `refactor/[<ticket>-]<slug>` | the one you're in | none of its own | `feat/<ticket>-<slug>` | `project/<ticket>-<slug>`, and `feat/<ticket>-<slug>` for each ticket |
| You type a command | `/to-spec` | — | — | — | — | — | — |
| Last question | okay the task list | end of the grill | end of the grill | the intent | what to remove | Move it to Ready now? | Go? |
| Built by | Superpowers' build loop | `systematic-debugging` | temper, inline | nothing | nothing | the watcher's team, unattended; no Spikes until TEMPER-154, research cards | the watcher's team, ticket by ticket, and QA for the QA cards |
| Review seats | 5 | 6 | 6 | 6 | 0 | a Reviewer per task, then Check | as one card, for each ticket |
| Fixes return to the gates | yes | yes | yes | no | no | yes | yes |
| Ends in | a pull request | a pull request | a pull request | a verdict | removed worktrees and branches, local only | a pull request | one pull request for the whole project |

The local feature route has five review seats rather than six because Superpowers' build loop
already ran the quality review on the whole branch. On a card, each task has its own
Reviewer, and then Check judges the whole branch: with the full panel when the diff
touches a risky path, and the light one otherwise.

## The shared ending

`/temper:work` finishes with the same two skills on every route.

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
   run it. A light panel leaves out Comments and Security.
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
| Watcher settings | `~/.config/temper/watch.json`, on the VM | until `temper uninstall` deletes temper's files; optional: `stallMinutes` (how long a role is quiet before temper looks at it, and the wait before each next look: a whole number from 1; absent means 15), `cardCostLimitUsd` (absent means no limit) and `contextTokens` (how full a role's memory may get, in tokens: a whole number from 100000; absent means 200000), all three set by `temper limits`, `uploadLimitBytes`, `watch` (see [Limit a watcher to some boards](#limit-a-watcher-to-some-boards)) and `autoUpdate` (set by `temper auto-update`). Any other key is refused, naming it and the file |
| Watcher service | `~/.config/systemd/user/temper-watch.service` | until `temper uninstall` |
| Watcher state | `~/.local/state/temper-watch/` | until `temper uninstall` deletes temper's files: card budgets, open PRs, transcripts, `status.json`, Safety Net |
| Watcher event log | `~/.local/state/temper-watch/events.log` | the same; `temper logs` shows it |
| Watcher session log | `~/.local/state/temper-watch/sessions.jsonl` | the same as the event log; one JSON line per role's session; `temper logs --sessions` shows it |
| Steps of the last stop | `~/.local/state/temper-watch/stop-steps.jsonl` | until the watcher starts again; `temper stop` shows them |
| Watcher mirrors | `~/.local/share/temper-watch/mirrors/<owner>/<repo>.git` | until `temper prune` (an unlinked repo) or `temper uninstall`; bare, the watcher's only, where all its GitHub git runs; card sessions can't write it |
| Watcher clones | `~/.local/share/temper-watch/repos/<owner>/<repo>` | the same; fetched from the mirror; a card's worktree and branch go once its PR is merged or closed, if GitHub has every commit. While GitHub can't be asked, temper tries again at each poll |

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
  wide for one run. `/temper:project` plans it as Chores: add the new shape beside
  the old, move callers in batches, delete the old.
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
that hand-off three ways: `/temper:work` tells the feature build loop to hand back;
temper pins the same rule into the plan file, which the build loop's ledger points
a recovering session back to; and Superpowers is enabled only in repos that use
temper.

## Not yet proven

These parts have been designed and checked against the code and the skills' source,
but only a real run can settle them:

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

## Not supported

- **Parallel builds.** One task at a time.
- **Refactors that can't land in green steps.** A wide change whose batches only
  pass together, on a shared integration branch.
- **GitHub or GitLab issue trackers.** Four things depend on local markdown:
  where tickets live, how status is recorded, how `code-review` finds the spec,
  and what gets deleted before the PR.
- **Chores, outside the board.** A docs or config change doesn't need a
  `/temper:work` pipeline. `/temper:project` writes a Chore card, which the watcher
  builds. When only docs change, give it the label [`docs-only`](#docs-only-chores).
- **Hosts other than GitHub, for the watcher.** It opens pull requests with `gh`.
- **Merging by temper.** The watcher never merges a pull request into the default
  branch.

## Files

```
temper/
├── .claude-plugin/          plugin and marketplace manifests
├── commands/
│   ├── setup.md
│   ├── review.md
│   ├── cleanup.md
│   ├── work.md              /temper:work: one piece of work, built here
│   ├── project.md           /temper:project: grill one card or an Initiative tree onto the board
│   └── board.md             /temper:board: check and fix a board's columns
├── skills/
│   ├── start/               worktree from main, branch named for the work
│   ├── baseline/            a refactor's before: the gates, caching off
│   ├── reshape/             the pin, then the move in green steps
│   ├── check/               gates, review panel, fixes, verify, the decision
│   ├── standards/           setup's pass 5: offer missing lint, format and type tools
│   ├── stack-skills/        pick up to four installed skills for the repo's stack
│   ├── finish/              clear .scratch, gate again, open the PR
│   ├── kinds/               the ask's kind and its grill questions, for work and project
│   ├── progress/            one-line updates while a run works
│   ├── work-feature/        a local feature or improvement: grill, then build after /to-spec
│   ├── work-bug/            a local bug: short grill, root cause, fix test-first
│   ├── work-refactor/       a local refactor: baseline, grill the seam, small moves
│   ├── project-card/        one card on the board for the watcher, from /temper:project
│   └── review-checklist/    what the team's Reviewer checks
├── agents/
│   ├── architecture-reviewer.md
│   └── comments-reviewer.md
├── lib/                     the watcher: board, land, PR upkeep, guard, Safety Net
│   ├── watch/               the watcher's round: which card is next, landing, PRs, status
│   ├── team/                the team that builds a card: its order, briefs, handoffs, comments
│   └── vm/                  the temper command: install, status, update and the rest
├── bin/                     temper, and the helpers temper-board, temper-gates and others
├── evals/                   role evals: a small repo, an invocation and its checks for each case
├── scripts/                 the npm build, the version bump for a release, and the role evals' tools
└── test/                    node --test suites for lib/, bin/, scripts/ and these docs
    └── live/                the bot's path against a real Kaneo in Docker, opt-in
```

## Contributing

You need Node 26+, and pnpm. After `pnpm install`, run `pnpm typecheck`,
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

### The role evals

`evals/` holds 68 evals, at least three for each of the team's nine roles. They run on
your own machine, when you ask for them, and never in CI:

```
pnpm evals                  # every eval
pnpm evals 'engineer-*'     # the evals whose names match
pnpm evals engineer-build   # one eval
```

Each eval runs 3 times, so a full run is 204 Claude sessions. Options after the pattern
go to `claude plugin eval`, such as `--runs 1`, or `--keep-temp` to keep each session's
log. Each session then prints a `kept temp: <folder>` line, and its log is
`out/trace.jsonl` in that folder.

You need Node 26 (`fnm use`), temper's four plugins, and Claude Code logged in to a
claude.ai subscription. The command ignores any API key, and the sessions count towards
your plan's limits. The evals' sandbox stays on, and nothing on your machine is changed.

The report is in `evals/results/`, in a folder named after the time of the run.

Git keeps only what is written by hand: each eval's `invocation.json`,
`scaffold-case.sh` and own graders, and the `scaffold-base.sh` they share. `pnpm evals`
generates the rest in the temporary folder it runs from, so a changed brief needs no
other step: each `prompt.md`, `scaffold.sh` and `case.yaml`, and the graders that check
that the handoff was written and that the role loaded its skills. To read what a role is
told in one eval:

```
pnpm evals:prompt engineer-build
```

`.github/workflows/evals.yml` is disabled. Its first lines say how to enable it, which
needs the `ANTHROPIC_API_KEY` secret and API credits.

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
