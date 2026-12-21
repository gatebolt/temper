# Build notes (user, 2026-12-21, before /to-spec)

These rules bind B2 to B7 of this run.

## The plan's code design

`plan.md` has a `## Code design` section near the top. It holds:

- a diagram of the modules and their dependencies;
- one line per file, giving its single job and rough size;
- the contracts between modules;
- why the code is split this way, argued against each point of TEMPER-98 §10;
- what happens to `lib/watch.ts`.

At the start line (B4), show the user the whole `## Code design` section, not just the task list. The user agrees the code design before the build starts.

## Drift from the agreed design

During the build, any move away from the agreed design is recorded as a ruling with its reason:

- a module added, merged or split;
- a responsibility moved;
- a new dependency between modules.

## At the end

- The architecture reviewer compares the final code with the agreed `## Code design`.
- The PR lists every difference.
- §10 also applies: the check runs with the quality seat and the architecture reviewer on, and `/simplify` runs before the PR.

## Test seams (user, at /to-spec)

The code design gives the Flow lead's decisions their own pure interface (state and event in, next action out). That is seam 1a, where every scenario's logic is tested. Seam 1b (the whole process) covers only a handful of end-to-end paths. The old single-session tests go with their code.
