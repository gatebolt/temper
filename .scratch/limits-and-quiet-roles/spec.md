# Spec: temper tells you what it does, and looks after its own agents (TEMPER-126, pull request 2 of 2)

Decided with the user on 2026-12-27: decisions 9 to 16 in `decisions.md`, on top of decisions 1 to 8 and the spec of part 1 on TEMPER-126. A later decision wins over an earlier one. Lines marked (ruling) were decided by Claude under TEMPER-98's default rules, and the user can overrule them.

## Problem Statement

Pull request 1 (#72) lets temper go on with a half-built card. What is left:

- `temper stop` asks a question and doesn't show what it is doing. After `temper start`, the user has to look for the cards that wait.
- After a restart, temper no longer follows up on finished pull requests: a comment gets the reply "temper has restarted", and a pull request that breaks is left to the user. A new computer doesn't know them at all.
- One crash of a role stops the card.
- A usage limit, an outage, an expired login and a billing problem all look like a crash. Each stops the card with a raw error, and temper then starts the next card, which fails in the same way.
- Nobody notices a role that hangs. It holds temper up until the user types `temper stop`.
- When the user comments on a finished pull request while temper is busy, the pull request goes on saying "Ready to merge".

## Solution

- Each command shows every step once it has really happened, and ends with how to go on.
- Finished pull requests are followed again after a restart and on a new computer.
- temper tells apart why a role ended. It waits out a limit or an outage by itself, asks the user only for what the user must fix, and gives a crashed role one more try.
- The watcher looks after every agent that it starts. When a role is quiet, the Investigator finds out whether it is stuck. Everything that it finds is written on the card.
- A comment on a finished pull request is acted on at once, also while temper builds another card.

## User Stories

The commands

1. As the user, I want `temper stop` to stop without asking, so that it does what I typed.
2. As the user, I want `temper stop` to say which role is on which task, so that I know what is cut off.
3. As the user, I want each line to appear only once that step has really happened, so that I can trust it.
4. As the user, I want a step that failed to say so, such as "saved on this machine only, because GitHub can't be reached", so that I know the risk.
5. As the user, I want `temper stop` to say so when Kaneo can't be reached, so that I know why the card still shows In Progress.
6. As the user, I want `temper stop` to end with "TEMPER-200 is in Blocked. To go on: type temper start, then move the card to Ready", so that I don't have to remember it.
7. As the user, I want `temper stop` to work from a script too, so that it doesn't refuse without a terminal.
8. As the user, I want `temper update --now` to show the same steps, so that it is consistent.
9. As the user, I want `temper start` to list the cards that wait for me and what each one needs, so that I know what to do next.
10. As the user, I want `temper resume` to tell me to type `temper start` when temper is off, so that I'm not stuck.
11. As the user, I want `temper status` to say what temper waits for and until when, so that a quiet temper doesn't look broken.
12. As the user, I want `temper logs` to show how temper worked out where a card was, so that I can follow it.

Finished pull requests after a restart

13. As the user, I want temper to follow finished pull requests again after a restart, so that a restart changes nothing for them.
14. As the user, I want the same on a new computer, so that a broken machine doesn't leave pull requests behind.
15. As the user, I want the team to fix a finished pull request that breaks after a restart, as it does without one.
16. As the user, I want my comments on a finished pull request to reach the team after a restart, so that I never read "temper has restarted" again.
17. As the user, I want comments that were already dealt with not to start the team again, so that no work is done twice.
18. As the user, I want a question that was open on a pull request to stay open over a restart, so that my answer reaches the role that asked.
19. As the user, I want a reply that temper owed me to be posted after a restart, and only once.
20. As the user, I want a pull request that was merged or closed while temper was off to be handled like any other, so that its card moves on.
21. As the user, I want one finished card that can't be read back to go to Blocked with the reason and leave the others alone.

A role that crashes

22. As the user, I want a role that crashes to get one more try from its saved work, so that a single crash doesn't need me.
23. As the user, I want the role to be told that it crashed and what the error was, so that it doesn't start from nothing.
24. As the user, I want a role that crashes twice to send the card to Blocked with both reasons, so that nothing loops.
25. As the user, I want a `claude` program that is missing for a moment, as during its own update, not to end a build.

Usage limits and outages

26. As the user, I want temper to wait when my usage limit is reached, and to go on by itself once it resets.
27. As the user, I want the card to say that it waits and until when, so that I don't have to guess.
28. As the user, I want no other card to start meanwhile, as it would hit the same limit.
29. As the user, I want finished pull requests to be followed meanwhile, as far as that needs no role.
30. As the user, I want a limit not to count as a failed try, so that a card is never Blocked for it.
31. As the user, I want the same when Claude's service is down, with temper trying again from time to time.
32. As the user, I want the role to go on from its saved work after the wait.
33. As the user, I want `temper stop` during such a wait to leave the card like any other stop.

Login and billing problems

34. As the user, I want a card to go to Blocked when Claude is logged out or can't be paid for, so that I know I'm needed.
35. As the user, I want NEEDS YOU to say what is wrong and exactly what to type or do.
36. As the user, I want no other card to start and be Blocked for the same reason, so that I have one thing to put right.
37. As the user, I want to fix the problem and move the card to Ready, and nothing more, so that going on works as after every other stop.
38. As the user, I want the other Ready cards to be built again too once that is done.
39. As the user, I want this not to count as a failed try.

Quiet roles

40. As the user, I want the watcher to notice a role that has been quiet for 15 minutes.
41. As the user, I want the Investigator to look at its log and at the machine, so that the verdict rests on evidence.
42. As the user, I want a role that is still working to be left alone, however long it takes.
43. As the user, I want a stuck role to be stopped, and a new session to go on from where the card is.
44. As the user, I want that step to be done again when the place can't be worked out.
45. As the user, I want a role that gets stuck a second time in the same step to send the card to Blocked with both causes.
46. As the user, I want three looks in a row without progress to be the most, so that "maybe" doesn't last for ever.
47. As the user, I want a look that was refused or that failed not to count against the role.
48. As the user, I want the Investigator to change nothing, so that it can't harm the role's work.
49. As the user, I want to choose after how many quiet minutes temper looks, with `temper limits stall <minutes>`.
50. As the user, I want `temper limits` to say what the setting does, and no longer that it has no effect.

The Investigator's record

51. As the user, I want one comment on each card with every investigation, so that I can audit later what happened.
52. As the user, I want each investigation to have the same fixed lines, so that it is easy to read and to parse.
53. As the user, I want it to say what temper did next, so that the record is whole.
54. As the user, I want only evidence that temper has checked in it, so that it is accurate.
55. As the user, I want investigations that failed to be in it too, with the reason.
56. As the user, I want the record to go on in the same comment after a restart.
57. As the user, I want the log of the Investigator's session on the card, as for every other role.

Comments on a finished pull request

58. As the user, I want the pull request to be a draft again as soon as temper sees my comment, so that nobody merges it without my change.
59. As the user, I want a reply that says that my comment was read and which card temper finishes first.
60. As the user, I want a role's question about my comment on the pull request itself, so that nobody has to open the card.
61. As the user, I want no secret and no folder of temper's machine in it, as a pull request can be public.
62. As the user, I want to drop a question with "never mind", and the team to know what that means.
63. As the user, I want a comment to win over the card for every role that works on it.
64. As the user, I want replies in plain words, without the team's jargon.

Smaller faults

65. As the user, I want no half-written temporary file of Claude Code in my pull request after a power cut.
66. As the user, I want a card that I move to Ready while temper is paused to say that it waits for `temper resume`.
67. As the user, I want the old STATUS and PROGRESS on a new computer not to say that a role is at work.
68. As the user, I want every card in Blocked to say why.
69. As the user, I want a card that only waited in In Progress not to be Blocked at each restart.
70. As the user, I want an archived card not to stop temper from looking after the others.
71. As the user, I want what is left after a merge to be cleaned up later when GitHub fails for a moment.
72. As the user, I want the gates of one card not to keep temper from looking at the role of another.
73. As the user, I want a huge screenshot not to use up the machine's memory.

## Implementation Decisions

**Why a role ended is worked out from what Claude Code reports, not from its wording.** Checked in the documentation on 2026-12-27, not yet seen live: a message that ends in an API error carries an `error` category, a `rate_limit_event` carries the status and the time of the reset, and `api_retry` events show that Claude Code is still trying. Nothing in temper reads these today. The runner that starts Claude tells the ends apart; the decisions know only the kinds:

| What Claude Code reports | Kind | What temper does |
|---|---|---|
| `rate_limit`, with or without a reset time | limit | waits, then goes on |
| `overloaded`, `server_error` | outage | waits, then goes on |
| `authentication_failed`, `oauth_org_not_allowed`, `cloud_credential_error` | login | Blocked, no other card starts |
| `billing_error`, `account_on_hold`, a rejection with `credits_required` | billing | Blocked, no other card starts |
| `model_not_found` | broken tool | Blocked, as today |
| anything else, or no reason at all | crash | one more try |

Only the last report of a session counts: an error that Claude Code got over by itself is none. An end that temper caused itself comes before all of these. (ruling)

**Waiting for a limit or an outage.** The role's unfinished files are saved first. The card stays in In Progress, and STATUS and `temper status` say what temper waits for and until when. With a reset time temper goes on shortly after it. Without one it tries again after a time that grows, up to 15 minutes. (ruling) After the wait the same role starts from its saved work.

**The hold for a login or billing problem.** One card goes to Blocked with NEEDS YOU, and temper starts no role at all. The hold ends when the user moves that card to Ready. If the user moves it elsewhere, or deletes it, temper tries once with the next Ready card, so that the hold can't last for ever. (ruling) The hold is kept over a restart in the same way: the first card that is started tests it. (ruling)

**One extra try for each step.** A refused report, a crash and a stuck role share it, so no step is tried three times without the user. (ruling) Being cut off by temper, a limit, an outage, a login or a billing problem uses no try. The second try starts in a new session with the reason in its note.

**Quiet.** Quiet means that the session has printed nothing. The first look comes after the stall limit: 15 minutes, or more when the user sets more. A lower value counts as 15, and off means 15. While the role stays quiet, the next look comes 15 minutes after the last. Any output starts the count again.

**The look.** The Investigator starts beside the quiet role with the note and the report format that exist already: how long the role has been quiet, what runs now, where the log is, and what the last look saw. At most one runs at a time, and it never holds up the watcher. A role that ends or speaks while it is looked at wins: the look is written down and nothing is stopped.

- Working, with progress: left alone, and the count of looks without progress goes back to 0.
- Working, without progress: 1, 2, 3; the next one counts as stuck.
- Stuck: temper stops the role, saves its files, works out the place by the same walk as after a restart, and starts a new session there.
- A look that was refused, or that crashed: written down, not counted, and made again after the next 15 minutes. (ruling; it replaces "a failed look counts as no progress" on TEMPER-107)
- A look that ends in a limit, an outage or a login problem is handled as for any role.
- The role that is looked at shares the worktree, so its changes never count as the Investigator's.

**The INVESTIGATIONS comment.** One for each card, by temper's own account, with the fixed lines agreed in decision 15. `result` is `working`, `no progress` or `stuck`. For an investigation that failed, `result` is `failed` and `cause` gives the reason. (ruling) temper writes a block as soon as it knows what it did next, and never changes an older one. Too long, it goes on in a second part. Texts are redacted. While Kaneo can't be reached, the block is kept and written later, and a role that has to be stopped is stopped all the same.

**Commands and the running temper.** The running temper writes each step of its stop where the command can read it, and the command shows it. When temper ends without having confirmed a step, the command says that it could not be confirmed. The time that systemd gives the service to end stays the limit.

**Finished cards.** They are held again from their PROGRESS and their pull request, as half-built cards already are. The list of pull requests on the machine is made again from the cards in In Progress and In Review when it is missing. PROGRESS of a finished card now also has "ready to merge", a failed landing and later comments. Which comments were dealt with and which questions are open is read from temper's marks on the pull request.

**A comment while temper is busy.** The poll that sees the comment makes the pull request a draft and queues the reply, without waiting for the card at work. In a repo without drafts there is only the reply. The team starts once the current card is done, before a new card.

**A question on the pull request.** The reply shows the question. Secrets are redacted, and paths on temper's machine are replaced by a neutral word. The whole text stays on the card.

**Existing behaviour that this replaces.** The question of `temper stop` and its refusal without a terminal; the "temper has restarted" replies; Blocked after one crash; "has no effect yet" for the stall limit; "see the card" in place of a question. Their tests go with them.

**Code rules.** Decisions stay pure and know nothing of Kaneo, git or how Claude is run. Files in the team, watch and githost folders stay under 400 lines. `card-build.ts` has 384 and `round.ts` 371, so new behaviour gets files of its own. "Restart" is never used for a second try. File names say what the file does.

## Testing Decisions

- A good test looks only at what the outside sees: comments, columns, commits, notes, replies, the output of a command, and which role starts.
- **The seams are the ones that exist, and there is no new one.** (1) The decisions as fast tests: from events or facts to what temper does next. (2) The whole watcher with a fake Kaneo, a fake GitHub, fake role sessions and real git. (3) The commands with the fake machine that their tests already use.
- **Ends of a session:** one example of Claude Code's output for each row of the table, and one where it got over an error by itself.
- **Quiet roles:** with a clock that the test moves. The role speaks, ends or is moved away while the Investigator looks. The Investigator is refused, crashes or never ends.
- **INVESTIGATIONS:** written and read back the same, also with line breaks and very long texts; Kaneo fails or loses its reply; a restart between two looks.
- **Finished cards:** a whole watcher is thrown away and a new one with an empty memory goes on, also with the state folder and the clone gone: a break, a new comment, an old comment, an open question, a reply that is owed.
- **The commands:** a line is never shown for a step that failed or was not confirmed.
- **Evals:** the Investigator on a role that is working, one that is stuck, and one where it can't tell. A Tech lead whose question the user drops.
- Prior art: the tests of session output, of stops, of cut-off cards, of finished cards, of comments on a pull request, of outages and stops, and of the control and limits commands.
- **Live test** on snrdev-temper-01, on real Stories: `temper stop` and `temper start`; a restart with a finished pull request that then gets a comment and then breaks; the same with the state folder gone; a role that is killed once, and one that is killed twice; a role that is quiet but working, and one that hangs; a login problem and a billing problem during a build; a comment while another card is built. Claude's login on the box is never changed (user). A usage limit, a login problem and a billing problem are all imitated: a stand-in for `claude` gives their output. The result and the cost go on TEMPER-126.
- How each task is built and tested, and the order of the sessions, follow the newest rules on TEMPER-126; `decisions.md` lists them.

## Out of Scope

- The watchdog, which looks after temper itself (TEMPER-111).
- The other points of TEMPER-149, and TEMPER-131 and 138 to 147, unless a line above names one.
- The Investigator for bugs and for roles that report themselves stuck (TEMPER-129 and later).
- Epics, Initiatives and other card types (TEMPER-110, TEMPER-129), and the context limits (TEMPER-127).
- The prefix for a Researcher's source files, as no Researcher runs yet.
- Paying for more usage, or switching to another model or account at a limit.

## Further Notes

- **Size:** TEMPER-126 expected 1,300 to 1,700 lines before the grill. The Investigator's record, the four points of TEMPER-149 and the comments while busy came on top. The plan measures it per file, at 1.7 times the first guess, and shows it before any code.
- The rest of TEMPER-148 (wording, rules for the roles, rare cases) and the older faults on TEMPER-126 (a failed key swap, no file descriptors left, a lost answer to the hand-over) are in. The plan lists each one with how it is settled, or why it is left.
- One pull request (user). No attribution in commits or the pull request. The user merges.
