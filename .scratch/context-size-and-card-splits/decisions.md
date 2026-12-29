🔧 temper: **Grill decision 1 (user, 2026-12-28): when a role's memory is full.**

- temper sets the limit itself, for every role: **200,000 tokens** by default, in place of Claude Code's own (about 400,000).
- The card shows a warning at 60% of the limit, so at 120,000 by default.
- **The limit is a setting in the `temper` CLI, like the other limits:** `temper limits context <tokens>`. The lowest value is 100,000, as Claude Code accepts no less. The warning follows it at 60%.
- 200,000 is a starting value, not a proven one: small test cards used up to 57,000, and temper's own build sessions compacted at about 366,000. It is corrected once real cards give numbers.
- It is approximate: with a limit of 100,000, Claude Code compacted at about 150,000 and 202,000 (TEMPER-121).

🔧 temper: **Grill decision 2 (user, 2026-12-28): a full role that isn't building a task.** The user: "I want to only get involved when I need to."

- An Engineer on a task that fills up is stopped, and the Tech lead splits the task, as this card already says.
- **Every other role** (and an Engineer on a whole-card fix) is stopped, what it wrote is saved, and **a fresh session of the same role takes over**. It is told what is already saved, and to read only what it needs. This is not a failure and uses up no try.
- If the fresh one fills up too, it may finish, and the card says so. The card is not stopped and the user is not asked.

🔧 temper: **Grill decision 3 (user, 2026-12-28): full memory gets its own part on the card.** The user: "we need to be explicit on what is happening", in a form that is easy to read and analyse.

A new part, in the same form as INVESTIGATIONS: one numbered block each time a role's memory fills up, always with the same lines in the same order.
```
🧠 FULL MEMORY
What happened each time a role's memory filled up, and what temper did next.

full: 1
time: 2026-12-28 14:32 UTC
role: reviewer, task 2
size: 210000 tokens, limit 200000
saved: commit 4f1c2ab
temper did: started a fresh Reviewer that goes on from the saved work
result: the fresh Reviewer finished

full: 2
time: 2026-12-28 15:10 UTC
role: engineer, task 3
size: 204000 tokens, limit 200000
saved: commit 9b27d10
temper did: asked the Tech lead to split task 3
result: task 3 became tasks 3 and 4
```
The other parts keep their own jobs:
- **STATUS:** one line at the moment it happens.
- **NOTES:** exactly what temper told the fresh role or the Tech lead.
- **REPORTS:** how the full session ended, with its log attached.
- **PROGRESS:** where the card is, so that temper can go on after a restart.
- The 60% warning is one line in STATUS, not a block.

🔧 temper: **Grill decision 4 (user, 2026-12-28): a card that is too big becomes a parent with sub-tickets and one pull request.** This confirms the decision of 2026-12-22 (TEMPER-107). Separate pull requests per piece were considered and refused: the next piece would wait for a merge.

```
KAN-40  Export and import        the parent: one branch, one pull request
  ├─ KAN-41  Export              built first
  └─ KAN-42  Import              built straight after, on the same branch
        ↓
QA and the Check, once, on everything together
        ↓
1 pull request → the user merges once
```
- temper splits the card without asking, and nothing waits for the user between the pieces.
- Each sub-ticket gets its own plan and tasks, and each task is reviewed as now. It moves to Done when its tasks are finished.
- The parent says why it was split, which part went where, and how far it is.
- What was already built stays on the branch.
- Only the user merges, as before.
- **To prove in the design, before any code:** that this works without TEMPER-110. Today temper refuses every card that has a parent or a child (`lib/team/claim.ts`, `whyNotBuildable`). If it doesn't work, the user is told.

🔧 temper: **Grill decision 5 (user, 2026-12-28): the user watches only the parent of a split card.**

- **The parent** is the only place where temper asks the user something. A question from a role on a sub-ticket Blocks the parent and is shown and answered there. The parent also has the overview: why it was split, which part went where, which sub-ticket is being built, QA, the Check, the pull request and the total cost.
- **Each sub-ticket** has all the details of building its own part, for looking things up: the roles' notes and reports, full memory and its cost.
- The parts of the card look the same as on any other card.

🔧 temper: **Grill decision 6 (user, 2026-12-28): the live test.**

- Two practice tickets on the test box, on the practice repo only: one with a task that is too big (it is split and the card finishes), and one that is too big as a whole (it becomes a parent with sub-tickets and ends in one pull request).
- For the first, `temper limits context` is set to 100,000 on the test box, with very large files to read.
- **No cost cap:** Claude on the box runs on the user's Max subscription.
- **Never check, change or set up Claude's login or subscription on the box.**
- **The user is not asked anything during the test.** A step that needs them is skipped, with the reason noted, and the test carries on. The report comes at the end and names every skipped step.
- The short stall setting (TEMPER-152) is used on the test box if it is merged by then.

🔧 temper: **Grill decision 7 (user, 2026-12-28): one pull request for all of TEMPER-127.** Two were suggested (full memory, then card splits) and refused. The plan doubles its line estimate and draws its sessions from that number. Both practice tickets run in the final session.

🔧 temper: **Correction to grill decision 2 and the spec (user, 2026-12-28): a fresh role that fills up too.** It replaces the last point of decision 2, and story 18 of the spec.

- When the fresh role's memory fills up too, it **carries on past the limit until it is done**, and the card's FULL MEMORY part says so.
- It comes to the user **only if it makes no progress**, the same as for split tasks.
- How temper tells (Claude's reading, for the user to correct): each time the memory of that role fills up again, temper looks for a new commit of the role or a new change to its files since the time before. With none, temper stops it and the card goes to the user. A role such as the Reviewer writes its report only at the end, so the first time it fills up is not judged.

🔧 temper: **Grill decision 8 (user, 2026-12-28): when the user moves a sub-ticket, the user's move wins.** It replaces the spec's line that temper leaves a moved sub-ticket "until its next own move".

- **To Done or Backlog:** temper stops work on that sub-ticket and never moves it back. The parent is built without it.
- **Any other move** is treated like the user's move of a normal card today.

**What follows from it (Claude's reading, for the user to correct):**
- *Built without it:* its criteria no longer count for the parent's QA and Check, and the parent's STATUS and the pull request say what was left out.
- *Already built parts:* tasks of it that are finished and reviewed stay on the branch. A task that is only half done is taken out again with a new commit, so no unreviewed code reaches the pull request.
- *Any other move, while it is being built:* the role is stopped, its work is saved and the parent waits, as a moved card does today. Ready brings it on.
- *Any other move, while it waits for its turn:* the other sub-tickets go on. If it is the only one left, the parent goes to Blocked and says so.
- *Back to Ready after Done or Backlog:* it counts again, at any moment until the parent is merged (user, 2026-12-29).
- *Nothing left to build:* when every sub-ticket was taken out and nothing was built, the parent goes to Blocked and asks.
- temper's own moves are remembered, so only the user's moves count as the user's.

🔧 temper: **The design was attacked on paper before any code, 2026-12-28.** A fresh reviewer read the plan against the code; no test or probe was run.

- **Split cards work without TEMPER-110,** with four changes that are now in the plan: the label `sub-ticket` alone keeps a card out of the watcher's list; a sub-ticket is found again by its first line; that line names the split it came from; a sub-ticket in Done frees the cards that wait for it.
- **17 serious problems** were found and corrected in the plan. The worst: a report that was finished just before a stop would have been thrown away; a role going on with a split task could never have given the proof that is asked; temper could have taken its own move for the user's and dropped a part.
- **Decision 8, two of Claude's readings corrected:** moving a sub-ticket to In Progress changes nothing, and Ready while it is being built stops it and goes on by itself, both as for a normal card today. A parent that waits for a sub-ticket goes to Blocked, so that other cards can be built meanwhile.
- **Size:** 10 tasks in 6 sessions, about 3,040 lines of code, doubled as the rule says. Still one pull request.
- Not checked: how the real Kaneo treats links of deleted cards, and whether its history always names the user. Tasks 6 and 8 check these first.

🔧 temper: **The user said go, 2026-12-28.** Confirmed with it: when a sub-ticket is moved elsewhere while it is being built, the parent waits in Blocked until the user moves the sub-ticket on.

**Handover: planned, no code yet.**
- Worktree `.claude/worktrees/context-size-and-card-splits`, branch `feat/TEMPER-127-context-size-and-card-splits`. Not pushed, no pull request. Main is merged up to #74.
- `.scratch/context-size-and-card-splits/` has `spec.md`, `decisions.md` (which wins) and `plan.md`: 10 tasks in 6 sessions.
- **Next:** a fresh session in that worktree with `/temper:work build`. It does not ask the start line again. Session 1 builds tasks 1 and 2, and opens the draft pull request after task 1.
- Tests: none run yet. The design was only read against the code.

**Handover after session 1 (2026-12-28): tasks 1 and 2 are done.**
- Draft pull request #75, CI green on 2cc1ce9c. `plan.md`, "Where it stands", says what is next.
- Rulings of Claude, for the user to correct: the limit goes in the settings file that temper writes for each session; a report on a full task has no `points`; the notes name a range of commits; an Engineer and a Reviewer on a split task get a third small note, but not an Engineer in a fix round; CI has 45 test jobs in place of 43.

**Handover after session 2 (2026-12-28): tasks 3 and 4 are done.**
- temper stops a role whose memory is full, saves its work and goes on, and shows it on the card. `plan.md`, "Where it stands", says what is next.
- Rulings of Claude, for the user to correct:
  - after the user has answered, an Engineer on a split task may go past the limit, and later only with progress;
  - `split-into: 1` leaves a task whole, only with the user's word;
  - a stop is no result: FULL MEMORY says "not known yet" until the role has finished;
  - the explanation of FULL MEMORY is the user's text, without "Times are UTC.", as each time line says UTC;
  - the list of task sizes has every unfinished task, and binary files count by their size;
  - a saved story that lacks a part counts as empty there, the one leniency with old data;
  - CI has 52 test jobs in place of 45.

**Handover after session 3 (2026-12-29): tasks 5 and 6 are done.**
- The Tech lead splits a card over 5 points and plans it piece by piece, and temper makes a sub-ticket for each piece. `plan.md`, "Where it stands", says what is next.
- Rulings of Claude, for the user to correct:
  - over 5 points, the user may let a card or a piece go on as it is, and the Tech lead then gives it 5;
  - a piece is being built from the moment its plan is accepted, and the last one ends at the first work on the whole card;
  - a task that is added later for finished work, or after the pieces, belongs to the parent;
  - the Tech lead, the Tech writer, QA and the Check get a note with the pieces and the criteria that count;
  - a plan that is changed by a question about the whole card has 5 points at most and no split;
  - when the user moves or stops the parent, temper lets go at once and makes the rest of the sub-tickets when the card goes on;
  - temper never moves a sub-ticket to Ready that has been moved before, and old ones of a split that was done again go to Backlog only from Ready or In Progress;
  - a sub-ticket says that questions are asked on the parent;
  - CI has 49 test jobs in place of 52.

**Handover after session 4 (2026-12-29): tasks 7 and 8 are done.**
- Sub-tickets move along with their parent, and the user's move of a sub-ticket wins. `plan.md`, "Where it stands", says what is next.
- Rulings of Claude, for the user to correct:
  - temper moves a sub-ticket forward freely, any other way only when it had put it where it is, and to Done only once;
  - an unfinished sub-ticket follows the parent to Backlog or Done (the exception for one that the user put in Ready is gone, see 2026-12-29 below);
  - (gone, see 2026-12-29 below: a sub-ticket that comes back after the docs have begun was too late);
  - a sub-ticket that comes back after its half-done code was taken out is planned again;
  - reviewed tasks of a piece that is taken out stay in the branch, and the pull request says which piece was not finished;
  - files that hold work of others too are not undone: temper asks once, and leaves them as they are after Ready;
  - when every sub-ticket is taken out, the parent waits in Blocked, also when one reviewed task was built;
  - Ready on a sub-ticket does not answer a question on the parent; taking the piece out ends it;
  - a sub-ticket that is deleted is built all the same, and STATUS on the parent says so;
  - a comment on a sub-ticket in Done makes no follow-up card;
  - CI has 81 test jobs in place of 49.
- For the user to know: a card that waits for a sub-ticket is free once that is Done. It is then built from main, before the parent is merged.

**Handover after session 5 (2026-12-29): tasks 9 and 10 are done, so everything is built.**
- Each sub-ticket has the details of its own part, the parent has the overview and every question, and the evals and the README cover it all. `plan.md`, "Where it stands", says what is next.
- Rulings of Claude, for the user to correct:
  - a split card keeps one story in one saved file, with each sub-ticket's details as a part of it;
  - attached files are kept on the parent, and the sub-ticket has their links;
  - a sub-ticket that Kaneo refuses for good or that is deleted has its details on the parent from then on; when Kaneo is only down, the parent goes on and the sub-ticket is brought up to date later;
  - a sub-ticket says that the parent tells what happens now, and that temper reads nothing written on it;
  - a role that decides or answers something about a part works on that part's sub-ticket, however often the question was passed on;
  - the report that splits the card, and also plans the first part, is on the parent;
  - the `role:` label is on the sub-ticket only, and time entries stay on the parent;
  - a full memory's lines say "see the next block of the same role and task" in place of a number;
  - when the user moves a sub-ticket while the parent waits in Blocked for an answer, the list on the parent changes once the card goes on;
  - CI has 87 test jobs in place of 81.

**The user's rulings for the final session, 2026-12-29.** They win over all that stands above.
1. An unfinished sub-ticket that the user puts in Ready must not be left there unbuilt. It goes back under its parent and is built as part of the parent, like any other sub-ticket.
2. `walk-the-chain.ts`, `round.ts` and `next-step.ts` are split by responsibility, and every file in `lib/team`, `lib/watch` and `lib/githost` has under 400 lines.
3. The live test runs without the user.

What follows from the first (Claude's reading, for the user to correct):
- Docs, QA or the Check have begun: the role at work finishes first, then the part is planned and built, and docs, QA and the Check run again.
- The pull request is open: the parent goes back to the team, and the part is built on the same branch and pull request.
- The parent is in Backlog or Done: the sub-ticket goes there too, and is built once the parent is back. Once the parent is merged it can't be built, and its comment says that it needs a card of its own.
- A finished parent in Testing or Blocked: the part waits with it.
