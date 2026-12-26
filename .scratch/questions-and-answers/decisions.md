# Grill decisions, copied from TEMPER-125

🔧 temper: **Grill decision 1 (user, 2026-12-25): questions and answers now, going on after a restart next.**

- In this slice an `Answer:` works only when temper has not restarted since the question. After a restart, an update included, the card stays in Blocked, and temper says on the card that it restarted and what the user can do.
- TEMPER-126 makes answers survive a restart, with its PROGRESS comment. The goal stands: the card holds everything, and temper goes on where it left off.
- **For TEMPER-126:** who asked, the question and who is waiting go in the card's one ordered list of events (`Progress`), so that PROGRESS can save and read them back like every other step.

---

🔧 temper: **Grill decision 2 (user, 2026-12-25): temper acts on ordinary comments on a finished pull request, like a real team.** The user: "temper should be able to act on that PR. Read the comment, hand it over to lets say tech lead or whosever just like a real team."

- No fixed word is needed. A comment or a review on the pull request is enough.
- The Tech lead reads it first and decides what it means and who does the work. This changes TEMPER-107 section 7, where it went straight to the Engineer. The rest of TEMPER-98 R9 stands: Engineer, Reviewer, QA, Check, then the push to the same pull request.

**Rulings by Claude, not decided by the user:**
- Only comments by people with write access to the repo count, so that a stranger on a public repo cannot give the team orders. If wrong: one condition.
- Comments by GitHub bots, such as a coverage report, do not count, as they would start a round after every push. If wrong: one condition.
- temper opens pull requests with the user's own GitHub account, so a comment that a tool posts under that account counts as the user's. The Tech lead judges it like any other.

---

🔧 temper: **Grill decision 3 (user, 2026-12-25): temper replies on the pull request, and says which role is speaking.** The user: "reply with who actually responded e.g. temper : role : comment."

```
🔧 temper: Engineer: the button now says "Download".
🔧 temper: Tech lead: no change needed, because the design asks for "Export".
```

- The reply is posted with the user's GitHub account, which the user allowed.
- **Ruling by Claude:** a comment that starts with `🔧 temper:` is temper's own and never starts work. If wrong: one condition.
- **Ruling by Claude:** one reply for each round of comments, by the role that has the result, not one for each step. The steps are on the card. If wrong: more replies from the same function.

---

🔧 temper: **Grill decision 4 (user, 2026-12-25): the pull request explains itself.** The user: "My main goal is explicit. I should know, or anyone reading the PR should understand what is happening without having to guess."

This replaces the ruling "one reply for each round" under decision 3. The pull request says, each time with the role that speaks:

1. **What was understood, and who does it:** the Tech lead quotes each comment and says what happens with it.
2. **What was changed:** the Engineer, with the commit.
3. **How it ended:** checked again and ready to merge, or stopped, with the reason and what is needed from the user.

```
> The button should say "Download"
🔧 temper: Tech lead: I agree. The Engineer changes the button's text. Don't merge yet.

🔧 temper: Engineer: the button now says "Download" (a1b2c3d).

🔧 temper: the Reviewer, QA and the Check have passed the change. Ready to merge.
```

- **Ruling by Claude:** steps that change nothing for a reader, such as a second try, stay on the card. If wrong: more replies from the same function.
- **Ruling by Claude:** temper recognises its own replies by a hidden mark in the comment as well as by the prefix, as the quote can stand first. If wrong: one condition.

---

🔧 temper: **Grill decision 5 (user, 2026-12-25): the live test behaves like real use, and Claude plays the user's part.** The user: "Main point is in a live test we need to make it behave real."

- Claude writes `Answer:` comments and moves cards on RIGTS from the user's Kaneo account, and comments on pull requests in temper-rig-ts from the user's GitHub account. Only on cards and pull requests made for this test. Every one is listed on this card afterwards.
- Ordinary Stories, with no hint about what is tested. The question comes from something the Story really leaves out. The briefs are not changed to force it.
- Comments in plain words, one of them unclear and one that needs no change. No comment says that it is a test.
- Not covered: answering a prompt of temper itself, or merging. Claude asks first.

**Rulings by Claude for what the cards leave open. The user can overrule any of them:**
- **After a restart, a comment on a pull request** gets a reply that temper restarted and can't act on it, with what to do, until TEMPER-126. This follows decisions 1 and 4. If wrong: one text.
- **`Answer:` on a card that stopped without a question,** such as a fix that failed after the senior decision, goes to the role that stopped, and the counts start again (TEMPER-98 section 6). Where an answer can't help, such as a refused push, NEEDS YOU says what to put right before moving the card to Ready. If wrong: one table.
- **Order of work:** a Blocked card holds up no other card. Once answered, it goes on after the card being built and before new cards. STATUS says that the answer was received and what it waits for. If wrong: one ordering rule.
- **Backlog, then Ready:** the card goes on where it stopped, if temper has not restarted. If wrong: one condition.
- **Several `Answer:` comments** since the card stopped are all given to the role, oldest first. If wrong: one line.
- **Whose `Answer:` counts:** any person on the board, never the bot. If wrong: one condition.

---

🔧 temper: **Grill decision 6 (user, 2026-12-25): what Done does, and whose answer counts.**

- **Done:** when the user moves a card to Done, temper stops work on it and leaves any open pull request for the user. temper never closes or merges a pull request itself.
- **`Answer:` from anyone on the board is fine for now.** This confirms the ruling under decision 5.

The user confirmed that everything else in the summary of the grill matches. The grill is done. Next: the spec.


---

**Grill decision 6, what it changes in the code (read on main at 77bd26a1, 2026-12-25).** `lib/upkeep.ts` does not look at whether the card is in Done while its pull request is open. By the code, not tried live, temper would still:

- merge main into the branch and push it;
- move the card to Blocked on a conflict;
- move the card from Done back to In Review once the checks pass;
- move the card from Done to Backlog when the user closes the pull request.

This slice changes all four: a card in Done stays there, and its open pull request gets no pushes and no replies.

**Rulings by Claude:**
- temper still notices when the user merges or closes that pull request, only to clean up its own worktree and branch on the VM. If wrong: one condition.
- When the user moves the card out of Done again, to Ready, temper takes it up where it stopped, if it has not restarted. If wrong: one condition.

---

**Grill decision 7 (user, from the grill of 4.6 part 1, noted 2026-12-26): Backlog holds a finished card.** A finished card that the user moves to Backlog while its pull request waits for GitHub's checks stays there, also when the checks turn green. This overrules ruling 10 of design-tasks-7-8.md.
