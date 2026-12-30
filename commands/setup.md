---
description: "Check a repo is ready for temper, link it to its Kaneo board and write its .claude/temper.md. Run once per repo."
---

# temper setup

Run from the repo's main checkout. Five passes, in order. Each one ends in a
pass, or a stop that names what to fix.

## 1. Plugins and tools

Check your available skills for every one of these:

| Plugin | Skills temper loads |
|---|---|
| `mattpocock-skills` | `grilling`, `research`, `code-review`, `codebase-design` |
| `superpowers` | `writing-plans`, `subagent-driven-development`, `systematic-debugging`, `requesting-code-review`, `test-driven-development`, `verification-before-completion` |
| `plain-english-content` | `plain-english-content` |
| `avoid-ai-writing` | `avoid-ai-writing` |

`/to-spec` and `/to-tickets` are absent from that list by design — only a person
can run them — and they ship in the same plugin as `grilling`, so finding
`grilling` covers them.

If any skill is missing, stop. Name each missing one and give the install lines:

```
/plugin install mattpocock-skills@claude-plugins-official
/plugin install superpowers@claude-plugins-official
/plugin marketplace add OpenHands/extensions@a98e22f5b2a75c10cd11ca4191575b3b940974b7
/plugin install plain-english-content@openhands-extensions
/plugin marketplace add wshobson/agents@9b7e23a38c2224c4e5d04bcda73b690a529f9e97
/plugin install avoid-ai-writing@claude-code-workflows
```

Then tell the user to start a new session before running setup again. temper
declares all four plugins as dependencies, so a missing skill means a dependency
didn't install or was turned off — temper came from a marketplace that doesn't
allow dependencies from other marketplaces, a marketplace was never added, or
someone disabled one. A temper command whose skill is missing improvises the method
in its place; stopping here is what prevents that.

The last two plugins are pinned: each marketplace is added at the commit whose
files were read in full, and nothing updates it. Run
`claude plugin marketplace list --json`. When `openhands-extensions` or
`claude-code-workflows` shows a `ref` other than the commit above, stop. Give
the fix: `claude plugin marketplace remove <name>`, then its two lines above.

Four more checks:

- **`gh auth status`** fails → stop. temper opens pull requests with `gh`.
- **`security-review`** is missing from your skills → warn, and continue. Security
  passes will be recorded as not run.
- **`claude plugin list`** shows `mattpocock-skills` installed from two
  marketplaces → warn, and continue. Recommend uninstalling the copy from
  `mattpocock`, so the same skills aren't loaded twice.
- **Any `pstack:` skill** is present → warn, and continue. pstack's session hook
  names `poteto-mode` as the entry point for all engineering work, and it competes
  with a temper run; recommend disabling pstack in repos that use temper.

Done when every skill in the table is present and `gh` is signed in.

## 2. Where specs go

temper keeps each run's spec and plan in `.scratch/<slug>/`, committed on the
branch and deleted before the pull request. Each run tells Matt's skills to write
there, so the repo needs no issue tracker setup of its own, only a `.scratch/` git
can see.

- **`git check-ignore -v .scratch/probe`** prints a rule → stop. Show the rule and
  the file it's in; `.scratch/` has to be committable.

Done when it passes.

## 3. `.claude/temper.md`

temper keeps a repo's settings in their own file, so the repo's `CLAUDE.md` or
`AGENTS.md` never has to mention it.

Work out each field from the repo itself:

- **Install** — the one line that sets up a fresh checkout: the install step CI
  runs, or else the one the lockfile names (`package-lock.json` → `npm ci`,
  `pnpm-lock.yaml` → `pnpm install --frozen-lockfile`, `yarn.lock` →
  `yarn install --frozen-lockfile`, or `yarn install --immutable` for Yarn 2 and
  later, `bun.lock` or `bun.lockb` → `bun install --frozen-lockfile`, `uv.lock` →
  `uv sync --locked`, `poetry.lock` → `poetry install`, `Gemfile.lock` →
  `bundle install`). A stack with nothing to install, such as Go or Rust, whose
  build fetches its own dependencies, says `none`. Separate several commands with
  `; `. The watcher runs it as its own user, without temper's keys.
- **Gates** — the commands the repo's CI runs to accept a change, in the order it
  runs them. Read the CI workflow files and the package scripts, `Makefile` or
  build config they call. The gates run in a fresh clone, where nothing is
  installed yet, so the first command is always the stack's install step, the
  one on the Install line, unless that says `none`.
- **Risky paths** — globs for code where a mistake is a security or integrity
  problem: authentication, money, migrations, cryptography, anything append-only.
  For each, name the project skill under `.claude/skills/` or the doc that explains
  what it protects, or `none`.
- **Verify** — the command or project skill that proves the running application
  works end to end, beyond its tests.
- **Commits** — the repo's documented commit message rules, or the convention
  `git log` shows consistently.

Propose the fields in exactly this shape, and for each value say where it came
from, so the user can accept it in a word:

```markdown
# temper

- Install: <command>
- Gates: <command>; <command>
- Risky paths: <glob> (<skill or doc>); <glob> (none)
- Verify: <command or skill>
- Commits: <rules>
```

Every field carries a value: a field with nothing to put in it says `none`.

If the file already exists, show the differences field by field and keep only
the changes the user confirms. A file with no `- Install:` line is one of those
differences: propose adding it. An existing Gates line without the install step
first is one of those differences: propose it with the install step added. An
existing `- Build:` line is one of those differences: propose removing it, since
temper no longer reads it. Pass 4 adds the board's lines and writes the file.

When Gates names a command, check that a card's roles may run it. Their commands go
through CC Safety Net and temper's own guard, which refuse some that a terminal
runs, such as any that touches `.env`. Write the whole file as it would be to a
draft in a temporary folder outside the repo, then run
`temper-preflight gates <draft>` from the main checkout. The first run installs CC Safety Net in temper's own folder, under
`~/.local/state/temper-watch/`.

- `OK` → carry on.
- **A gate is refused** → show the user the gate, the guard and its reason. Propose a
  gate that no longer needs what was refused, such as tests that get their values
  without a `.env`, and check the draft again.
- **Any other error** → show it, and stop.

Done when every field has a value the user confirmed, and the gates came back `OK` or are `none`.

## 4. Link the board

The temper watcher builds cards into pull requests on GitHub, and
`/temper:project` writes cards to the board this pass links.
`temper-preflight` and `temper-board` come with this plugin, on PATH while it is
enabled; if one isn't found, call it by its full path under this plugin's `bin/`.

1. Run `git remote get-url origin` and take `<owner>/<repo>` from it, from the
   SSH form (`git@github.com:<owner>/<repo>.git`) or the HTTPS one
   (`https://github.com/<owner>/<repo>.git`), without `.git`. With no `origin`, or
   one that isn't on GitHub, stop: temper builds only GitHub repos.
2. Run `temper-preflight creds`. It checks the Kaneo key file,
   `~/.config/temper/kaneo`, and the key against the server. If it fails, show its
   message, which says how to create the file or fix its mode, and stop. The key
   never goes into chat, a command, a file or a log: the user writes the file
   themselves, at a hidden prompt.
3. Run `temper-board workspaces`. With exactly one, use it. With more than one,
   ask which to use, listing them by name.
   Then check for a bot line with
   `grep -q '^bot=' ~/.config/temper/kaneo && echo has-bot || echo no-bot`, which
   prints no part of the key. On `has-bot`, check it isn't a placeholder with
   `grep -iqE '^bot=[^@]*@([^.@]+\.)*example\.(com|net|org)$' ~/.config/temper/kaneo && echo placeholder-bot`:
   on `placeholder-bot`, say the saved address is a placeholder, ask for the
   real one as below, and replace the `bot=` line with it, keeping the file's
   mode. On `no-bot`, ask for AI Snr Dev's email with no
   recommended or default address: the account's real one, made in Kaneo's admin
   panel. Refuse an address at `example.com`, `example.net` or `example.org` (or
   under one), say it is a placeholder, and ask again. Then append
   `bot=<email>` to that file.
   An email is not a secret, so the user can say it in chat. Ask only for the
   email; the key and password stay in the user's own file.
4. Run `temper-board projects --workspace <workspace id> --json '{"github":"<owner>/<repo>"}'`
   and show the projects by name and key. A project whose `attached` is not null
   is linked to another repo: list it as attached, with its line, and say it can't
   be chosen. When `.claude/temper.md` already has a `- Board: kaneo project <id>`
   line, name that project first. Then ask once: *Use an existing project or
   create a new one?*
   - **Existing project:** the user names one that isn't attached. Run
     `temper-board project-link --project <id> --workspace <workspace id> --json '{"github":"<owner>/<repo>"}'`.
     The pass renames To Do to Backlog when the project has no Backlog (the slug
     stays `to-do`, and any cards in it become Backlog cards), adds the temper
     columns the project lacks, re-flags temper's columns so Done is their only
     final one (never a column of the project's own), and orders every column by
     flow, temper's first and the project's own after. It adds the type labels,
     `Paused` and `docs-only` where the workspace lacks them. It never touches a
     card. It writes the `GitHub: <owner>/<repo>` line into the project's
     description, in place of any old `Repo:`, `Origin:` or `Loop:` line, and keeps
     the rest. Report
     `renamedColumns`, `addedColumns`, `reordered` and `addedLabels`, saying so
     when none changed. Then follow the column notes below. If it refuses because
     the project is linked to another repo,
     show its message and ask again. Linking moves no card, and the watcher builds
     only cards that carry a `type:` label. Tell the user that it moves a card in
     Ready with no `type:` label to Blocked, so any of their own cards there
     should leave that column first.
     When it was given a bot email, it also creates the `ai-snr-dev` role in the
     workspace if that is missing, and invites the bot's email with that role.
     Tell the user whether it did (`bot.roleCreated`, `bot.invited`). When
     `bot.role` is set, the account is already a member: if it is `ai-snr-dev`,
     say so. If it includes `owner`, say the bot account is the workspace's owner,
     that temper never changes an owner's role, and that the watcher skips this
     workspace's boards until AI Snr Dev is an account of its own. Any other role:
     name it, say the watcher skips this workspace's boards while the bot holds
     it, and ask once: *Change AI Snr Dev's role from `<role>` to `ai-snr-dev`?*
     On yes, run `temper-board bot-role --workspace <workspace id>` and report
     its `previousRole` and `role`; on no, leave it. The
     AI Snr Dev account itself is made by hand, once, in Kaneo's admin panel,
     with its email marked verified; it joins the workspace when it signs in.
   - **New project:** ask for the project's name and key, recommending a key: 2
     to 6 letters, such as `LINK`. It is the slug, and every ticket is the key and
     a number (`LINK-12`), so a key is letters and digits in runs joined by single
     dashes (`APP2`, `LINK-SHORTENER`); `project-create` refuses anything else,
     and `project-link` refuses a project whose key is anything else. Then run
     `temper-board project-create --workspace <workspace id> --json '{"name":"<name>","slug":"<key, lowercase>","github":"<owner>/<repo>"}'`.
     It adds temper's columns and the workspace labels too; report them as for
     an existing project (`renamedColumns`, `addedColumns`, `reordered`,
     `addedLabels`, `bot`), then follow the column notes below.
   - **Column notes** (both paths):
     - When `otherFinalColumns` isn't empty, name those columns and say they are the
       project's own, marked final, and left as they are.
     - When `todo` is set, a To Do column still stands next to a Backlog. With
       `tasks > 0`, say To Do is kept because it holds cards. With `tasks === 0`,
       ask once: *Delete the empty To Do column?* and explain the risk: Kaneo
       files a task created without a status under `to-do`, so with To Do gone
       such a task belongs to no column. On yes, run
       `temper-board column-delete-todo --project <id>` and report that it was
       deleted. If it refuses (exit 1, for example Kaneo's 409 when a task reached
       To Do meanwhile), show its message, say To Do is kept, and carry on with
       setup. On no, change nothing.
5. Add these two lines to the fields pass 3 settled, dropping any `- Origin:`
   line an old setup left, and write `.claude/temper.md`:

   ```markdown
   - Board: kaneo project <id>
   - GitHub: <owner>/<repo>
   ```

   Leave it uncommitted. Unless pass 5 puts it in the tools pull request, tell
   the user to commit it through their usual process: temper commands start
   only from a clean tree, and every worktree reads the committed copy. The
   watcher builds from what is on GitHub, so the file must reach the default
   branch there.

   When the default branch on GitHub has no `.claude/skills/qa/SKILL.md`, say
   that every card goes to Blocked until it is there, except a Chore with the
   label `docs-only`.
   The file says how to start and reach the product: temper's QA role follows it
   for that. The user writes it; setup doesn't. Point them to the example under
   "Set up a repo" in temper's README. For a whole project, `/temper:project` plans
   a first card that writes it.
6. Tell the user that the watcher runs on the dev VM, a Linux machine, and is
   installed there once: `npm install -g @gatebolt/temper`, then `temper install`,
   which checks the VM and asks for what it needs. It finds every linked board
   from Kaneo, so for a new repo the user only adds it to the VM's GitHub token,
   when that is limited to chosen repos. `temper status` on the VM shows whether
   the watcher can reach this repo.

Done when the project is linked, `.claude/temper.md` is written with every field,
the `Board:` line and the `GitHub:` line, and the user knows
about a missing QA skill, `npm install -g @gatebolt/temper` and `temper install`.

## 5. Standard tools

Load `temper:standards`. When the user accepts tools on a first setup, the new
`.claude/temper.md` goes in the tools pull request instead of being left
uncommitted, and the user isn't asked to commit it.

Done when it has opened the tools pull request, the user has declined it, nothing
is missing, or the pass stopped, and the missing-stack-skills line is shown.
