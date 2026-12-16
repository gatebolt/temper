---
name: standards
description: "Offers a repo the recognised lint, format and type tools its stack lacks, in their own pull request. Load when /temper:setup tells you to."
---

# Standards

`/temper:setup` loads you after it has written `.claude/temper.md`, from the repo's
main checkout. You offer the recognised tools the repo lacks, once, and add the
ones the user accepts in their own pull request. The repo's own tool config always
wins: you never override or extend it.

The **default branch** is as `temper:start` defines it in `## The default branch`.

## 1. The stack

Read the stack as `temper:stack-skills`' `## The stack` section says.

Done when you can name each language and framework in the repo.

## 2. The recognised tools

Each stack has three categories: linter, formatter and type checker. These are the
recognised tools for each:

| Stack | Linter | Formatter | Type checker |
|---|---|---|---|
| JavaScript / TypeScript | ESLint with typescript-eslint's recommended config, in a flat config `eslint.config.js` (or `.mjs`) | Prettier, gated with `prettier --check` | `tsc --noEmit` |
| Python | Ruff, gated with `ruff check` | Ruff, gated with `ruff format --check` | none |
| Go | `go vet` and staticcheck | gofmt, gated with `gofmt -l` (any output is a failure) | the compiler |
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
`.claude/temper.md` is proposed for Gates. Run it on the whole repo now:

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
   project when it can't be narrowed.

The Gates line calls the script, not the tool.

Done when each proposed tool has its Gates command, as-is or a script.

## 6. The offer

If nothing is missing and every configured tool is already in Gates, say so in
one line and go to step 8.

Otherwise show what would be added, all at once:

- the tools, as dev dependencies;
- each one's config, with its recommended settings;
- the scripts from step 5;
- the new Gates line.

Ask once whether to add them. The user can accept all or name the ones they
want.

If the user declines, nothing is added and setup carries on with what exists.

Done when the user has accepted some tools or declined.

## 7. The tools pull request

From the main checkout:

1. `git fetch origin`, then
   `git worktree add .claude/worktrees/standard-tools -b chore/standard-tools origin/<default branch>`.
   The branch is always `chore/standard-tools`.
2. In that worktree, add the accepted tools as dev dependencies with their
   recommended config and the scripts. Run each new Gates command there and
   confirm it passes.
3. Put the new Gates line in `.claude/temper.md`:
   - **Committed on the default branch** — `git cat-file -e
     origin/<default branch>:.claude/temper.md` succeeds → update its Gates line
     in the worktree.
   - **New** — the uncommitted file setup just wrote → copy `.claude/temper.md`
     itself into the worktree with the new Gates line, then delete the
     uncommitted copy from the main checkout. One pull request brings settings
     and tools together, so no Gates line names a script before it exists. Tell
     the user to commit nothing and merge the pull request instead.
4. Commit following the Commits field, push the branch, run `gh pr create`, and
   report the pull request's URL.

The main checkout is otherwise left as it was.

If the user declined tools in step 6, setup behaves as today: `.claude/temper.md`
stays uncommitted for the user to commit.

Done when the pull request is open and its URL reported, or the user declined.

## 8. Stack skills

Name, in one line, the stack skills that would apply but aren't installed, as
`temper:stack-skills`' `## Choosing` notes them, or say none. Don't offer to
install them.

Done when the line is written.
