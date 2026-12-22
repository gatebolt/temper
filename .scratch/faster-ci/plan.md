# Faster CI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every CI job finishes in under 5 minutes: the tests split into 6 parallel jobs on the latest LTS Node, and temper's minimum Node becomes 26.

**Architecture:** The CI workflow gets a `checks` job (typecheck and lint once), a `tests` matrix over 6 splits using `node --test --test-shard`, a `test` summary job and the unchanged `validate`. The Node floor moves from "22.21+ or 24+" to "26+" in the one shared check (`checkNode`), the VM status message, `engines`, `.nvmrc` and the README.

**Tech Stack:** GitHub Actions on Blacksmith 2-vCPU runners, `actions/setup-node` with `lts/*`, Node's built-in test runner, pnpm.

**Spec:** `.scratch/faster-ci/spec.md`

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
.github/workflows/ci.yml ──calls──▶ pnpm scripts, node --test --test-shard
.github/workflows/release.yml ──uses──▶ ci.yml (workflow_call, unchanged contract)

bin/temper, bin/temper-preflight ──▶ lib/preflight.cjs  checkNode(version)
lib/vm/checks.ts nodeCheck ──────────▶ lib/preflight.cjs  checkNode(version)
```

| File | Its one job | Size after |
|---|---|---|
| `.github/workflows/ci.yml` | CI: `checks`, `tests` (6 splits), `test` summary, `validate` | ~85 lines (from 49) |
| `.github/workflows/release.yml` | unchanged apart from its two `node-version: 24` becoming `lts/*` | same |
| `lib/preflight.cjs` | `checkNode` accepts major ≥ 26; message `temper needs Node 26+; found v<x>.` | 2 lines shorter |
| `lib/vm/checks.ts` | `nodeCheck` message `temper needs 26+` | same |
| `package.json` | `engines.node` `>=26` | same |
| `.nvmrc` | `26` | same |
| `README.md` | Node 26+ everywhere; NodeSource `setup_26.x`; the Ubuntu apt step goes | ~3 lines shorter |

Contracts:
- `checkNode(version: string) → { ok: true } | { ok: false, message: string }`: unchanged shape; only the floor and the message change. `nodeCheck` and the `bin/` scripts keep calling it as they do.
- `ci.yml` stays callable with `workflow_call` and takes no inputs; release's `ci` job keeps needing it as a whole.
- Required checks after merge: `validate` and `test`. The `test` job's name is the contract with main's ruleset.

Why this shape, against the code-quality standard:
- **Readable without comments:** the three numbers that tune CI (split list, `WARN_AFTER_SECONDS`, `timeout-minutes`) sit together on the `tests` job under clear names; the split total comes from `strategy.job-total`, so 6 is written once.
- **One job each:** typecheck and lint move to `checks`, so a split does only install, build, test; the summary job only judges the splits.
- **No shims:** the old 22.21/23 special case and its comment go; the check becomes a single major-version comparison.
- **Short files:** no file grows past ~90 lines; no new module.
- No long file is replaced.

## Global Constraints

- Every CI job: `timeout-minutes: 5`.
- Splits: `split: [1, 2, 3, 4, 5, 6]`; warning past `WARN_AFTER_SECONDS: 240`.
- Every `actions/setup-node` in both workflows: `node-version: lts/*`. Keep the existing pinned action SHAs.
- Node floor: 26. Refusal message exactly `temper needs Node 26+; found v<version>.`; VM status text exactly `Node is <major.minor>, and temper needs 26+`.
- No test is added, removed, skipped or loosened; tests change only their version numbers and messages.
- The runner stays `blacksmith-2vcpu-ubuntu-2404`.
- Local runs of tests need Node 26: prefix commands with `PATH=/Users/agent-zayaan/.npm/_npx/bac97da9607b7ef2/node_modules/.bin:$PATH` (Node 26.15.1); the Mac's default Node is 22.21.
- Commits: subject only, `<type>: <what>` lowercase, at most 80 characters, no body, no trailer.
- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.

## Review Focus

1. A split that fails or is cancelled: the `test` summary job must fail, not be skipped (a skipped required check counts as passing). Pinned in Task 2's summary job (`if: always()` and a check of `needs.tests.result`).
2. A split with zero files (if the split count ever exceeds the file count): Node runs nothing and passes; acceptable, noted, no test.
3. Node 25 and 24 (between old and new floors): refused with the new message. Pinned in Task 1's test values.
4. The release workflow calling CI: `strategy.job-total` and the matrix work under `workflow_call` the same way. Checked by reading; the release is not run.
5. The glob order: `--test-shard` must come before the glob, or it is silently ignored and every split runs every file. Pinned in Task 2's step and checked on the PR run by counting files per split.

---

### Task 1: Node 26 is temper's minimum

**Files:**
- Modify: `test/preflight.test.mjs:29-57`, `test/package.test.ts:155`, `test/vm-status.test.ts:968`
- Modify: `lib/preflight.cjs:10-16`, `lib/vm/checks.ts:165`
- Modify: `package.json:18`, `.nvmrc`, `README.md:36-47` and `:1344`

**Interfaces:**
- Consumes: nothing.
- Produces: `checkNode(version)` accepting major ≥ 26, refusing below with `temper needs Node 26+; found v<version>.`

- [ ] **Step 1: Change the tests' version numbers**

`test/preflight.test.mjs`, test renamed `node below 26 is refused with the clear message`:
- `message = (v) => \`temper needs Node 26+; found v${v}.\``
- refused: `['20.11.0', '22.21.0', '23.5.0', '24.0.0', '24.24.0', '25.9.9']`; `checkNode('v25.9.9')` refused with `message('25.9.9')`
- accepted: `['26.0.0', '26.15.1', '27.0.0']`
- the bin loop: `[['25.9.9', 1], ['26.0.0', 0]]`
- `r2220` becomes `r25` with override `25.9.9`, refused; `r2221` becomes `r26` with override `26.0.0`, `stdout` `'node v26.0.0 ok\n'`
- keep the `20.11.0` run and the final `good` run as they are.

`test/package.test.ts:155`: `said = 'temper needs Node 26+; found v18.19.1.\n'`.
`test/vm-status.test.ts:968`: `'Node is 20.18, and temper needs 26+'`.

- [ ] **Step 2: Run them to see them fail**

Run: `PATH=<node 26>:$PATH node --test test/preflight.test.mjs test/vm-status.test.ts` and `PATH=<node 26>:$PATH pnpm build && PATH=<node 26>:$PATH node --test test/package.test.ts`
Expected: FAIL on the message and the accepted/refused versions.

- [ ] **Step 3: Raise the floor**

`lib/preflight.cjs` `checkNode`: ok when the major is 26 or more; message `'temper needs Node 26+; found v' + found + '.'`; the NODE_USE_ENV_PROXY comment goes. Keep the file's old-Node syntax (`var`, no arrow functions). `lib/vm/checks.ts:165`: `temper needs 26+`. `package.json` `engines.node`: `">=26"`. `.nvmrc`: `26`.

README: lines 36–37 and 1344 say `Node 26+`. The watcher bullet at 40–47 becomes: `Node 26+, with npm, from [NodeSource](https://github.com/nodesource/distributions) (Ubuntu's own package is too old, and with it temper only says which Node it needs):` followed by the same code block with `setup_26.x`. Leave line 529 (npm's global folder) alone.

- [ ] **Step 4: Run them to see them pass**

Same commands as Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/preflight.cjs lib/vm/checks.ts package.json .nvmrc README.md test/preflight.test.mjs test/package.test.ts test/vm-status.test.ts
git commit -m "feat: temper needs node 26 or newer"
```

---

### Task 2: CI splits the tests over 6 jobs on the latest LTS

**Files:**
- Modify: `.github/workflows/ci.yml`, `.github/workflows/release.yml` (its two `node-version: 24` lines only)

**Interfaces:**
- Consumes: Task 1's `.nvmrc` (no longer read by CI) and engines `>=26`.
- Produces: required check names `validate` and `test`.

Jobs in `ci.yml` (keep `on`, `permissions`, `concurrency`, `env` as they are; every job `runs-on: blacksmith-2vcpu-ubuntu-2404`, `timeout-minutes: 5`, setup-node `node-version: lts/*`):

- `checks`: checkout, setup-node, pnpm setup, `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`.
- `tests`, named `test (${{ matrix.split }}/${{ strategy.job-total }})`: `fail-fast: false`, `matrix.split: [1, 2, 3, 4, 5, 6]`, `env.WARN_AFTER_SECONDS: 240`; checkout, setup-node, pnpm setup, install, `pnpm build`, then the timed test step below.
- `test`: `needs: tests`, `if: always()`, one step that fails unless `needs.tests.result == 'success'`.
- `validate`: as now, with `node-version: lts/*` in place of `node-version-file`.

The timed test step (the shard flag must come before the glob, or Node ignores it and runs every file):

```yaml
      - name: Test split ${{ matrix.split }} of ${{ strategy.job-total }}
        env:
          SHARD: ${{ matrix.split }}/${{ strategy.job-total }}
        run: |
          started=$SECONDS
          node --test --test-shard="$SHARD" 'test/*.test.{mjs,ts}'
          took=$((SECONDS - started))
          if [ "$took" -gt "$WARN_AFTER_SECONDS" ]; then
            echo "::warning::Test split $SHARD took ${took}s, past ${WARN_AFTER_SECONDS}s: raise the split count in .github/workflows/ci.yml."
          fi
```

`release.yml`: both `node-version: 24` become `node-version: lts/*`; nothing else changes.

- [ ] **Step 1: Write `ci.yml` and the release lines as above**

- [ ] **Step 2: Check the workflows parse**

Run: `npx --yes @action-validator/cli@0.6.0 .github/workflows/ci.yml && npx --yes @action-validator/cli@0.6.0 .github/workflows/release.yml`
Expected: no errors. Then `pnpm exec prettier --check .github/workflows`: clean.

- [ ] **Step 3: Check the splits cover every file once**

Run, with Node 26 on PATH: for each `i` in 1–6, `node --test --test-shard=$i/6 --test-reporter=tap 'test/*.test.{mjs,ts}'` is too slow to run here, so instead confirm the assignment rule on the real file list:

```bash
ls test/*.test.mjs test/*.test.ts | sort | awk '{print (NR-1)%6+1, $0}' | sort -n | awk '{c[$1]++} END {for (s in c) print s, c[s]}'
```

Expected: six lines whose counts add up to the number of test files (85). The real per-split file lists are counted from the PR's CI logs in the check.

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/ci.yml .github/workflows/release.yml
git commit -m "ci: split the tests over 6 jobs on the latest lts node"
```

---

## After the tasks (controller, not an implementer)

- The PR's own CI run is the acceptance check: every job under 5 minutes, the slowest split near 2½ minutes (over 3 minutes: raise the split count in a follow-up commit), the six splits' file counts adding up to 85 with no file twice, and `test` green only after all splits.
- Main's ruleset required checks change from `validate`, `test (22.21)`, `test (24)` to `validate`, `test`, run only after the user says yes to the exact command, just before merging.
