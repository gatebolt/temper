# Slice 4: every grill decision, with its examples, part 2 (user, 2026-12-22)

## 7. A note's first line comes from a fixed list

The user: "Anything else it can't be. That way we protect against noise and misunderstanding." If something happens that the list does not cover, the card goes to Blocked with the reason, never a made-up note.

| What happened | First line | Goes to |
|---|---|---|
| A bug needs its cause found | `Root cause:` | Investigator |
| A role is stuck | `Investigate:` | Investigator |
| A role is quiet | `Quiet session:` (new) | Investigator |
| The product is broken | `Fault found:` (new) | Engineer |
| A role has a question | `Question:` | Whoever it names |
| The question is answered | `Answer:` | The role that asked |
| Nobody can agree, or it failed twice | `Decision needed:` (new) | Architect or Tech lead |
| The review found problems | `Review blocking on task <n>, round <r>:` (also for the whole card) | Engineer, then Reviewer |
| The docs show a code problem | `Docs blocking:` | Engineer, then Tech writer |
| QA failed | `QA level 1 failed:` | Engineer (product) or Tech writer (docs) |
| The Check failed | `Check blocking:` | Engineer, then Check |
| The user asks for changes on the PR | `Changes requested:` (new) | Engineer |
| Final gates, CI or a merge failed | `Land failed:`, `CI failed:`, `Conflict:` | Engineer |
| A role wrote its file wrongly | `Handoff refused:` (new) | Same role |
| Crashed, stopped, restarted, or moved back to Ready | `Retry:` (new, replaces `WIP saved:`) | Same role |
| QA is told its level | `QA level: <n>` | QA (levels 2 and 3 are slice 7) |

- **No note:** a role doing its normal job for the first time.
- **To the user instead:** a broken tool, a missing QA file, the cost limit, or a second failed try.
- **Pauses everything:** the usage limit. The role carries on afterwards with `Retry:` and uses up no try.

**A PR comment**
```
Changes requested:
from: user
to: engineer
about: the whole card, round 2
changes:
- rename "Export" to "Download" on the button
```

**A file written wrongly.** The original job stays underneath, because losing it was the first build's worst bug:
```
Handoff refused:
from: watcher
to: engineer
about: engineer, task 2, round 2
attempt: 2 of 2
why: tests is missing

Review blocking on task 2, round 1:
from: reviewer
to: engineer
about: engineer, task 2, round 2
findings:
- blocking: R1 src/token.ts:4 the token never expires
```

**Someone senior decides.** The Tech lead replies with `answer:`, and the Engineer gets that answer with the open finding underneath:
```
Decision needed:
from: watcher
to: tech-lead
about: engineer, task 2, round 3
why: the same finding is still open after 2 rounds
findings:
- blocking: R1 src/token.ts:4 the token never expires
```

## 8. A card over 5 points is split by the team

The user: "I want to avoid getting involved unless I'm needed." The Tech lead writes the pieces, and the watcher checks them, creates the cards and puts them straight in Ready.
```
from: tech-lead
to: watcher
about: the whole card, round 1
points: 8
split:
- 3 points — Export to CSV — C1, C2
- 5 points — Import from CSV — C3, C4
done
```
```
Before:   KAN-40  Export and import   (8 points)

After:    KAN-40  Export and import   (the parent)
            ├─ KAN-41  Export to CSV     (3 points)  → built first
            └─ KAN-42  Import from CSV   (5 points)  → built after
```
One PR at the end. The card says: *"Split into KAN-41 and KAN-42, because it was 8 points"*.

**No new Go is needed,** because nothing is added. Code checks that every criterion is already finished or in exactly one piece, that no piece has a new one, and that each piece is 5 points or less.

**It reaches the user only** when the card cannot be split that way, or a piece turns out to be over 5 itself.

**Work already done is kept:**

| Work | What happens |
|---|---|
| The design | Stays with the parent; each piece starts from it |
| Finished, reviewed tasks | Kept on the parent, not built again |
| A half-done task | Saved. The first piece carries on from it, and its Reviewer checks that part too |
| Tasks not started | Shared out between the pieces |

```
KAN-40  Export and import            keeps tasks 1 and 2
  ├─ KAN-41  Finish export to CSV    starts from the half-done task 3
  └─ KAN-42  Import from CSV         not started yet
```
This changes TEMPER-98 in two ways: the team may resize a card, and the pieces do not wait in Grilling. This slice decides and checks; slices 6 and 7 create and build the cards.

## 9. Told to the user, with no objection

- **Review range:** the Reviewer gets all of the task's commits every round. With only the fix's commits, a finding still open in a file the fix did not touch would be refused.
- **Whole-card reviews:** `Review blocking` took only a task number; it now covers a fix round on the whole card.
- **Handoffs stay committed.** TEMPER-109 keeps `.scratch` out of gates that check changed files.
- **Left to slice 7:** Epics, Initiatives, QA levels 2 and 3, and the first build's bugs 15, 16, 21 and 22.
- **Size:** all nine roles' formats change, so this goes well past 400 lines. It stays one PR, as the user asked.
