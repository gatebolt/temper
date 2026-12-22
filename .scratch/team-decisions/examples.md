> **Later decision (user, 2026-12-22), binding over every example here and in examples-2.md:** each handoff's fourth line, after `about:`, is `summary: <one plain sentence, then each ruling>`. The Engineer's `red:` is `test-failed-before-code:` and its `tests:` is `test-passed-after-code:`.

# Slice 4: every grill decision, with its examples (user, 2026-12-22)

This is the full record in its final form. It replaces the shorter decision comments above where they differ. The rule behind all of it, in the user's words: "It needs to be explicit. No guessing."

## 1. Every file says who it is from, who it is to and what it is about

Every handoff (what a role writes) and every note (what the watcher passes on) starts with `from:`, `to:` and `about:`. When a role writes them, code checks them and refuses the file if they are wrong. Set lines take only these words, and a refusal lists the allowed ones:

| Line | Only these |
|---|---|
| `from:` / `to:` | one of the nine roles, `watcher` or `user` |
| `about:` | the whole card or a task number, with its round, and the role when it is about one |
| `look:` | `working`, `stuck` |
| `progress:` | `yes`, `no` |
| `ask:` | `architect`, `tech-lead` |

## 2. A question names one person

The watcher works like a postman: it reads the name and passes the file on. A question with no name is refused, never sent somewhere by default.

```
from: engineer
to: architect
about: task 2, round 1
question:
- Should the token have its own file? A: yes, B: keep it in config.ts. I recommend A.
done
```

Who may ask whom:

| Role asking | architect | tech-lead | researcher | user |
|---|---|---|---|---|
| Researcher | | | | yes |
| Architect | | | yes | yes |
| Tech lead | yes | | yes | yes |
| Engineer | yes | yes | yes | yes |
| Reviewer | yes | yes | yes | |
| Tech writer | yes | | yes | yes |
| QA | yes | | yes | yes |
| Check | yes | yes | yes | |
| Investigator | yes | | yes | |

- **An expert may ask one more expert:** Engineer → Architect → Researcher, and the answers come back down in order. After 2 hops it goes to the user.
- **More than 3 questions** on a task or a card go to the user, whose answer resets the count.

**`ask:`** is used in two other places, where someone senior may have to decide. A blocking Check gives it, and it is used only if the Check fails a second time:
```
from: check
to: watcher
about: the whole card, round 2
verdict: blocking
ask: architect
gates:
- pnpm test — 42 pass
findings:
- blocking: C1 src/token.ts:4 two files both own the expiry rule
done
```
The Investigator gives it when a decision is needed (path C):
```
from: investigator
to: watcher
about: engineer, task 2, round 1
path: C
affects: this card
ask: tech-lead
cause: tasks 2 and 3 both change the same function
evidence:
- src/token.ts:12 — both tasks edit this function
done
```

## 3. The answer comes back with its question

The Architect or Tech lead adds `answer:` when asked something. The Researcher's `recommendation:` is already its answer.

The watcher starts the Architect with:
```
Question:
from: engineer
to: architect
about: task 2, round 1
question: Should the token have its own file?
```
The Architect writes:
```
from: architect
to: engineer
about: task 2, round 1
design: .scratch/reset-token/design.md
files: 4
answer: yes, give it its own file
done
```
The watcher starts the Engineer again with:
```
Answer:
from: architect
to: engineer
about: task 2, round 1
question: Should the token have its own file?
answer: yes, give it its own file
```
The question is repeated because each role starts with no memory. In the note, the watcher fills in `to:` from its own record of who asked.

The card shows: *"Engineer asked the Architect: …"* and *"Architect answered the Engineer: yes, give it its own file"*.

**When the question is for the user,** the card goes to Blocked. The user comments `Answer: 30 days`, and the asker gets the same note with `from: user`.

## 4. Where everything is kept

| What | Where | In git? | Who reads it |
|---|---|---|---|
| What each role wrote | `.scratch/<slug>/handoffs/` | Yes, on the card's branch | The watcher |
| The design and the plan | `.scratch/<slug>/` | Yes, on the card's branch | The roles that need them |
| Notes to the next role | `.scratch/<slug>/notes/` (suggested to slice 5) | No, they can be made again | That role |
| The watcher's memory ("Engineer is waiting for the Architect", "2 of 3 questions used") | Its own state file on its machine | No | The watcher |
| What happened, in plain words | Comments on the Kaneo card | No | The user, for good |

The last commit before the PR deletes the scratch folder, so main never has it. The PR's older commits still show it.

## 5. Docs-only Chores carry a label

| Card | Who works on it |
|---|---|
| Chore with `docs-only` | Tech writer → Check |
| Chore without it | The whole team |

The user decides, when the card is made. No role adds or removes the label.
```
You:     /temper:project The README says "npm start" but it should say "pnpm start"
temper:  This is a Chore. Does it only change docs, and no code?
         I think yes, because only README.md is wrong.
You:     yes
temper:  Created KAN-31 "Fix the start command in the README"
         Labels: type:chore, docs-only
         Move it to Ready now?
You:     yes
```
```
Watcher:      KAN-31 has docs-only → start the Tech writer
Tech writer:  changed README.md
Watcher:      → start the Check
Check:        clean
Watcher:      opens the PR
```
**If the label is wrong,** the Tech writer may not change code, so it asks:
```
from: tech-writer
to: user
about: the whole card, round 1
question:
- pnpm start does not exist yet. Adding it changes package.json, which is code. A: take docs-only off, so the whole team builds it. B: leave package.json alone and write the command that works today. I recommend A.
done
```
The user takes the label off and comments `Answer: A`. The full team starts at the Architect. `/temper:project` asks this from slice 9 (TEMPER-112); until then the label is added by hand.

## 6. A quiet role is looked at, and left alone while it moves

After 15 minutes with no output, the watcher starts the Investigator with:
```
Quiet session:
from: watcher
to: investigator
about: engineer, task 2, round 1
quiet for: 15 minutes
running now: node --test test/import.test.ts, for 14 minutes
log: ~/.claude/projects/…/3f2a.jsonl
last look: none
```
The log is the whole session, but a command's output only appears there when it finishes. For a silent command the Investigator also looks at the machine.

**Working and moving:** left alone, and the count goes back to 0.
```
from: investigator
to: watcher
about: engineer, task 2, round 1
look: working
progress: yes
cause: the tests are slow but moving, from 140 of 800 at the last look to 210 now
evidence:
- tail -n 5 /tmp/import-test.log — the last line is test 210 of 800
- ps -o etime,pcpu -p 4121 — running for 31 minutes at 98% CPU
done
```
**Working but not moving:** left alone for now, 1 of 3.
```
from: investigator
to: watcher
about: engineer, task 2, round 1
look: working
progress: no
cause: still on test 140 of 800, the same as the last look
evidence:
- tail -n 5 /tmp/import-test.log — the last line is still test 140 of 800
- ps -o etime,pcpu -p 4121 — running for 46 minutes at 0% CPU
done
```
**It cannot tell:** the same as not moving. It may not claim progress without proof.
```
from: investigator
to: watcher
about: engineer, task 2, round 1
look: working
progress: no
cause: the process is alive, but nothing shows whether it is moving
evidence:
- ps -o etime,pcpu -p 4121 — running for 20 minutes at 3% CPU
done
```
**Stuck:** stopped and tried once more.
```
from: investigator
to: watcher
about: engineer, task 2, round 1
look: stuck
cause: the test is waiting for a database that never started
evidence:
- docker ps — no database container is running
done
```
```
Retry:
from: watcher
to: engineer
about: engineer, task 2, round 1
attempt: 2 of 2
why: stopped, because the test was waiting for a database that never started
```

| What happens | Limit |
|---|---|
| Stuck | The 2nd time, the card goes to Blocked. There is no third try |
| Looks in a row with no progress | 3, then the next one counts as stuck |
| Looks with progress | None. A 2-hour or 5-hour job that keeps moving is left alone |

The user raised the 2-hour job. The old rule (R4 on TEMPER-98) counted every "still working" and would have stopped it after about an hour.

**Stuck twice,** the user sees:
```
from: watcher
to: user
about: engineer, task 2, round 1
The Engineer got stuck twice.
Try 1: the test was waiting for a database that never started
Try 2: the same
What you can do:
  A: fix the database, then move the card to Ready (recommended)
  B: comment "Answer: ..." to tell the Engineer what to do instead
  C: move the card to Backlog to leave it for later
```
Each look is on the card: *"Investigator looked at the Engineer (task 2): still running, no progress (1 of 3): still on test 140"*.
