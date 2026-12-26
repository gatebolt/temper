# Spec: questions, Blocked and Answer, and the user's moves (TEMPER-125, slice 4.6 of TEMPER-98)

The decisions are in `decisions.md` beside this file, and on TEMPER-125. Where they differ from this spec, they win.

## Problem Statement

A real team asks when something is unclear. temper's team can't: when any role asks a question, the whole build ends and the card goes to Blocked, although a colleague could have answered it. When only the user can answer, there is no way to answer: the user must finish the card alone or start again with a new one.

The user also can't steer a card. Moving a stopped card back to Ready blocks it again, because it has a branch already. A card put in Done is still worked on while its pull request is open. A comment on a finished pull request does nothing at all, and nobody reading that pull request can see what the team is doing.

## Solution

- **Questions go to the colleague who knows.** The Architect answers about the design, the Tech lead about the plan, the Researcher about facts. The role that asked goes on with its first job, the question and the answer.
- **The user is asked only when nobody else can answer.** The card goes to Blocked with the question. The user comments `Answer: ...`, and the same role goes on.
- **Board moves do what they say.** Ready tries again, Backlog puts the card on hold, Done stops the work and leaves the pull request to the user.
- **Comments on a finished pull request reach the team.** The Tech lead reads them and decides what happens. The team makes the change, checks it again and updates the same pull request.
- **The pull request explains itself.** Replies there name the role that speaks, quote the comment, and say what was changed and how it ended.

## User Stories

Questions within the team

1. As an Engineer, I want to ask the Architect about the design, so that I don't guess.
2. As an Engineer, I want to ask the Tech lead about my task, its order or its scope, so that I build the right thing.
3. As any role, I want to ask the Researcher a question of fact, so that my work rests on a source.
4. As a role that asked, I want to start again with my first job, my question and the answer, so that I can go on though I remember nothing.
5. As a role that asked during a fix round, I want my findings to stand under the answer, so that I still know what to fix.
6. As a Reviewer or a Check that asked in a later round, I want my earlier findings kept, so that I can say which are fixed.
7. As an Engineer that asked halfway, I want my unfinished files saved, so that no work is lost while somebody else answers.
8. As an expert, I want to see who asks, about which work, and the exact question, so that I can answer without guessing.
9. As an Architect, I want to change the design as part of my answer, so that the design stays true.
10. As a Tech lead, I want to change the plan as part of my answer, so that the plan stays true.
11. As the user, I want an answer that changes a finished task to be refused, so that reviewed work stays reviewed.
12. As an expert, I want to ask one more expert before I answer, so that my answer is right.
13. As the user, I want at most 2 hops before I am asked, so that a question can't go round forever.
14. As the user, I want at most 3 questions for each task and 3 for the whole card, so that a team that doesn't understand the work comes to me.
15. As the user, I want a question refused when it goes to a role that may not be asked, so that nothing is sent somewhere by default.
16. As the user, I want an expert that already waits for an answer never asked again, so that two roles can't wait for each other.
17. As the user, I want an answer to a question not counted as the senior decision about a failed fix, so that the fix still gets its decision.
18. As the user, I want a question to be neither a fix round nor a second try, so that asking costs a role nothing.
19. As the user, I want the card to say who asked whom, what, and what the answer was, so that I can follow it without being needed.

Questions to the user

20. As the user, I want NEEDS YOU to show the question, its options and the role's recommendation, so that I can answer in one line.
21. As the user, I want it to say why a colleague's question came to me, so that I know why I was needed.
22. As the user, I want NEEDS YOU to say exactly how to answer, so that I don't have to look it up.
23. As the user, I want `Answer: 30 days` to be enough, so that I don't have to move the card too.
24. As the user, I want small letters and more than one line to work, so that a typing habit doesn't lose my answer.
25. As the user, I want everything I wrote as `Answer:` since the card stopped given to the role, so that a second thought counts.
26. As a colleague of the user, I want my `Answer:` to count, so that the card doesn't wait for one person.
27. As the user, I want the bot's own comments never taken as an answer, so that temper doesn't answer itself.
28. As the user, I want STATUS to say that my answer was received and what the card waits for, so that I know it arrived.
29. As the user, I want other cards built while one waits for me, so that one question doesn't stop everything.
30. As the user, I want an answered card to go before new cards, so that started work is finished first.
31. As the user, I want my answer to set the question counts back to 0, so that the team can ask again.
32. As the user, I want an ordinary comment on a Blocked card to do nothing, so that I can write notes there.

A card that stopped without a question

33. As the user, I want `Answer:` to work on a card whose fix failed after the senior decision, so that I can say what to do instead.
34. As the user, I want `Answer:` to work when a role got stuck or had two reports refused, so that my hint reaches that role.
35. As the user, I want Ready without an `Answer:` to try the role that stopped once more, so that I can put a cause right and go on.
36. As the user, I want the same problem to come back to me when it happens again, so that a retry never hides it.
37. As the user, I want NEEDS YOU to offer only the ways on that work for that stop, so that I don't try something that can't help.
38. As the user, I want a card stopped by a refused push, a red gate on main or the cost limit to go on once that is put right and I move it to Ready, so that I need no new card.

Moving a card

39. As the user, I want a card moved to Backlog put on hold, with its role stopped and its work saved, so that I can take it up later.
40. As the user, I want a held card moved to Ready to go on where it stopped, so that nothing is built twice.
41. As the user, I want a card moved to Done left alone, so that I can finish it my own way.
42. As the user, I want its open pull request neither closed, merged nor changed, so that it is mine from then on.
43. As the user, I want the card to stay in Done when I close that pull request, so that temper doesn't undo my move.
44. As the user, I want temper to clean up its own worktree and branch on the VM once that pull request is merged or closed, so that nothing is left over.
45. As the user, I want a move that comes while temper waits for Kaneo or GitHub noticed at the next poll, so that my move always wins.

Comments on a finished pull request

46. As the user, I want to write an ordinary comment on the pull request, so that I need no special word.
47. As a reviewer on GitHub, I want my review and its comments on lines to reach the team with the file and line, so that they know where I mean.
48. As the user, I want several comments written together handled in one round, so that the team doesn't start three times.
49. As the user, I want the Tech lead to read each comment and say what happens with it, so that none is passed over.
50. As the user, I want a comment that needs no change answered with the reason, so that I can disagree.
51. As the user, I want an unclear comment answered with a question on the pull request, so that nobody guesses what I meant.
52. As the user, I want the change reviewed, tried by QA and checked again, so that it is as safe as the first build.
53. As the user, I want the pull request to be a draft while the team works, so that nobody merges half a change.
54. As the user, I want the commits that I pushed myself kept, so that my work is never overwritten.
55. As the user, I want a comment that I write while the team works handled next, so that it isn't lost.
56. As the owner of a public repo, I want comments from people without write access ignored, so that a stranger can't give the team orders.
57. As the user, I want comments from GitHub bots ignored, so that a coverage report doesn't start a round at every push.
58. As the user, I want my change requests not counted as failed fixes, so that asking for a third change doesn't bring the card to me.

A pull request that explains itself

59. As a reader, I want each reply to name the role that speaks, so that I know who says it.
60. As a reader, I want the comment quoted in the reply, so that I know what the reply is about.
61. As a reader, I want to see what was understood, who does it, what was changed in which commit, and how it ended, so that I never have to guess.
62. As a reader, I want to be told not to merge while a change is being made, also in a repo without drafts.
63. As a reader, I want the pull request to say when the team stopped, why, and what is needed, so that I don't wait for nothing.
64. As the user, I want temper never to act on its own replies, so that it can't talk to itself.
65. As the user, I want the same reply never posted twice, also when GitHub's answer was lost, so that the pull request stays readable.
66. As the user, I want secrets taken out of replies, so that nothing leaks on a public repo.

After a restart

67. As the user, I want an `Answer:` that temper can no longer use answered with what happened and what I can do, so that I don't wait for nothing.
68. As the user, I want the same for a comment on a pull request that temper no longer holds.
69. As the user, I want those said once, not at every poll.
70. As the builder of TEMPER-126, I want questions and answers in the card's one list of events, so that PROGRESS can save them like every other step.

## Implementation Decisions

**One list decides everything.** The next step still comes only from the card's ordered events. New kinds of event are added for: a question that was asked, an answer from the user, a retry the user asked for, and a set of comments on the pull request. An expert's answer is an event of its own kind, so that no rule about rounds can take it for a design, a plan or a decision. Who is waiting, the hops and the question counts are worked out from the list and never kept beside it. This is what TEMPER-126 will write down.

**The first job stays underneath.** An answer is one more reason for starting again, above the job note, exactly as a refused report and a decision are today. The unused `Answer:` note goes. The role's round, start commit, earlier session logs and model stay the same. The answer repeats the question, and names who gave it.

**Who may be asked.** The table on main stands. A question goes to the user instead when: the expert is already waiting, 2 hops are used, or 3 questions were asked about that task or card. NEEDS YOU then says which.

**An answer is not a decision.** They are two kinds of event, so no rule can take one for the other. An answer may change the design or the plan under the rules a decision has now.

**Unfinished work.** When a role asks with files not committed, temper commits them on the branch before anybody else starts, and tells the role so. A role that may not write code is still refused for doing so.

**The Researcher runs on a Story for the first time.** Its source files get a name prefix of temper's own when attached, and the name is escaped, so that one can't pass as a session's log (left on TEMPER-126 for the first slice that runs it).

**A card that waits is held in memory, not built.** It keeps its names, worktree, events and why it stopped, as finished cards are held now. The builder is free for the next card, and a pause or an update does not wait for a held card. A pull request to fix or change and an answered or retried card both go before new cards; between them, the board's order counts.

**What each stop allows** is one table: by `Answer:`, by Ready, or by neither. NEEDS YOU gets its options from the same table, so the text can't promise what the code doesn't do.

**Reading answers.** Only on a card in Blocked. A comment counts when it starts with `Answer:` in any case, has text after the word, is not by the bot, and was written or changed after temper asked: temper remembers the `Answer:` comments that were there just before it first tried to ask. Several are given oldest first.

**Board moves.** Ready goes on, with one more try for the role that stopped. Backlog stops the role, saves its history and holds the card. Done does the same and lets go of the pull request: no merge of main, no push, no reply, no move. temper then only watches for it to be merged or closed, to clean up.

**Reading the pull request.** Comments, reviews and comments on lines are read for pull requests of finished cards only, and only when GitHub says the pull request changed. An author counts when GitHub gives them write access and the account is not a bot.

**Which comments are new** is worked out from the pull request itself: each of temper's replies carries a hidden mark that names the comments it is about. This keeps a reply from being posted twice, and still works after a restart.

**The round for comments.** A new note, `Changes requested:`, goes to the Tech lead with every new comment. Its report answers each one: change, no change, or unclear, with a sentence for the reader. Leaving one out is refused. For a change, the Engineer gets the Tech lead's words with the comments underneath, then the Reviewer, QA, the Check and landing follow as after any fix. With nothing to change, only landing runs again. A change that needs the design goes to the Architect as a question. The user's round starts the failure counts afresh.

**Replies** are written by temper from the roles' reports, never posted by a role. They start with `🔧 temper: <Role>:`, are posted from the user's GitHub account, and are redacted like the ticket.

**The README** describes all of this for the user, and the lines that say a question stops the card go.

## Testing Decisions

A good test says what the user or a role sees: which role starts next, with what note, and what the card and the pull request say. It does not look at how temper keeps it. Fakes also give bad, late, doubled and missing answers. Each new test is seen failing first.

The seams were agreed on TEMPER-98, and no new one is needed:

1. **The next step, as pure code** (the main seam). A card's events in, the next step out. Every rule about questions, hops, counts, answers, retries and comments is tested here. Prior art: the tests of the next step and of the loops. Random histories are replayed, as was done for #69: none may get stuck, throw or go round forever.
2. **The whole watcher, with a fake claude, Kaneo and GitHub.** Only for whole paths: a question answered by the Architect; Blocked, then `Answer:`; Blocked, then Ready; Backlog, then Ready; Done with an open pull request; a comment on a pull request to a finished change; an answer and a comment after a restart. Prior art: the tests of the watcher's team and of finished cards.

Beside these, the existing contract tests grow: every note that code writes is read by the role's rules, every example report is accepted, and the GitHub calls are tested against the fake `gh`.

**Evals, on the Mac:** a role that gets an answer above its job, an expert that answers a question, a Tech lead that sorts three comments (a change, no change, unclear). All other cases run again, as the shared rules change.

**CI time:** one test job took 4 of its 5 minutes. New watcher tests go in files of their own, so that the jobs can be split.

**Live test, on snrdev-temper-01, behaving like real use:**

- a Story that leaves out something only the user can know: a role asks, the card is Blocked, `Answer:` brings it to In Review;
- a question that a colleague answers without the user;
- the finished pull request gets three ordinary comments: a change, one that needs none, and an unclear one;
- one card put on hold in Backlog and taken up again, and one moved to Done with its pull request open.

The Stories give no hint, the briefs are not changed, and Claude writes the user's comments from the user's accounts. If a role never asks a colleague by itself within the test, the report says so; it is not forced.

## Out of Scope

- Going on after a restart or a crash, and the PROGRESS comment (TEMPER-126).
- Quiet roles, the stall limit, usage limits (TEMPER-126).
- Splitting a card over 5 points (TEMPER-127).
- Bugs, Chores, Improvements and Spikes, and the user's choice after a Spike (TEMPER-129).
- Epics and Initiatives, and comments on a project's pull request (TEMPER-110).
- `Answer:` on a watchdog card (there is no watchdog yet).
- A GitHub account of temper's own.

## Further Notes

- **Size.** Comments on pull requests and replies there were not in the original card. There may be a clear cut between the questions with the board moves, and the pull request. The plan shows it, and the user chooses.
- **Rulings by Claude in this spec, beyond those on the card:**
  - An unclear comment is answered on the pull request, and the card goes back to In Review instead of Blocked. If wrong: one line of the next step.
  - When no comment needs a change, landing still runs its gates again before the pull request is ready. If wrong: one shortcut.
  - A draft that is still being built is not read; its comments are handled when it is finished. If wrong: one condition.
  - A held card doesn't hold up an update, so a nightly update can cost the user an answer until TEMPER-126. Waiting would mean that one unanswered card stops all updates. If wrong: one condition.
