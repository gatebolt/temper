# Resumed gates, setup tasks and blocked gates

Found while testing temper on the rowember project (ROW-43 and ROW-45).

## Issue 1: a resumed ticket keeps using the old Gates: line

- **Symptom:** a ticket blocks at the Check because of a bad gate. The user fixes `Gates:` on main, then answers or moves
  the ticket to Ready. The Check still uses the old gates. When it leaves out the removed one, its report is refused:
  `gates: … is missing: give every gate once`.
- **Expected:** the Check uses the gates that are on main now.
- **Reach:** ROW-43. A Check that ends stuck, a fix on main, then Ready.
- **Hypothesis:** `checkStep` merges main only for a gate in doubt, and only that merge reads the settings again.
- **Workaround:** `temper stop`, `temper start`, then Ready.

Decided: temper merges main and reads the settings again whenever a stopped ticket goes on to the Check. A merge of main
alone does not bring QA back. A conflict goes to the Engineer. Both are as today.

## Issue 2: a Story's setup-only task can't be completed as planned

- **Symptom:** the Tech lead plans a task with `- Tests: none`, and temper refuses it: `only a chore's task may have
  "- Tests: none"`. To get past that it lists existing tests, and then the Engineer has to show one of them failing.
- **Expected:** a task that only changes scripts, CI or setup can be planned and built as what it is.
- **Reach:** ROW-45, task 6.
- **Hypothesis:** `noTestsProblem` in `core/plan.ts`, and the Engineer's keys, which allow `no-failing-test` only in fix
  rounds and split tasks.
- **2b:** the refusal for code that changed before the failing test names one file, where three had to be put back.

Decided:

- Any card type may plan a task with `- Tests: none`.
- On such a task the Engineer gives `no-failing-test`, saying why no test can fail, and a command that passes.
- The Reviewer judges that reason, and blocks when the task changed behaviour that a test could cover.
- Every card except a chore still needs at least one task with tests.
- The 2b refusal lists every file to put back.

## Issue 3: temper doesn't warn about a gate that a role may not run

- **Symptom:** `[ -f .env ] || cp .env.example .env` was a gate. CC Safety Net blocks it in the Check, and temper found
  that out only after paying for the writer. Landing runs gates itself, without the hook, so there it passed.
- **Expected:** temper stops before any role starts, and says what is wrong.
- **Reach:** ROW-43. Shown with CC Safety Net 2.9.6 at strict level: that gate is denied (`secret.basename.env`), and
  `pnpm test` is let through.
- **Cause:** nothing asks the guards about the gates.

Decided:

- Each gate is asked of both guards that a role's commands go through: CC Safety Net and temper's own guard.
- A refused gate is named, with the guard that refused it and its reason.
- When: at the claim (the ticket goes to Blocked before any role starts), after each merge of main, and in
  `/temper:setup` before the `Gates:` line is written. Setup installs the pinned Safety Net once in temper's own folder.

## Out of scope

- Loosening either guard, so that a gate may touch `.env`.
- rowember's own `Gates:` line and tickets.
- How landing runs the gates.
- Draft PR #78, which changes some of the same files. This work starts from main.
