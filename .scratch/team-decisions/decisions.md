# TEMPER-107 grill decisions (user, 2026-12-22)

1. Branch `feat/TEMPER-107-team-decisions`.
2. Every question names who it is for: `ask: architect|tech-lead|researcher|user`, one person per handoff.
   Explicit, no guessing (user): a question without it is refused, never routed by a default.
   Same line on a blocking Check (used on its second failure) and on the Investigator's path C, there only architect or tech-lead.
3. An asked Architect or Tech lead gives `answer:` beside its normal keys (required when its note is a question); the Researcher's `recommendation:` is its answer.
   The Question and Answer notes both carry from, to, question (and answer). The watcher fills `to:` on an answer from who asked; the role never writes it.
   The user's answer on a Blocked card is `from: user`, to the role that asked.
   The card shows every question and answer: who asked whom, who answered whom.
   Handoffs, design and plan are committed on the card's branch and deleted in the last commit before the PR. Notes and the watcher's state file are not committed.
4. A Chore labelled `docs-only` runs Tech writer -> Check; without the label, the whole team. The user decides at card creation: /temper:project asks (slice 9, TEMPER-112), by hand until then. No role adds or removes it.
   A wrong label: the Tech writer may only change doc files, so it asks the user; label off + `Answer:` starts the full team from the Architect.
5. Every file, handoff or note, starts with `from:`, `to:`, `about:` (role, task, round). The role writes them in a handoff; code checks them against what it knows and refuses a mismatch.
   A question handoff names its person in `to:` (replaces the `ask:` of decision 2). `ask:` stays only on a blocking Check and the Investigator's path C.
   Quiet session (15 min without output): note `Quiet session:` with quiet for, running now, log (transcript path), last look.
   Investigator replies `look: working|stuck`, `progress: yes|no` (required when working), `cause:`, `evidence:`. Can't tell = working, progress no.
   Only looks with no progress count (changes R4 on TEMPER-98, prompted by a real 2-hour job); progress resets the count to 0. 3 in a row, the next no-progress look is stuck.
   Stuck: stop, one retry told why (`Retry:` note, attempt 2 of 2), stuck again: Blocked for the user with both causes and options.
   Every look is a card comment.
6. A note's first line comes from a fixed list and nothing else; an event the list does not cover blocks the card with the reason, never an invented note.
   New: `Changes requested:`, `Fault found:`, `Handoff refused:`, `Quiet session:`, `Decision needed:`, `Retry:` (replaces `WIP saved:`).
   A second try keeps the original note underneath the reason it is retried. After a decision, the Engineer gets the answer with the open findings underneath.
   Interrupted by a stop, update or usage limit: `Retry:` without using up a try.
   Closed values everywhere: from/to (nine roles, watcher, user), about, look, progress, ask. A refusal lists the allowed words.
7. Over 5 points: the Tech lead writes `split:` pieces (points, name, criteria); code checks each criterion is already finished or in exactly one piece, none added, each piece <= 5. The original becomes the parent, pieces go straight to Ready in order, one PR at the end. No new Go.
   Finished, reviewed tasks stay on the parent; a half-done task goes to the first piece, whose Reviewer reviews it from the last reviewed commit. The design stays with the parent.
   To the user only when it cannot be split that way, or a piece is itself over 5 (never split twice).
   This slice decides and checks; slices 6 and 7 create the cards and build under the parent.
8. Told to the user, no objection: the Reviewer's range is all of the task's commits every round; `Review blocking` also covers the whole card; handoffs stay committed (TEMPER-109 keeps .scratch out of changed-file gates); Epics, Initiatives, QA levels 2 and 3 and bugs 15, 16, 21, 22 are slice 7's.
