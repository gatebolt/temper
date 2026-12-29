# Decisions: TEMPER-129

## Grill decision 1: how a Spike ends (user, 2026-12-29)

- When the research is done, the card goes to Blocked with the options and a recommendation.
- `Answer: …` is the user's decision. temper records it and moves the card to Done. Nothing is built, and there is never a pull request.
- A normal comment and a move to Ready mean "research more": the Researcher does another round and reads the comment.
- **The card says how to respond, each time the research is over** (user): what `Answer:` does, and how to ask for more research. The README says it too.

Rare cases, shown to the user and left to temper:

- An `Answer:` and a move to Ready together: the answer wins.
- A move to Ready with nothing new: no new research. The card returns to Blocked and says to answer or comment first.
- Backlog: on hold. Back in Ready, the rules above apply.
- Done without an answer: closed with no decision, and the card says so.
- A question from the Researcher about what the card means: `Answer:` goes back to the Researcher and does not end the Spike.
- No good option: still Blocked, and the recommendation says so.
- The notes and sources are attached to the card, then the branch is deleted. When they cannot be attached, the branch is kept until they are.
- temper restarts while the Spike waits: it still waits, and the answer still counts.

## Grill decision 2: what a Spike card must contain (user, 2026-12-29)

- A Spike needs a `## Question` section with the question in it. It needs no acceptance criteria. Every other type still needs them.
- When the section is missing or empty, temper refuses to start: the card goes to Blocked before any research.
- **The card says exactly what to do, so nobody has to guess** (user): what is missing, the section to add with an example to copy, and to move the card to Ready afterwards.
- `/temper:project` writes the question under that exact heading.

**Rule for the whole slice** (user, said for decisions 1 and 2): whenever a card waits for the user, it says explicitly what they can do and what each choice does.

## Grill decision 3: the decision goes to every card the Spike blocks (user, 2026-12-29)

When the user answers a Spike, temper posts this comment on each card that the Spike blocks on the board, and changes nothing else there. The format is fixed.

```
📌 **DECISION FROM ANOTHER CARD**

**This card:** [KAN-11: Send emails in the background](link)
**Decided in:** [KAN-10: Which job queue should we use?](link) (Spike)
**Decided by:** you, 29 December 2026, 14:05

**Question:** We need background jobs. Which queue fits, given that we already run Postgres?

**Options:**
- A: BullMQ. Runs on Redis, one more service to look after
- B: pg-boss. Runs on the Postgres we already have

**Recommended:** B, since it adds no new service

**Your answer:** B

**What this means:** the team follows this decision when it builds [KAN-11: Send emails in the background](link).

**Research notes:** [job-queue.md](link)
```

- The question and the answer are word for word. temper never rewords them.
- The Spike gets the same block when it closes. In place of "This card" and "What this means" it has "Cards told about this decision", with a line for each.
- **A card is always shown as number, title and link, never the number alone** (user). This holds for every new comment of this slice.

## Grill decision 4: a bug the Investigator can't prove (user, 2026-12-29)

- On a Bug's root cause, the Investigator may ask the user. Today it may ask only the Architect and the Researcher.
- It asks when it can't make the bug happen, or when the behaviour looks intended.
- The card says explicitly: what the Investigator tried and what it saw, what it asks, and what each choice does. `Answer: …` starts the Investigator again with that answer, Done closes the card with nothing built, Backlog leaves it for later.

## Grill decision 5: Spikes are left out of this slice (user, 2026-12-29)

- This slice builds Bug, Improvement, Chore and docs-only Chore. Spikes move to TEMPER-154, in Grilling, with decisions 1 to 3 on it. Decisions 1 to 3 no longer apply here.
- **Why:** during a build, a role already asks the Researcher for facts and the user for a choice. A Spike helps in a project, which temper can't build until TEMPER-110. It is also the only type with no pull request.
- A Spike still goes to Blocked. The card names TEMPER-154 in place of TEMPER-129.
- A role never makes a Spike card. It asks on the card it is working on.
- **Still holds here** (user): whenever a card waits for the user, it says explicitly what they can do and what each choice does, and a card is shown as number, title and link, never the number alone.
- This replaces the Spike lines in the description, its live test included.

## Grill decision 6: fixes on a docs-only Chore (user, 2026-12-29)

- The Tech writer corrects their own mistakes, then the Check looks again. No Engineer takes part.
- When the same step is still wrong after the second try, the card asks the user, with what was tried and what each choice does.

Shown to the user, not discussed further, so rulings that they can correct:

- A comment on the pull request, and red CI, also go to the Tech writer.
- A fix that needs code goes to the user: take `docs-only` off and answer, and the whole team builds it from the Architect on (TEMPER-107, 2026-12-22), or answer with what the text should say instead.

## Grill decision 7: labels that don't go together, and one template for every NEEDS YOU (user, 2026-12-29)

- `docs-only` on a card that isn't a Chore: temper builds nothing, moves the card to Blocked and asks. It never guesses.
- **Every NEEDS YOU comment follows this template**, also those that temper writes today. The headings, their order and the "Then" line are always the same.

```
✋ NEEDS YOU

Card:           <number>: <title> (link)
What happened:  <what stopped the card, in plain words>
Built so far:   <nothing yet, or what is done>

What you can do:

A (recommended): <what you want>
   1. <first step>
   2. <second step>
   Then: <what temper does next>

B: <what you want>
   1. <first step>
   Then: <what temper does next>
```

Filled in:

```
✋ NEEDS YOU

Card:           KAN-12: The export comes out empty (link)
What happened:  This card has two labels that don't go together.
                type:bug means the code must be fixed.
                docs-only means only text may change.
Built so far:   Nothing yet.

What you can do:

A (recommended): Fix the code
   1. Remove the label docs-only
   2. Move the card to Ready
   Then: the team finds the cause and fixes it

B: Change only text
   1. Replace the label type:bug with type:chore
   2. Move the card to Ready
   Then: the Tech writer changes the text
```

## Grill decision 8: one pull request (user, 2026-12-29)

The NEEDS YOU template and the card types go into one pull request. Claude had suggested two, the template first. The template is built first, as the new comments use it.

## Grill confirmed (user, 2026-12-29)

The user confirmed the summary of decisions 4 to 8, and these smaller points:

- Improvement and Chore take a Story's route. A Bug starts with the Investigator, and the Architect joins only on `structure: yes`. A docs-only Chore: the Tech writer, then the Check.
- When a big Bug, Chore or Improvement is split, its sub-tickets get the card's own type.
- A docs-only pull request's title starts with `docs`, not `refactor`.
- A docs-only card doesn't need the repo's QA file.
- The README and `/temper:project` say what temper can build now.

**Live test, on two boxes side by side, without the user**

| Box 1 | Box 2 |
|---|---|
| A Bug, from cause to pull request | A Chore, to a pull request |
| A bug that can't be made to happen: temper asks | A docs-only Chore, to a pull request |
| | A Bug with `docs-only`: temper stops and asks |

An Improvement gets normal tests only.

**What the template touches, found while grilling:** about 20 situations write a NEEDS YOU text, and 34 test files mention the wording. temper also reads its own NEEDS YOU back after a restart (`asksForAnswer`, `optionsIn`), so that must keep working.

Next: `/to-spec`, then `/temper:work build`, in the worktree `bugs-chores-spikes`. No code yet.
