---
name: standards
description: "Offers a repo the recognised lint, format and type tools its stack lacks, in their own pull request. Load when /temper:setup tells you to."
---

# Standards

`/temper:setup` loads you after it has written `.claude/temper.md`, from the repo's
main checkout. You offer the recognised tools the repo lacks, once, and add the
ones the user accepts in their own pull request. The repo's own tool config always
wins: you never override or extend it.

The **default branch** is as `temper:start` defines it in `## The default branch`,
and commit subjects and the pull request title as its `## Commits and titles` does.

## 1. The stack

Read the stack as `temper:stack-skills`' `## The stack` section says.

Done when you can name each language and framework in the repo.

## 2. The recognised tools

Each stack has three categories: linter, formatter and type checker. These are the
recognised tools for each:

| Stack | Linter | Formatter | Type checker |
|---|---|---|---|
| JavaScript / TypeScript | ESLint with `@eslint/js` recommended (plus typescript-eslint's recommended config only when the repo uses TypeScript), in a flat config `eslint.config.js` (or `.mjs`) | Prettier, gated with `prettier --check` | `tsc --noEmit` |
| Python | Ruff, gated with `ruff check` | Ruff, gated with `ruff format --check` | none |
| Go | `go vet` and staticcheck | gofmt, gated with `test -z "$(gofmt -l .)"` | the compiler |
| Rust | Clippy, gated with `cargo clippy -- -D warnings` | rustfmt, gated with `cargo fmt --check` | the compiler |

A category marked `none` or `the compiler` is never offered: there is nothing to
add. For a plain JavaScript repo with no TypeScript, the type checker is `none`.

For any other stack, name the ecosystem's dominant official or de facto tool for
each category and say why it is the one. The user confirms it in the offer.

Done when every stack in the repo has a tool, `none` or `the compiler` for each
category.

## 3. What's missing

Check each category for each stack. A category is **covered** when the repo
already configures or runs any tool for it: a config file, a dependency, a package
script, a `Makefile` target or a CI step.

A covered category is never touched, even when its setup is thinner than
recommended: don't add rules, plugins or a second tool to it. Only empty
categories are offered.

Done when you have the list of empty categories, each with its recognised tool.

## 4. Present but not gated

A tool configured in the repo whose command isn't in the Gates field of
`.claude/temper.md` is proposed for Gates. Run it on the whole repo now, in
check mode only: `--check` or its equivalent, never `--fix` or `--write`, so the
main checkout is left as it was. A tool with no read-only mode is never run by
this skill: propose its changed-files form from step 5 straight away.

- **It passes** → propose its command as it is.
- **It fails** → propose the changed-files form from step 5, so existing problems
  don't block every run.

Done when every configured tool is in Gates or proposed for it.

## 5. Changed files only

A tool newly added in step 7 starts in the changed-files form, since the repo has
never been checked by it. The changed-files form is a script in the repo — a
`lint:changed` style package script, or `scripts/<tool>-changed.sh` — that:

1. finds the merge-base with `origin/<default branch>`, falling back to the local
   default branch when there is no remote copy;
2. lists the files changed since the merge-base, leaving out deleted paths
   (`git diff --name-only --diff-filter=d <merge-base>`);
3. keeps only the tool's file types;
4. exits 0 without running the tool when no matching file changed, because
   ESLint, Ruff and their kind check the whole repo when given no files;
5. otherwise runs the tool on those files and exits with its result. A tool that
   works on packages or crates rather than files (`go vet`, staticcheck, Clippy,
   `tsc --noEmit`) runs on the packages holding those files, or on the whole
   project when it can't be narrowed. A tool that reports problems by printing
   them rather than by its exit code, such as `gofmt -l`, must be turned into a
   non-zero exit when it prints anything.

The script must run unchanged on macOS, whose `/bin/bash` is 3.2, and on Linux.
Write it in POSIX sh (`#!/bin/sh`), with no bash 4 or bash-only features:
no `mapfile` or `readarray`, no arrays, no `<(...)`, no `[[ ]]`. Keep the file
list in a variable or a pipe, as in:

```sh
files=$(git diff --name-only --diff-filter=d "$base" | grep -E '\.(js|mjs|cjs|ts|tsx)$')
[ -z "$files" ] && exit 0
printf '%s\n' "$files" | xargs npx eslint --
```

Test the list for emptiness before `xargs`. GNU `xargs` runs the tool once with
no files on empty input, and BSD `xargs` doesn't, so `xargs` alone can't decide
step 4.

The Gates line calls the script, not the tool.

Done when each proposed tool has its Gates command, as-is or a script that runs
on both macOS and Linux.

## 6. The offer

If nothing is missing and every configured tool is already in Gates, say so in
one line and go to step 8.

Otherwise show what would be added, all at once:

- the tools, as dev dependencies;
- each one's config, with its recommended settings;
- the scripts from step 5;
- the new Gates line, whose first command is still the stack's install step, as
  `/temper:setup`'s Gates field says, since the new tools are dev dependencies a
  fresh clone doesn't have yet. When the tools give the repo its first install
  step, the `- Install:` line changes to that step too;
- where they go: a new branch `chore/standard-tools`, pushed and opened as a pull
  request.

Ask once whether to add them. The user can accept all or name the ones they
want.

If the user declines, nothing is added and setup carries on with what exists, from
step 8.

Done when the user has accepted some tools or declined.

## 7. The tools pull request

From the main checkout.

The main checkout's `.claude/temper.md` is never edited in this step: the new
Gates line is written only in the worktree. When this pass stops — at any item
below, before or after the worktree exists — it ends with nothing added to the
main checkout's files. `.claude/temper.md` stays exactly as setup left it: a new file
stays uncommitted for the user, with its Gates line naming no new script. Any stop
or failure after item 3 removes the worktree with
`git worktree remove .claude/worktrees/standard-tools`, never `--force`; if git
refuses, name the folder for the user. Whenever this pass stops, step 8 still
runs.

1. **Where `.claude/temper.md` stands.**
   - **Committed** — `git cat-file -e origin/<default branch>:.claude/temper.md`
     succeeds.
   - **Committed but not pushed** — the check above fails but
     `git ls-files --error-unmatch .claude/temper.md` succeeds. Tell the user to
     push it first, and stop this pass.
   - **New** — neither succeeds: it is the uncommitted file setup just wrote.
2. **Nothing in the way.** `git fetch origin`, then confirm that no branch
   `chore/standard-tools` exists in `git branch --list` or
   `git ls-remote --heads origin`, and no folder `.claude/worktrees/standard-tools`
   exists. If one does, name it, tell the user to remove or merge that stale
   branch or folder and run setup again, and stop this pass.
3. **The worktree.**
   `git worktree add .claude/worktrees/standard-tools -b chore/standard-tools origin/<default branch>`.
   The branch is always `chore/standard-tools`.
4. **The changes.** In that worktree, add the accepted tools as dev dependencies
   with their recommended config and the scripts, and install the dependencies.
   Run each new Gates command and confirm it passes. A command that fails is
   dropped from the pull request, with its tool, config and script; report it.
   Then put the new Gates line in `.claude/temper.md`, and the new `- Install:`
   line when the tools gave the repo its first install step:
   - **Committed** → update those lines in the worktree.
   - **New** → copy `.claude/temper.md` itself into the worktree with the new
     lines. One pull request brings settings and tools together, so no Gates
     line names a script before it exists.
5. **The pull request.** Commit following the Commits field, push the branch, run
   `gh pr create`, and report the pull request's URL. The commit subjects and the
   title follow start's **Commits and titles** with the type `chore` and no
   ticket. If any of these fails, report it and keep the main checkout's copy of
   `.claude/temper.md` as it is.
6. **Only once the URL is reported**, and only for a new `.claude/temper.md`:
   delete the uncommitted copy from the main checkout, and tell the user: don't
   commit `.claude/temper.md` after all — it's in the tools pull request; merge
   the pull request instead.
7. **Clean up.** Once the pull request is open, remove the worktree from the main
   checkout with `git worktree remove .claude/worktrees/standard-tools`, never
   `--force`. If it refuses, report why and leave it.

The main checkout is otherwise left as it was.

If the user declined tools in step 6, setup behaves as today: `.claude/temper.md`
stays uncommitted for the user to commit.

Done when the pull request is open, its URL reported and its worktree removed, or
the user declined, or this pass stopped naming what is in the way.

## 8. Stack skills

This step runs on every path: tools added, declined or the pass stopped. Name, in
one line, the stack skills that would apply but aren't installed: each framework
in the stack with no installed skill, as `temper:stack-skills`' `## Choosing`
notes them, or say none. Don't offer to install them.

Done when the line is written.
