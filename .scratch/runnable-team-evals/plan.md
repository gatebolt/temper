# Runnable Team Evals Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** All 27 team evals run in CI with temper's four plugins loaded, a working sandbox, and Skill checks that pass only when the skill loaded.

**Architecture:** A script assembles a throwaway plugin folder from temper's tracked files and the installed plugins its manifest depends on. A workflow of its own installs the plugins, prepares the sandbox, calls the script and runs `claude plugin eval` on the folder. The Skill graders read the session trace.

**Tech Stack:** Node 26 running TypeScript directly, `node:test`, GitHub Actions, Claude Code 2.1.355.

**Spec:** `.scratch/runnable-team-evals/spec.md`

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

```text
.github/workflows/evals.yml
  ├─ installs the four plugins (claude plugin install)
  ├─ prepares and checks the sandbox
  ├─ scripts/eval-folder.ts ──reads──> .claude-plugin/plugin.json, claude plugin list --json
  │     └─writes─> <folder>/                      temper's tracked files
  │                <folder>/dependencies/<name>/  one copy for each plugin
  │                <folder>/evals/*/case.yaml     with plugins: added
  └─ claude plugin eval <folder> ──reads──> evals/*/graders/skill-*.md
```

| File | Its one job | Rough size |
|---|---|---|
| `scripts/eval-folder.ts` (new) | assemble the throwaway folder | 60 lines |
| `.github/workflows/evals.yml` (new) | run the evals in CI | 90 lines |
| `evals/*/graders/skill-*.md` (30 changed) | pass when one skill loaded | 3 lines each |
| `README.md` (changed) | say how the evals run | 25 lines |
| `test/eval-folder.test.ts`, `test/evals-workflow.test.ts` (new), `test/evals-layout.test.ts` (changed) | tests, not counted | |

About 265 lines of the 400 allowed.

**Contracts**
- Workflow to script: `node scripts/eval-folder.ts <folder>`, where `<folder>` does not exist yet. Exit 0 with one `<id> <version>` line for each plugin; exit 1 naming every plugin that is not installed, with nothing written; exit 2 on wrong arguments.
- Script to `claude plugin eval`: a plugin folder whose every `case.yaml` lists temper and its plugins, relative to the case folder.

**Why this split**
- One job each: the script knows folders, the workflow knows CI, a grader knows one skill.
- Testable: the script runs for real against a stand-in `claude`; the workflow is read as data.
- Loose coupling: the list of plugins comes from temper's manifest, so adding a dependency changes no eval code.
- Right-sized: one script and no shared library. It is not part of `scripts/eval-files.ts`, which writes files the repo keeps, while this writes a folder nobody keeps.
- No long file is replaced.

## Global Constraints

- At most 400 added lines of code in the branch, tests not counted.
- Code readable without comments, clear names, no `eslint-disable`, no shims, no backward compatibility.
- `lib/` and `scripts/` hold only TypeScript that Node can strip: no enums, namespaces or decorators.
- `ci.yml` and `release.yml` do not change.
- Nothing is installed or changed on the user's Mac, `snrdev-temper-01` or incus1. No task runs `claude plugin eval`: it costs money.
- `--trust-plugin` appears only in `.github/workflows/evals.yml`.
- Every action is pinned to a commit, with its version in a comment, as in `ci.yml`.
- Commit subjects are `<type>(TEMPER-116): <what>`, lowercase, at most 80 characters, with no body and no trailer, not even Co-Authored-By.
- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.

## Review Focus

1. A plugin is not installed: the script stops before any session is paid for and names every missing one (Task 2).
2. A dependency holds relative symlinks: the copy keeps them relative, not pointing at the installed plugin (Task 2).
3. A role writes about a skill, or asks for one that fails: the Skill check fails (Task 1).
4. A pull request from a fork: the job is skipped, not red (Task 3).
5. The API key lands in a session log: the results are deleted, not uploaded, since the repo is public (Task 3).

---

### Task 1: Skill checks that need a successful load

**Files:**
- Modify: the 30 files that `grep -rl '^tool: Skill' evals` lists
- Test: `test/evals-layout.test.ts`

**Interfaces:**
- Produces: nothing a later task uses.

- [ ] **Step 1: Change the tests**

In `test/evals-layout.test.ts`, give `Grader` a `pattern?: string` and let `target` be `string | { source?: string; path?: string }`. Replace `loadsSkill` with these, and use `checksSkillLoads` in the "every skill a role must load has a Skill grader" test:

```ts
const toolResult = (content: string) =>
  JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content }] } });

function checksSkillLoads({ type, target, pattern }: Grader, skill: string): boolean {
  if (type !== 'regex' || target !== 'trace' || pattern === undefined) return false;
  return new RegExp(pattern).test(toolResult(`Launching skill: ${skill}`));
}
```

Add:

```ts
test('no grader passes on a skill that was only asked for, failed to load or was written about', () => {
  for (const { dir, name, evalCase } of cases()) {
    for (const skill of ROLE_SPECS[evalCase.invocation.role].skills) {
      const notLoaded = [
        JSON.stringify({ type: 'tool_use', name: 'Skill', input: { skill } }),
        toolResult(`<tool_use_error>Unknown skill: ${skill}.</tool_use_error>`),
        JSON.stringify({ type: 'text', text: `"content":"Launching skill: ${skill}"` }),
      ];
      for (const grader of gradersOf(dir).filter((each) => checksSkillLoads(each, skill)))
        for (const line of notLoaded) assert.doesNotMatch(line, new RegExp(grader.pattern!), `${name}/${grader.name}`);
    }
  }
});
```

Rename "every eval case grades the handoff file, a tool call and a pattern" to "every eval case grades the handoff file and a pattern", and drop `'tool_used'` from its list. Where a test reads `target?.path`, read it only when `target` is an object.

- [ ] **Step 2: Run it to see it fail**

Run: `node --test test/evals-layout.test.ts`
Expected: FAIL with `has no Skill grader for`

- [ ] **Step 3: Change the 30 graders**

Each keeps its file name and becomes the following, with its own plugin and skill from its old `input_match`:

```markdown
---
type: regex
target: trace
pattern: '"content"\s*:\s*"Launching skill: (?:superpowers:)?test-driven-development"'
---
```

- [ ] **Step 4: Run it to see it pass**

Run: `node --test test/evals-layout.test.ts`
Expected: PASS, and `grep -rl '^tool: Skill' evals` prints nothing

- [ ] **Step 5: Commit**

`git commit -m "feat(TEMPER-116): pass a skill check only when the skill loaded"`

### Task 2: The eval folder script

**Files:**
- Create: `scripts/eval-folder.ts`
- Test: `test/eval-folder.test.ts`

**Interfaces:**
- Consumes: `caseDirs(evalsDir: string): string[]` from `scripts/eval-files.ts`; `fakeBin(dir, name, body)` from `test/helpers/fake-bin.mjs`; `tempDir(prefix)` from `test/helpers/temp-dir.ts`.
- Produces: `node scripts/eval-folder.ts <folder>`, with the output and exit codes under Code design.

- [ ] **Step 1: Write the failing tests**

Each test runs the real script on this repo, with a stand-in `claude` first on `PATH` that prints a JSON list of `{ id, version, installPath }`. The four ids are `mattpocock-skills@claude-plugins-official`, `superpowers@claude-plugins-official`, `plain-english-content@openhands-extensions` and `avoid-ai-writing@claude-code-workflows`. Each `installPath` is a temporary folder with a `.claude-plugin/plugin.json`; the first also has `CLAUDE.md` and a relative symlink `AGENTS.md` to it. The list also holds one entry with no `installPath`, as Claude Code's built-in plugins have none.

- `the folder holds temper and a copy of each plugin it depends on`: exit 0; `.claude-plugin/plugin.json` and `dependencies/<name>/.claude-plugin/plugin.json` exist for all four; `node_modules` and `.git` do not exist at the top.
- `every case lists temper and its plugins`: for each of `caseDirs(join(folder, 'evals'))`, the parsed `case.yaml` equals the repo's parsed one plus `plugins: ['../..', '../../dependencies/mattpocock-skills', '../../dependencies/superpowers', '../../dependencies/plain-english-content', '../../dependencies/avoid-ai-writing']`, and each path, resolved from the case folder, exists.
- `the version of each plugin is printed`: stdout is one `<id> <version>` line for each plugin, in the manifest's order.
- `a copied link still points inside its copy`: `readlinkSync` of the copied `AGENTS.md` is `CLAUDE.md`.
- `plugins that are not installed are all named, and nothing is written`: with two left out of the list, exit 1, stderr holds both ids, and the folder does not exist.
- `wrong arguments exit 2`: for none and for two, stderr matches `/^usage: /`.
- `a folder that exists is refused`: exit 1, stderr names the folder, and a file already in it is unchanged.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/eval-folder.test.ts`
Expected: FAIL, since `scripts/eval-folder.ts` does not exist

- [ ] **Step 3: Write `scripts/eval-folder.ts`**

```ts
type InstalledPlugin = { id: string; version: string; installPath: string };
function dependencyIds(): string[]; // `${name}@${marketplace}` from .claude-plugin/plugin.json
function installedPlugins(): InstalledPlugin[]; // claude plugin list --json
function copyTrackedFiles(folder: string): void; // git ls-files -z, run in the repo root
function copyDependencies(plugins: InstalledPlugin[], folder: string): string[]; // the names, in order
function listPluginsInCases(folder: string, names: string[]): void; // appends one plugins: line to each case.yaml
```

Copy with `cpSync`, passing `verbatimSymlinks: true`, which keeps relative links relative. Append the `plugins:` line as a JSON array, which is valid YAML. The message for missing plugins is `not installed: <ids>. The README's "Load it for one session" has the commands.`

- [ ] **Step 4: Run them to see them pass**

Run: `node --test test/eval-folder.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

`git commit -m "feat(TEMPER-116): assemble a folder with temper and its plugins for evals"`

### Task 3: The workflow and its README section

**Files:**
- Create: `.github/workflows/evals.yml`
- Modify: `README.md` (Contributing, and the Files tree)
- Test: `test/evals-workflow.test.ts`

**Interfaces:**
- Consumes: `node scripts/eval-folder.ts <folder>` from Task 2.

- [ ] **Step 1: Write the failing tests**

Read the workflow with `js-yaml`, as `test/release.test.ts` does. `job` is its only job, `evals`.

- `the evals run on every pull request, on main and by hand`: `on.pull_request.branches` is `['**']`, `on.push.branches` is `['main']`, and `on.workflow_dispatch.inputs.case` has `required: false`.
- `a pull request from a fork skips the evals`: `job.if` is `github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository`.
- `CI and releases do not wait for the evals`: neither `ci.yml` nor `release.yml` contains `evals.yml`.
- `a new push cancels the older run, except on main`: `concurrency['cancel-in-progress']` is `${{ github.ref != 'refs/heads/main' }}`.
- `only the steps that need the key have it`: the steps whose `env` has `ANTHROPIC_API_KEY` are exactly `Run the evals` and `Delete results that hold the key`, and neither the workflow nor the job has it in `env`.
- `the sandbox is checked before the evals run`: the step named `Check the sandbox starts` comes before `Run the evals`.
- `the workflow installs every plugin temper depends on`: for each dependency in `.claude-plugin/plugin.json`, some step's `run` has `claude plugin install <name>@<marketplace>`.
- `the workflow pins the marketplaces the README pins`: every `claude plugin marketplace add <repo>@<commit>` in the README is in some step's `run`.
- `results that hold the key are deleted`: run the script of the step named `Delete results that hold the key` with `bash -e`, with `RESULTS` a temporary folder and a made-up key. With the key in a file, it exits 1 and the folder is gone. Without it, it exits 0 and the folder stays.

- [ ] **Step 2: Run them to see them fail**

Run: `node --test test/evals-workflow.test.ts`
Expected: FAIL, since `evals.yml` does not exist

- [ ] **Step 3: Write `.github/workflows/evals.yml`**

`permissions: contents: read`. The concurrency group is `evals-${{ github.event_name }}-${{ github.ref }}`. The job runs on `blacksmith-2vcpu-ubuntu-2404` with `timeout-minutes: 180` and `env: RESULTS: ${{ github.workspace }}/results`. Its steps, in order:

1. Checkout, pinned as in `ci.yml`, with `persist-credentials: false`; then setup-node, pinned as in `ci.yml`, `node-version: lts/*`.
2. `npm install --global @anthropic-ai/claude-code@2.1.355`
3. `Install temper's plugins`: `claude plugin marketplace add anthropics/claude-plugins-official`, then the six commands of the README's "Load it for one session".
4. `Set up the sandbox`: `sudo apt-get update`, `sudo apt-get install --yes bubblewrap socat`, write the rule below with `sudo tee /etc/apparmor.d/bwrap`, then `sudo systemctl reload apparmor`.

```text
abi <abi/4.0>,
include <tunables/global>

profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
  include if exists <local/bwrap>
}
```

5. `Check the sandbox starts`: `bwrap --unshare-user --ro-bind / / --dev /dev --proc /proc unshare --user --map-root-user true`. The nested `unshare` matters: a plain `bwrap` passes on a machine where Claude Code's sandbox fails.
6. `Assemble the eval folder`: `node scripts/eval-folder.ts "$RUNNER_TEMP/temper"`
7. `Run the evals`, with `ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}` and `CASE: ${{ inputs.case || '*' }}`:

```bash
claude plugin eval "$RUNNER_TEMP/temper" --trust-plugin --scaffold --ablation none \
  --allow-tools Bash Write Edit WebFetch WebSearch --case "$CASE" --concurrency 4 \
  --no-publish --output-dir "$RESULTS"
```

8. `Delete results that hold the key`, with `if: always()` and the key in its `env`: when `grep -rqF -- "$ANTHROPIC_API_KEY" "$RESULTS"` finds it, `rm -r "$RESULTS"`, print an `::error::` line saying the results held the key, and exit 1. It does nothing when the folder does not exist.
9. Upload `${{ env.RESULTS }}` as `eval-results`, with `if: always()` and `actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f # v6.0.0`.

- [ ] **Step 4: Write the README section**

Add `### The role evals` at the end of Contributing. It says: what the 27 evals are; that they run on every pull request and push to `main`, and a failure blocks nothing; how to run them by hand, **Actions > Evals > Run workflow**, with an optional case name or pattern such as `engineer-*`; that they need the `ANTHROPIC_API_KEY` secret and are skipped on forks; that the report is in the run's `eval-results` artifact; and that after a change to a brief, `node scripts/eval-prompts.ts` writes the prompts again. Add `evals/` to the Files tree, with `role evals: a small repo, a prompt and its checks for each case`, and end the `scripts/` line with `and the role evals' tools`.

- [ ] **Step 5: Run the tests to see them pass**

Run: `node --test test/evals-workflow.test.ts`, plus each test file that names `README.md`
Expected: PASS

- [ ] **Step 6: Commit**

`git commit -m "feat(TEMPER-116): run the team evals in ci on their own workflow"`

---

## After the build: the live test

The controller does this, not an implementer, once `check` is clean.

1. Wait until the user says the `ANTHROPIC_API_KEY` secret is added.
2. Open the pull request as a draft, its head commit a temporary one that sets `CASE` to `engineer-build`.
3. Read that run: the sandbox check passed, all plugins loaded, a Bash call worked, and the Skill checks passed on real loads. Fix setup faults and run again. When the sandbox or the trace check cannot work, stop and tell the user.
4. Revert the temporary commit, which starts all 27.
5. Set `timeout-minutes` from the time that run took.
6. Write the results, the cost and each badly performing role on TEMPER-116, add their cards in Grilling, then mark the pull request ready.
