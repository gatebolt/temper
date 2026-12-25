# TEMPER-124: an off-plan fix goes to the Architect, not to Blocked

**Symptom.** On a fix round, the Engineer who needs a file outside the design (such as README.md after a badly solved merge) is told to ask the Architect. A question sends the card to Blocked.

**Reach.** The Reviewer blocks with a finding whose fix needs a file that the design does not name.

**Expected.**
1. On a fix round the Engineer sends it up with `outside-design: <file> — <why>`, having changed nothing. temper runs the Architect with a `Decision needed:` note that names the file, the reason and the open findings.
2. The Architect adds the file to the design, and the Engineer fixes it with the decision on top of its original note. Or it is separate work: the Architect gives `new-card: <title> — <what and why>`, temper makes that card in Grilling, linked as related to this one, once, and this card goes on. The Engineer may then have nothing left to fix. Whoever found the work (the Reviewer, the Tech writer or the Check) always looks again, is told what moved, and does not block on that again.
3. Only an Architect who cannot decide asks the user, and the card goes to Blocked.
4. A first build is unchanged: no file outside the design, and no `outside-design` line.
5. It counts as the one senior decision: when the fix after it fails, or it is sent up again, the user is asked.
6. A conflict stays as 4.5b built it: the Engineer solves it, also in a file outside the design that the card and main both changed. The same holds when a fix of another kind merges main, as with red CI. A round without a merge is held to the design.

**Rulings.** The senior decision is counted for each judge and each piece of work, as in 4.5b. After a decision by the Tech lead, the Architect is still asked once about a file. A failed QA criterion and a failed landing cannot move to a new card.

**Out of scope.** The Tech writer as fixer of a review finding, `answer:` notes, the other points on TEMPER-125, a live test.

**Proof.** A test that fails first: the Reviewer's finding on an off-plan file reaches the Architect as a decision, and the card is never Blocked. An Engineer eval that sends a file up. All gates; the Engineer's and Architect's evals on the Mac.

**Hypothesis.** `next-step.ts` only knows failures of judges, and `role-steps.ts` stops on any question, so a report that is `done` with its own key can reuse the decision step.

**Size.** One pull request; about 215 lines of code. Tests don't count towards the 400-line limit. At most two fix rounds for each review.
