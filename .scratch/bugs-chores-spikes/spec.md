# The team builds bugs, improvements and chores, and every NEEDS YOU follows one template

Card: TEMPER-129. The user's decisions are in `decisions.md` next to this file. Where the two differ, `decisions.md` wins, and its later decisions win over its earlier ones. Decisions 1 to 3 there are about Spikes and no longer apply here (decision 5).

## Problem Statement

temper builds only one type of card, a Story. A Bug, an Improvement or a Chore that the user puts in Ready goes straight to Blocked, although `/temper:project` writes such cards every day. The user has to build them by hand.

When a card does stop and needs the user, the comment on it is hard to act on. Each situation words its options in its own way, several steps share one long sentence, and a card is sometimes named by its number alone. The user has to work out what to do and what will happen next.

## Solution

temper builds four more kinds of card into a pull request, each with the roles that fit it:

| Card | Who works on it, in order |
|---|---|
| Improvement | the same as a Story |
| Chore | the same as a Story |
| Chore with the label `docs-only` | the Tech writer, then the Check |
| Bug | the Investigator finds the cause; the Architect only when the Investigator says that the structure changes; then the Tech lead and everyone after, as for a Story |

Every NEEDS YOU comment follows one template: which card, what happened, what is built so far, and the choices. Each choice has numbered steps and says what temper does next.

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

## User Stories

**Improvements and Chores**

1. As a temper user, I want an Improvement in Ready to be built into a pull request, so that I don't have to build it myself.
2. As a temper user, I want a Chore in Ready to be built into a pull request, so that clean-up work gets done too.
3. As a temper user, I want a Chore's tests to pass before its first change and after its last, so that I know that behaviour stayed the same.
4. As a temper user, I want a Chore's task to be allowed to have no tests, so that a rename isn't refused for that.
5. As a reviewer, I want the pull request's title to start with `feat` for an Improvement, `refactor` for a Chore and `fix` for a Bug, so that the history says what kind of change it was.

**Bugs**

6. As a temper user, I want a Bug to start with someone who finds its cause, so that the fix isn't a guess.
7. As a temper user, I want the cause to come with a command that fails because of the bug, so that I know the bug is real.
8. As a Tech lead, I want the cause, the failing command and the evidence, so that I can plan the fix from them.
9. As an Engineer, I want the failing command, so that my first failing test reproduces the bug.
10. As an Architect, I want to work on a Bug only when its structure must change, so that a small fix isn't held up by a design.
11. As a temper user, I want to be asked when temper can't make the bug happen, so that I can say what is missing.
12. As a temper user, I want to be asked when the behaviour looks intended, so that temper doesn't "fix" something that is right.
13. As a temper user, I want that question to list what was tried and what was seen, so that I can tell what to add.
14. As a temper user, I want my `Answer:` to go back to the Investigator, so that it tries again with what I know.
15. As a temper user, I want to move the card to Done when it isn't a bug, so that nothing is built.

**Docs-only Chores**

16. As a temper user, I want a Chore with `docs-only` to be done by the Tech writer and the Check alone, so that a small text fix is quick and cheap.
17. As a temper user, I want the Tech writer to correct their own mistakes, so that no Engineer is needed for a text.
18. As a temper user, I want to be asked when the same step is still wrong after the second try, so that the two don't go round for ever.
19. As a temper user, I want my comment on a docs-only pull request to go to the Tech writer, so that comments work as on any other card.
20. As a temper user, I want to be asked when the change turns out to need code, so that I can choose between the whole team and another text.
21. As a temper user, I want to take `docs-only` off and answer, so that the whole team then builds the card, starting with the Architect.
22. As a temper user, I want a docs-only card to be built in a repo without a QA file, as QA doesn't work on it.
23. As a reviewer, I want a docs-only pull request's title to start with `docs`, so that it doesn't look like a code change.

**Labels**

24. As a temper user, I want to be asked when `docs-only` is on a card that isn't a Chore, so that temper doesn't guess which label I meant.
25. As a temper user, I want nothing to be built until I have chosen, so that no work is thrown away.
26. As a temper user, I want a Spike to keep going to Blocked, with TEMPER-154 named and explained, so that I know why and what I can do.

**NEEDS YOU**

27. As a temper user, I want every NEEDS YOU to have the same headings in the same order, so that I always know where to look.
28. As a temper user, I want each choice to have numbered steps, so that I can follow them one by one.
29. As a temper user, I want each choice to say what temper does next, so that I know what I'm choosing.
30. As a temper user, I want the card shown as number, title and link, so that I know which card it is without looking it up.
31. As a temper user, I want to see what is built so far, so that I know what is at stake.
32. As a temper user, I want one choice marked as recommended, so that I have a default.
33. As a temper user, I want a long error to be cut without losing the choices, so that I can always act.
34. As a temper user, I want secrets to stay out of these comments, as today.
35. As a temper user, I want my answer to a NEEDS YOU to still count after temper restarts, so that I don't have to answer twice.

**Everything that works for a Story**

36. As a temper user, I want a Bug, Chore or Improvement to go on where it stopped after temper restarts, so that no work is lost.
37. As a temper user, I want a big Bug, Chore or Improvement to be split like a Story, so that it is still built.
38. As a temper user, I want its sub-tickets to have the card's own type, so that the board shows what they are and the same rules apply.
39. As a temper user, I want questions, full memories, quiet roles, limits, red CI and conflicts handled as on a Story, so that the type doesn't change what I can rely on.
40. As a temper user, I want the README and `/temper:project` to say what temper builds now, so that I don't avoid cards that work.

## Implementation Decisions

**The route of a card**

- The card's type and its `docs-only` label give one **route**: the whole team, a bug, or docs only. The decision about the next step reads the route. No other module works out for itself which roles take part.
- The card's own type goes to every role session, and to the checks of plans and proof. Today a fixed "story" is used in both. The rules for a Chore (tests pass before the first change, a task may have no tests) and the role texts for Bugs exist already and come into use.
- `docs-only` is an exact label name. temper never adds or removes it.
- The route is known again after a restart from what the card and its branch say.
- **Leaving docs-only:** when the label has been taken off a stopped docs-only card, the whole team starts at the Architect. The Tech writer's earlier work stays in the branch, and its earlier results don't count for the new route.

**Bugs**

- The Investigator's root-cause report is a step of the card, like a design or a plan: it is kept in the branch, shown on the card, and found again after a restart.
- `structure: yes` brings in the Architect. With `structure: no` there is no design, and the plan isn't checked against one. When an Engineer later needs a file outside the plan, the rule for a Story decides.
- On a root-cause job only, the Investigator may ask the user. Its other jobs keep the colleagues they may ask today.
- Its instructions say when to ask: the bug can't be made to happen, or the behaviour looks intended. The question lists what was tried and what was seen.
- The Tech lead, the Engineer and the Architect are told where the root-cause report is.

**Docs-only Chores**

- Order: the Tech writer, merging the newest main, clearing `.scratch/`, the Check, landing. Main is still merged and all gates still run.
- The Tech writer fixes what the Check blocks, a landing or CI that fails because of the text, and what people ask on the pull request. The second failure in a row of the same judge goes to the user, as there is nobody senior on this route.
- A fix that needs code goes to the user with these choices: take the label off and answer, answer with what the text should say, or leave it for later.
- No QA file is needed. The Install and Gates lines are.

**Labels**

- `docs-only` with any type but Chore: Blocked before a branch is made. The first choice is to take the label off, the second to make the card a Chore.
- A Spike stays Blocked and names TEMPER-154, with its subject, in place of TEMPER-129.

**The template**

- Each choice becomes data: what the user wants, its steps, and what temper does then. One module turns that into the comment. No situation lays out text itself.
- All situations that stop a card today move to it: about 20 texts, among them questions, two failed tries, a stuck role, a full memory, sub-tickets on hold, sign-in and billing, a red main, commits by others, a lost branch and a finished pull request. What each choice does stays the same. Only its wording and layout change.
- **temper reads these comments back** after a restart, to see whether an answer, a move or a sub-ticket brings the card on. The same module writes and recognises them, so the two can't drift apart.
- "Built so far" comes from the steps that the card has done, in a few words. With none it says "Nothing yet."
- The link to a card is made from the board's own address. Nothing in temper makes such a link today, so the plan first proves its form on the real board. When the address isn't known, the comment has the number and title without a link.
- Text that comes from a role or a tool is quoted and redacted as today, before anything is cut to size.
- temper only recognises the new layout. Update it when no card is waiting for the user, as with earlier slices.

**Titles and sub-tickets**

- A docs-only pull request's title starts with `docs`. The other types already have their prefix.
- A sub-ticket gets its parent's type.

**Docs**

- "What temper builds today" in the README and in `/temper:project` changes, and so does the note in the skill that writes a single card. The README explains the four routes, `docs-only` and the template.

**One pull request** (decision 8). The template is built first, as the new comments use it.

## Testing Decisions

- A good test drives temper from outside and looks at what a user sees: the columns, the comments, the pull request and which roles ran. It doesn't look at how the code is divided.
- **Main seam: the running watcher** with the fake Kaneo, GitHub and Claude that the watcher tests use today. Each route goes from Ready to In Review there. So do the stops: a question from the Investigator, labels that don't go together, a docs-only Chore that fails twice, and a label taken off. Restarts halfway through a Bug and a docs-only Chore are tested there too.
- **Second seam: the decision about the next step,** a pure function with tests of its own today. The orders of roles and the order after each failure go there, as it can cover many cases fast.
- **The template** has one test that goes through every situation that stops a card and checks the layout: headings, order, steps and the "Then" line. A second goes through the same list and checks that temper recognises what brings each card on.
- No new seam is needed.
- The fakes also misbehave: Kaneo loses a reply, the user moves the card or changes a label in between, and a role gives a bad report.
- **Evals** on the Mac for what a model must do: an Investigator that can't reproduce a bug asks the user, one whose behaviour is documented asks too, and a Tech writer on a docs-only card asks when code is needed. The evals of roles whose texts change run again.
- **Live test on two boxes, side by side, without the user:**

  | Box 1 | Box 2 |
  |---|---|
  | A Bug, from cause to pull request | A Chore, to a pull request |
  | A bug that can't be made to happen: temper asks | A docs-only Chore, to a pull request |
  | | A Bug with `docs-only`: temper stops and asks |

- An Improvement gets no live test, as it takes a Story's route.

## Out of Scope

- Spikes: TEMPER-154, with what was decided about them.
- Epics, Initiatives and cards that belong to one: TEMPER-110.
- `/temper:project` asking whether a Chore is docs-only: TEMPER-112. Until then the user adds the label by hand.
- The refused push after a role amends its last commit, found in TEMPER-127's live test. It can block any card and needs a card of its own.
- The layout of temper's other comments: PROGRESS, STATUS, NOTES, REPORTS, INVESTIGATIONS and FULL MEMORY. The rule of number, title and link applies to comments that this work adds.
- A release.

## Further Notes

- How the work is planned, built and tested is on TEMPER-129 (comments of 2026-12-26 to 2026-12-29): a design attack before each task, single tests by name, big test runs in CI on a draft pull request, line estimates doubled, and the order of the final session. The plan carries those rules.
- The plan has a "Code design" section, shown in full before the start.
- The archived branch `archive/TEMPER-107-team-decisions` has the type routes in its pipeline. It is a source of ideas: every line is checked against this spec first, as the code around it has changed since.
- Files in the team, watch and githost folders stay under 400 lines. The files with the stop texts and the next-step decision are close to that already.
