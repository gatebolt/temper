# Decisions: TEMPER-126, pull request 2

Numbered on from the grill of pull request 1 (decisions 1 to 8 on the card).

**Grill decision 9 (user, 2026-12-27): a login or billing problem goes on the same way as every other stop.**

- When Claude is logged out, or there is a billing problem, the card goes to Blocked. NEEDS YOU says what is wrong and how to fix it.
- temper starts no other card meanwhile, as no role can work.
- The user fixes it and moves the card to Ready. temper then goes on with that card and with the others.
- It is not a failed try.
- This replaces "a card Blocked by a pause needs only `temper resume`" on TEMPER-98, for login and billing problems.

**Grill decision 10 (user, 2026-12-27): a quiet role that is still working is left alone.**

- Only a role that is really stuck is stopped, however long it has been quiet.
- When a role is stuck, temper stops it, works out where the card is and starts a new session from there. When the place can't be worked out, that step is done again in a new session.
- This replaces the line of 2026-12-23 on this card that a role which stays silent for the stall limit is stopped and its card goes to Blocked.

**Grill decision 11 (user, 2026-12-27): temper's watcher looks after every agent that it starts, and does the investigation itself.** The check for stuck roles does not move to the watchdog (TEMPER-111). It is built in this pull request.

How Claude reads this, together with the older decisions on TEMPER-98 and TEMPER-107 (the user can overrule it):
- After 15 quiet minutes the watcher starts the Investigator, which reads the session's log and looks at the machine. It answers working or stuck, with evidence.
- Looks that find progress never add up. After 3 looks in a row without progress, the next one counts as stuck. A look that is refused doesn't count.
- Stuck a second time in the same step: the card goes to Blocked with both causes.
- `temper limits stall <minutes>` sets how long a role is quiet before the first look, 15 at least. Off means 15. It no longer stops a role by itself.

**Grill decision 12 (user, 2026-12-27): the Investigator writes everything down on the card, in one comment.** The user: "so we have a solid record of what is going on".

- Each card has one comment for the Investigator. Every look is added to that comment, and nothing in it is taken out.
- Each look says: when, which role and task, how long it had been quiet and what was running, what the Investigator checked and found, its verdict (working or stuck), and what temper did next.
- When it gets too long for one comment, it goes on in a second part, like PROGRESS. (Claude's addition)
- After a restart temper adds to the same comment. (Claude's addition)

**Grill decision 13 (user, 2026-12-27): four points of TEMPER-149 go into this pull request,** the ones that the user would notice. The rest stay on TEMPER-149.

- A power cut can leave a half-written temporary file of Claude Code, and temper commits and pushes it. (52)
- A card moved to Ready while temper is paused says that temper goes on with it. (55)
- On a new computer, the old STATUS and PROGRESS still say that a role is at work. (53)
- A Blocked card whose stop was never told and whose branch is gone gets no NEEDS YOU. (48)

**Grill decision 14 (user, 2026-12-27): a comment on a finished pull request is acted on at once, also while temper builds another card** (TEMPER-148, point 1).

- As soon as temper sees the comment, it makes the pull request a draft again, so that nobody merges it without the change.
- It also replies that it has read the comment, and which card it finishes first.
- In a repo without drafts, only the reply is possible. (Claude's addition)

**Grill decision 15 (user, 2026-12-27): the format of the Investigator's comment, and why it is there.** The user: "we document everything so we can come back and audit it in the future if we need to".

```
INVESTIGATIONS
card: TEMPER-200

investigation: 1
time: 2026-12-27 14:20 UTC
role: engineer, task 2
quiet for: 15 minutes
running: the import test, for 14 minutes
result: working
cause: the test is slow but moving, 210 of 800 done
evidence:
- tail -n 5 /tmp/import-test.log — the last line is test 210 of 800
temper did: left it alone
```

- `result` is one of three: `working`, `no progress` or `stuck`.
- `evidence` holds only commands that really ran, or lines in a file. temper checks this before it adds the block.
- An investigation that fails or is refused is added too, with the reason. (Claude's addition, from "document everything")
- The log of the Investigator's session is attached to the card, like every other role's. (Claude's addition, from the rule on TEMPER-98 that the card holds all history)

**Grill decision 16 (user, 2026-12-27): when a role has a question about a comment on a pull request, the pull request shows the question too** (TEMPER-148, point 2). It no longer says only "see the card".

- Secrets and the names of folders on temper's machine are taken out first, as a pull request can be public. (Claude's addition)

**The user confirmed the whole list on 2026-12-27: "yes this is what I want built".** Also in, from the user's decision of 2026-12-27 on TEMPER-126: the rest of TEMPER-148 and the older leftovers in TEMPER-126's comments. Claude settles their details and lists each choice as a ruling in the pull request.

**Grill decision 17 (user, 2026-12-27): the live test never logs Claude out on the test box, and never changes Claude's login there.** Login and billing problems are imitated in the same way as the usage limit: a stand-in for `claude` gives their output.

# Rules for the plan (user, 2026-12-27)

- One pull request. Size each task at about 1.7 times the first guess, in four sessions (the user's change of 2026-12-27, in place of two tasks per session). Show the real size before any code is written.
- The sessions: 1. tasks 1, 2 and 3, with the draft pull request after task 1; 2. tasks 4, 5 and 6; 3. tasks 7 and 8, with CI in place of typecheck, lint and the full suite; 4. the final session. A session that is compacted finishes the step, writes the handover and stops.
- A `## Code design` section, shown in full at the start line.
- A fresh reviewer attacks each task's design before its code.
- While building, run single tests by name. Each file with new or changed tests runs once in full before the commit.
- After task 1, push and open a draft pull request. CI runs the big test sets on every push, and no wide set or full suite runs on the Mac.
- Carry "How a task is built and tested" and "Sessions" from TEMPER-126's comments (2026-12-26 and the two changes of 2026-12-27).
- No attribution in commits or the pull request. Never merge.

# To check before the plan

- What Claude Code prints, and how it exits, at a usage limit, when logged out, at a billing problem and when the service is down. Nothing in lib/ tells these apart today.
