# Local role evals Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `pnpm evals` runs the role evals on the user's Mac on their Claude subscription, and GitHub runs none.

**Architecture:** The Evals workflow stays, with a job condition that is always false. A small script checks the machine, builds the eval folder with the existing `scripts/eval-folder.ts`, adds a tools folder the sandbox can read, and runs `claude plugin eval` with a short PATH and no API key.

**Tech Stack:** TypeScript that Node 26 strips, `node:test`, no new dependency.

**Spec:** `.scratch/local-evals/spec.md`. The evidence for each workaround is in `.scratch/local-evals/research/mac-evals.md`.

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:work`'s `temper:work-feature` skill, at B6, which checks the branch
and opens the pull request. temper's finish takes the place of
`superpowers:finishing-a-development-branch` here.

Before writing code, every implementer loads `temper:stack-skills`' Writing section.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

While working, for each file you change, run only the test files that mention it
by path, file name, or the name it's known by — its file name without extension,
or its folder's name for an index file like `SKILL.md` or `index.*` (search the
repo's test folder for each); when none do, run no tests. A test that reaches it
only indirectly is left to the gate run. Don't run the full suite inside a task.
After the last task, and before the final whole-branch review, the controller runs
every gate command in `.claude/temper.md` once; not an implementer.

## Code design

```
package.json "evals"
   └── scripts/run-evals.ts          the command
         ├── scripts/eval-checks.ts  may this machine run the evals?
         ├── scripts/eval-tools.ts   tools the sandbox lets a session use
         ├── scripts/eval-folder.ts  (unchanged, run as a child process)
         └── claude plugin eval      (child process)
```

| File | Its one job | Rough size |
|---|---|---|
| `scripts/run-evals.ts` | Reads the arguments, runs the checks, builds the folder, runs the evals, cleans up | 90 lines |
| `scripts/eval-checks.ts` | Says why the evals can't start: an old Node, or no subscription login. Pure, no I/O | 30 lines |
| `scripts/eval-tools.ts` | Puts node, npm and a `git` wrapper in one folder | 35 lines |
| `test/run-evals.test.ts` | Runs the command against a fake `claude` | 200 lines |
| `test/eval-checks.test.ts` | The Node check, which a child process can't show on one Node version | 25 lines |

Contracts:

- `nodeProblem(version: string, required: string): string | null` and `loginProblem(authStatus: string): string | null`. `null` means no problem; a string is the message for the user.
- `addTools(evalFolder: string): string` returns the folder to put first on the PATH.

Why this split: the checks are decisions and hold no I/O, so each is tested by its values. The tools folder is the macOS workaround, so it can go in one piece if Claude Code's sandbox changes. The command only puts them in order. `eval-folder.ts` stays as it is, because the workflow still uses it. No long file is replaced.

## Global Constraints

- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.
- Never run a real eval or a real `claude plugin eval` in a task or a test. The controller does the one real run, after the last task.
- Change no configuration on this Mac: no installs, no `git config --global`, no edit to `~/.claude`, `~/.zshrc` or fnm's defaults.
- Use Node 26 for every command, for this command only: `export PATH="$HOME/.local/share/fnm/node-versions/v26.15.1/installation/bin:$PATH"`.
- The evals, prompts, graders, briefs and `scripts/eval-folder.ts` do not change.
- Erasable TypeScript only: no enums, namespaces or decorators. No `eslint-disable`. Names explain the code; a comment only gives a reason the code can't.
- Commits: `feat(TEMPER-135): <what>`, subject line only, lowercase, at most 80 characters, no body and no trailer, not even Co-Authored-By.

## Review Focus

1. The first argument is an option (`pnpm evals --runs 1`): every eval runs, and the option is passed on. Pinned in Task 2.
2. Ctrl-C part way through: the temporary folder still goes, and the exit status is not 0. Pinned in Task 2.
3. `claude auth status` prints no JSON, as when it fails: the user is told to log in, with no stack trace. Pinned in Task 2.
4. An API key is set in the shell of someone who has a subscription: the run goes ahead without the key. Pinned in Task 2.
5. The workflow is started by hand while disabled: no job runs. Pinned in Task 1.

---

### Task 1: Disable the Evals workflow

**Files:**
- Modify: `.github/workflows/evals.yml:1-31`
- Test: `test/evals-workflow.test.ts`

- [ ] **Step 1: Write the failing test.** In `test/evals-workflow.test.ts`, delete the tests `the evals run on every pull request, on main and by hand` and `a pull request from a fork skips the evals`. Make the `if` of the `Job` type `string | boolean`, and `pull_request` and `push` in the `on` type go. Add:

```ts
test('the workflow is disabled: only a person can start it, and then its job never runs', () => {
  assert.deepEqual(Object.keys(workflow().on), ['workflow_dispatch']);
  assert.deepEqual(Object.keys(workflow().jobs), ['evals']);
  assert.equal(job().if, false);
});

test('the workflow says first that it is disabled, and points to the local command', () => {
  const opening = read('.github', 'workflows', 'evals.yml').split('\nname:')[0];
  assert.match(opening, /^# DISABLED/);
  assert.match(opening, /pnpm evals/);
});
```

- [ ] **Step 2: Run it.** `node --test test/evals-workflow.test.ts`. Expected: the two new tests fail and the others pass.

- [ ] **Step 3: Disable the workflow.** The file opens with:

```yaml
# DISABLED: this workflow runs no evals, because each run spends API credits.
# Run them on your own machine instead, on a Claude subscription, with `pnpm evals`: see "The role evals" in the README.
# To enable it: put back the two triggers and the job's condition, commented out below, and add API credits.
name: Evals

on:
  # pull_request:
  #   branches: ["**"]
  # push:
  #   branches: [main]
  workflow_dispatch:
```

and the job with:

```yaml
    # if: github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository
    if: false
```

Every step stays as it is.

- [ ] **Step 4: Run it.** `node --test test/evals-workflow.test.ts`. Expected: all pass.

- [ ] **Step 5: Commit.** `feat(TEMPER-135): disable the evals workflow, which spends api credits`

---

### Task 2: `pnpm evals`

**Files:**
- Create: `scripts/eval-checks.ts`, `scripts/eval-tools.ts`, `scripts/run-evals.ts`
- Modify: `package.json` (scripts), `README.md` ("The role evals", lines 1538-1556)
- Test: `test/eval-checks.test.ts`, `test/run-evals.test.ts`

**Interfaces:**
- Consumes: `node scripts/eval-folder.ts <new folder>`. It exits 1 and names each missing plugin on stderr. It finds `claude` on the PATH, so run it with the caller's own environment.
- Produces: `"evals": "node scripts/run-evals.ts"` in `package.json`, and the contracts in Code design.

- [ ] **Step 1: Write the failing test of the checks**, in `test/eval-checks.test.ts`:

```ts
test('an older Node than the repo needs is refused, and the message says how to change it', () => {
  assert.equal(nodeProblem('26.15.1', '>=26'), null);
  assert.equal(nodeProblem('27.0.0', '>=26'), null);
  const problem = nodeProblem('22.21.0', '>=26');
  for (const part of ['22.21.0', '26', 'fnm use']) assert.ok(problem?.includes(part), part);
});

test('only a claude.ai login with a subscription passes', () => {
  const status = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' };
  assert.equal(loginProblem(JSON.stringify(status)), null);
  const refused = [
    { ...status, loggedIn: false },
    { ...status, authMethod: 'api_key' },
    { ...status, apiProvider: 'bedrock' },
    { ...status, subscriptionType: null },
  ].map((each) => JSON.stringify(each));
  for (const text of [...refused, '', 'not json']) assert.match(loginProblem(text) ?? '', /claude auth login/, text);
});
```

- [ ] **Step 2: Run it.** `node --test test/eval-checks.test.ts`. Expected: fails, module not found.

- [ ] **Step 3: Write `scripts/eval-checks.ts`** with the two functions. `required` is `engines.node` from `package.json`; compare major versions only. Run the test again. Expected: pass.

- [ ] **Step 4: Write the failing tests of the command**, in `test/run-evals.test.ts`. Follow `test/eval-folder.test.ts`: `fakeBin`, `tempDir`, and `spawnSync(process.execPath, [SCRIPT, ...args])`. The fake `claude` is a shell script that answers `plugin list --json` with four made-up plugins and `auth status` with a login the test chooses. On `plugin eval` it writes its arguments, one a line, and its environment to files. It also writes the output of `command -v git node npm`, `git --version`, `node --version` and `npm --version`, then exits with the status the test chooses. Give the script `TMPDIR` as a new `tempDir`, so a test can list what is left in it. The tests:

  - `every eval runs by default`: the recorded arguments hold `--case` then `*`.
  - `a pattern and any options after it are passed on`: `['engineer-*', '--runs', '1']` gives `--case` then `engineer-*`, and the arguments end with `--runs`, `1`.
  - `an option in place of the pattern runs every eval`: `['--runs', '1']` gives `--case` then `*`, and ends with `--runs`, `1`.
  - `the sandbox stays on and nothing is published`: the arguments hold `--no-publish`, `--scaffold` and `--trust-plugin`, `--ablation` then `none`, and `--concurrency` then `8`.
  - `the evals get the tools the workflow grants`: every argument after `--allow-tools` up to the next option equals the workflow's list, read from `.github/workflows/evals.yml`.
  - `no API key reaches claude`: with `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` set, neither name is in the environment recorded for `auth status` or for `plugin eval`.
  - `git, node and npm work on the PATH the evals get`: the three `command -v` paths are inside the eval folder, each version command printed a version, and `node --version` is `process.version`.
  - `no folder on that PATH is in the user's home`: no entry starts with the `HOME` the test gave.
  - `without a subscription login no eval starts`: an `api_key` login exits 1, stderr names `claude auth login`, and `plugin eval` was never called.
  - `a plugin that is not installed is named and no eval starts`: exits 1, stderr holds its id, and `plugin eval` was never called.
  - `the exit status is the eval's own and the temporary folder goes`: for 0, 1 and 2, the same status comes back and `TMPDIR` is empty.
  - `Ctrl-C stops the evals and removes the temporary folder`: use `spawn`; the fake `claude` writes a file, then runs `exec sleep 30`. Once that file exists, send `SIGINT` to the script. The exit status is not 0, `TMPDIR` is empty, and the fake's pid is gone.

- [ ] **Step 5: Run them.** `node --test test/run-evals.test.ts`. Expected: all fail, script not found.

- [ ] **Step 6: Write `scripts/eval-tools.ts`**, `addTools(evalFolder: string): string`. It makes `<evalFolder>/tools/bin` with:
  - `node`, `npm` and `npx` from the folder of `process.execPath`, links kept as links, and `<node install>/lib/node_modules/npm` at `<evalFolder>/tools/lib/node_modules/npm`, so those links resolve. Copy with `cpSync` and `constants.COPYFILE_FICLONE`, which takes no disk space where the file system can share it.
  - `git`, mode 755: `#!/bin/sh`, then `exec "<path>" "$@"`, where `<path>` is `git` inside the folder `git --exec-path` prints. One comment gives the reason: on macOS, `/usr/bin/git` is a launcher that fails in the eval's sandbox, and the sandbox hides the real one from a PATH search.

- [ ] **Step 7: Write `scripts/run-evals.ts`.** In this order: `nodeProblem`; the environment without `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN`; `loginProblem` on the stdout of `claude auth status`; a new folder from `mkdtempSync` in `tmpdir()`; `eval-folder.ts` into `<that folder>/temper`; `addTools`; then the evals. A problem goes to stderr and exits 1. Details the tests leave open:
  - `claude` is found on the caller's PATH and called by its `realpathSync` path, as the evals' PATH doesn't hold it.
  - The PATH is `[tools bin, '/usr/bin', '/bin', '/usr/sbin', '/sbin']`. One comment gives the reason: the sandbox can't read the user's home, and looking up a program stops at the first folder it can't read.
  - The arguments after `plugin eval <folder>` are the workflow's, with `--case <pattern>`, `--concurrency 8` and `--output-dir evals/results/<ISO time, colons as dashes>` in the repo, which git ignores. There is no `--tag` and no `--keep-temp`. The user's options come last.
  - Use `spawn` with `stdio: 'inherit'`, not `spawnSync`, so `SIGINT` and `SIGTERM` can be passed to the child, and the folder is removed in a `finally`.
  - The last line printed names the results folder.

- [ ] **Step 8: Run them.** `node --test test/run-evals.test.ts test/eval-checks.test.ts`. Expected: all pass.

- [ ] **Step 9: Add the package script and rewrite the README section.** Keep the count of 29 evals, the 3 runs each, "a full run is 87 Claude sessions", and the `eval-prompts.ts` sentence. The section says, in this order: the evals run on your own machine, never in CI; the three commands (`pnpm evals`, `pnpm evals 'engineer-*'`, `pnpm evals engineer-build`), and that options after the pattern go to `claude plugin eval`, such as `--runs 1` or `--keep-temp`; it needs Node 26 (`fnm use`), temper's four plugins and a claude.ai subscription login, ignores any API key, and counts towards the plan's limits; the sandbox stays on and nothing on the machine is changed; the report is in `evals/results/`; `.github/workflows/evals.yml` is disabled, and its first lines say how to enable it, which needs the `ANTHROPIC_API_KEY` secret and API credits. Leave out what is only true of CI runs. Run the test files that mention `README.md` or `package.json`. Expected: all pass.

- [ ] **Step 10: Commit.** `feat(TEMPER-135): run the role evals locally with pnpm evals`

---

## After the last task: the controller

- [ ] Run every gate in `.claude/temper.md` once.
- [ ] Run `pnpm evals` in full: 29 evals, 3 runs each, on this Mac. Expected: exit 0. For a failure, read the session's log by running that one eval again with `--keep-temp`. Fix a fault of the Mac set-up in `eval-tools.ts` or `run-evals.ts`. When a role got something wrong, report it to the user and change no grader.
- [ ] Check that `~/.claude/settings.json`, the installed plugins and `~/.gitconfig` are as they were before the run.
