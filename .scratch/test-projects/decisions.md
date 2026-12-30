## Decisions from the grill

Agreed with the user, 2026-12-30. This section is the current version. The "Grill decision" comments below are the history.

### Decision 1: an Epic has one QA card

- **What:** each Epic gets one QA card (`type:qa`), the e2e test of all its tickets together. It waits for every other ticket in the Epic. A normal ticket keeps its own tests and results on itself and gets no QA card.
- **Example:** Short links has KAN-11, 12 and 13, and the QA card KAN-14, which waits for those three.
- **Why:** the board shows whether the test waits, runs, passed or failed, and the results, screenshots, time and cost are in one place.
- **Changes:** TEMPER-98, R23, which puts the results on the Epic or Initiative card.

### Decision 2: every test on a QA card has the same format

- **What:** a `## Journeys` section, with a title, the cards, the start, and a table of steps, each with an exact action (Do) and an exact result (Expect).
- **Example:**

```
## Journeys

### J1: A click is counted

Cards: KAN-11, KAN-12, KAN-13
Start: the app is running, with no links in it

| Step | Do                                      | Expect                 |
|------|-----------------------------------------|------------------------|
| 1    | Run `linkctl add https://example.com`   | It prints a short code |
| 2    | Open the short link in a browser        | example.com opens      |
| 3    | Run `linkctl stats <code>`              | It prints `clicks: 1`  |
```

- **Why:** it is consistent, easy to read and accurate, so nobody has to guess.
- **How it is kept:** `/temper:project` writes the tests in the grill and asks about anything vague, and the user approves them at the "go". Code checks the format. When a part is missing or empty, temper builds nothing in that Epic, and the card says which line to fix.

### Decision 3: at the end, all e2e tests run again

- **What:** once all Epics are Done, one last QA card for the whole project runs every Epic's e2e tests again. Then temper opens the pull request.
- **Example:** KAN-18 runs the tests of KAN-14 and KAN-17 again.
- **Why:** a later Epic can break an earlier one whose test had already passed.
- **Ruling, for the user to correct:** the last QA card can also hold tests of its own that cross Epics, in the same format.

### Decision 4: one Bug card for each failed test

- **What:** when a QA card fails, temper makes one Bug card for each test that failed, and starts on them without asking. The QA card waits for all of them, then runs all its tests again.
- **Example:** KAN-14 fails J1 and J3, so temper makes two Bug cards.
- **Why:** the failures probably have different causes, so each gets its own investigation, fix and history.

### Decision 5: two tries, then the user

- **What:** when a test fails again after its fix, the Tech lead first finds out why the fix did not work. Then temper makes one last Bug card with the Tech lead's advice on it. When the test fails a third time, the QA card goes to Blocked and asks the user.
- **Example:** clicks are not counted, the first fix does not help, the second does not either: temper asks.
- **Why:** the user is asked less often, and it can never go on for ever.
- **Changes:** TEMPER-98, R4, which makes no new Bug card after a second failure.

### Decision 6: the cards temper writes have a fixed format

- **What:** every run of a QA card is written as the same result table, and every Bug card made from it has the same parts in the same order. Code fills them in from the test and QA's report, so nothing is reworded. A card is always shown as number, title and link.
- **Where a run goes:** each run is a new comment on the QA card, never in its description (user, 2026-12-30). Rewriting a description can lose the user's hand edits (TEMPER-17).
- **Example, on the QA card:**

```
## Run 1: failed

| Test                       | Result | Failed at | Expected    | Saw         | Bug card |
|----------------------------|--------|-----------|-------------|-------------|----------|
| J1: A click is counted     | fail   | step 3    | `clicks: 1` | `clicks: 0` | KAN-19   |
| J2: A deleted link is gone | pass   |           |             |             |          |

Tested: commit 4f2a91c, 30 December 2026, 14:05
Screenshots: j1-step-3.png
```

- **Example, the Bug card:**

```
KAN-19  Bug: A click is counted fails at step 3

Found by:    KAN-14: QA: e2e test of Short links (run 1)
Try:         1 of 2

## Steps to reproduce     the start and the steps, copied from J1
## Expected               It prints `clicks: 1`
## What happened          It prints `clicks: 0`
## Evidence               screenshot, and the output word for word
## Earlier tries          none
## Acceptance criteria
- [ ] C1: J1 passes from step 1 to the last step
```

- **On the second try,** "Earlier tries" says what the first fix changed, why it did not work, and what the Tech lead advises.
- **Why:** all details are on the ticket, and every ticket reads the same way.

### Decision 7: one design for the project, and a small one for each ticket

- **What:** the Architect first designs the whole project, before any ticket is built. Each ticket still gets its own small design from the Architect, which must follow the big one. When a ticket cannot follow it, temper stops that ticket and asks the user.
- **Example:** the project design says "links are stored in Postgres". KAN-11's design says "a table called links, in links.ts".
- **Why:** the big design keeps the tickets fitting together, and the small one gives the team exact files to work on, as today.
- **Ruling, for the user to correct:** the project design starts from the `## Design` section that the user approved in the grill, when there is one, and is attached to the Initiative card.

### Decision 8: a small pull request per ticket, and one last one that the user merges

- **What:** each ticket of a project gets its own small pull request into the project branch, and temper merges it itself. When the last QA card has passed, temper opens one last pull request from the project branch to `main`, which links to all the small ones. Only the user merges that one.
- **Example:** a project of 10 tickets has 10 small pull requests merged by temper, and one that the user merges.
- **Why:** the work is easy to read ticket by ticket, temper never waits for the user between tickets, and nothing reaches `main` without the user.
- **Not chosen:** GitHub's stacked pull requests. When `main` moves or an early ticket changes, every branch above it must be rewritten, and temper never rewrites a pushed branch. GitHub's docs still call the feature a preview (checked 2026-12-30).
- **Changes:** today temper puts a project's ticket on the project branch without a pull request (`lib/land.ts`).
- **To prove in the design, before any code:** that the watcher's GitHub token may merge into a project branch, and still not into `main`.

### Decision 9: a comment on the last pull request becomes a new ticket, once temper understands it

- **What:** when the user comments on the project's last pull request, temper makes a ticket for it without asking. The comment is on the ticket word for word. Before anything is built, the Tech lead reads the comment and the code it is about, and writes on the ticket what will change and how it will be tested.
  - **Clear:** the team builds and tests it like every other ticket, with its own small pull request. The last QA card then runs all e2e tests again.
  - **Not clear:** the ticket goes to Blocked and asks the user. Nothing is built until the user answers.
  - Either way, temper replies to the comment on the pull request with a link to the ticket.
- **Example, a clear comment:**

```
KAN-21  Say which link was wrong in the error

You asked:       "The error for a wrong link should say which link was wrong."
We understood:   The error must name the link the user typed.
Now:             "Link not found"
After:           "Link not found: abc123"

## Acceptance criteria
- [ ] C1: opening the unknown link abc123 shows "Link not found: abc123"
```

- **Example, an unclear comment:**

```
KAN-22  Your comment on pull request #44            → Blocked

You asked:       "This doesn't feel right."
About:           the error for a wrong link, in errors.ts, line 12
Not clear:       what should be different

What you can do:
A: Answer with what should change, for example "say which link was wrong"
B: Move the ticket to Done if nothing has to change
```

- **Why:** all the project's tickets are finished by then, temper works only from a ticket, and it must never build on a guess. "We understood" shows the user a misunderstanding early.
- **Rulings, for the user to correct:**
  - Comments left together become one ticket.
  - Failed checks on the last pull request, and a conflict with `main`, become a ticket in the same way.
  - The Blocked ticket uses the NEEDS YOU template of TEMPER-129, decision 7.

### Decision 10: four questions decide whether a comment is clear

- **What:** the Tech lead answers four questions about the comment, and names the source of each answer: the user's words, or the code.
  1. Where is it about?
  2. What happens now?
  3. What should happen after?
  4. How do we test it?
- **Unclear means:** one question has no answer, or the comment has two possible meanings. When in doubt, temper asks. The ticket goes to Blocked and says which answer is missing, or shows both meanings to pick from.
- **Example:**

| Question | "The error should say which link was wrong" | "This doesn't feel right" |
|---|---|---|
| 1. Where | the error for a wrong link | `errors.ts`, line 12, where the comment is |
| 2. Now | "Link not found" | "Link not found" |
| 3. After | "Link not found: abc123" | not said |
| 4. Test | open abc123, see the message | not possible without 3 |
| Result | clear: built | unclear: asks the user |

- **Why:** a question too many is better than building the wrong thing.
- **How it is kept:** code checks that all four answers and their sources are there before the build starts. Code cannot check that they are right, so temper posts "We understood: ..." as its reply to the comment, and evals try the Tech lead on clear and vague comments before the release.

### Decision 11: the last pull request has a fixed layout

- **What:** code fills in the same layout every time. Tickets and pull requests are links. "What you get" is copied from the Initiative that the user approved in the grill. "Left open" lists small remarks from the reviews that were not fixed.
- **Example:**

```
Short links: add, open and count links

What you get
- Add a link and get a short code
- Open a short link
- See how often a link was clicked

Tickets
| Ticket                     | Pull request | Tested |
|----------------------------|--------------|--------|
| KAN-11: Add a link         | #41          | pass   |
| KAN-12: Open a link        | #42          | pass   |
| KAN-13: Count the clicks   | #43          | pass   |

Whole app tested: passed, 2 of 2 tests (KAN-18)
Bugs found and fixed on the way: 1 (KAN-19)
Left open: none
```

- **Why:** the user can judge the whole project at a glance, and the details are one click away.

### Decision 12: QA never guesses

- **What:** the user's rule is "no guessing, it has to be concrete and accurate". For QA, on every card and not only on QA cards:
  - QA runs every step in full, however long it takes.
  - For every step, QA writes what it did and exactly what it saw.
  - A result that QA did not see is never a pass: it is a fail, or QA asks the user.
  - Code checks that the commands QA names were really run.
- **Example:** a card says "run the script for 45 minutes and check the end result". One minute is not a pass (this happened, TEMPER-150).
- **Why:** the e2e tests are only worth something when QA really ran them.
- **Includes:** TEMPER-150. The unexplained words "level 1" go: QA's instructions say plainly what to test.
- **Ruling, for the user to correct:** the fix of TEMPER-150 is part of this work, as the rule needs it.

### Decision 13: one pull request, or two when the plan is over about 2,000 lines

- **What:** the plan estimates the lines of code, without tests, and doubles that number. Up to about 2,000 lines, this work is one pull request. Over that, it is split into two pull requests with a clean cut.
- **Example of the cut:** the second part is the user's comments on the project's last pull request (decisions 9 and 10).
- **Why:** the work is big, and earlier slices came in at 1.5 to 2 times their plan.
- **Order inside:** building a project is built and proven first, and testing a project on top of it.

### Decision 14: the go, and what was settled with it

- **What:** the user said go on 2026-12-30, with two pull requests: first temper builds a project (tasks 1 to 6), then temper tests a project and the user's comments become tickets (tasks 7 to 11). Nothing is released between them.
- **A ticket that changes what Claude Code loads** (`.claude/`, `.mcp.json`) is merged by the user, not by temper. A new app needs this once, for its QA file.
- **A conflict between `main` and the project** is fixed on a ticket whose pull request is merged with a merge commit, so that git keeps `main`'s history and the conflict does not come back.
- **Every file** in `lib/team`, `lib/watch` and `lib/githost` stays under 400 lines, existing files included.
- **Merging in the practice repos:** Claude and temper may merge small pull requests into `project/…` branches, never into `main`, in `junayed711/temper-rig-ts` and `junayed711/temper-rig-ts-2`.
- **Proven before any code:** temper's token merged pull request 62 of `temper-rig-ts` into a project branch. `main` was not touched, and the branches are deleted.

### Small choices

Made by Claude, shown to the user and kept by the user (2026-12-30).

- **An Epic with only one ticket gets no QA card.** The ticket's own tests already cover it.
- **An Epic outside an Initiative is not built.** temper asks the user to put it in one.
- **A test that fails only because the docs are wrong** gets a docs ticket (a Chore with `docs-only`) instead of a Bug card.
- **A Blocked ticket holds up only the tickets that need it.** The rest of the project goes on. Today the whole project stops (TEMPER-98, decision 15).
- **A project without its QA cards is not built** until they are added. temper says what is missing.

### Not part of this work

- Research cards, Spikes (TEMPER-154).
- Tests for speed and accessibility (TEMPER-99).
