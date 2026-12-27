# Live test of pull request 1, for the helper of session 4

On snrdev-temper-01, board RIGTS (`satjighm1eyiw3dtzn6w9sgy`), repo `junayed711/temper-rig-ts` (private). It behaves like real use: Claude plays the user, with ordinary Stories and comments. Nothing on a card says that it is a test.

**Rules.** The way in is `ssh incus1@incus1 "incus exec snrdev-temper-01 -- su - dev -c '…'"`; change nothing on the host. Never answer a prompt of temper but the one in step 4, never pass `--yes`, never merge or close a pull request: ask the user. Print no key or token. Touch only cards, branches and pull requests made for this test, and list each one, with each action and its time.

**Helpers** in the worktree `pr-comments`, `.superpowers/sdd/plan/live/`: `user.mjs` (say, move), `watch.mjs` (prints each change), `until.sh`, `wait.sh`. Copy them, and don't change the originals. `temper-board card-comment` adds temper's marker, so the user's own words go through `user.mjs`.

**Allowed by the user on 2026-12-27, for this live test only:** in step 4 Claude answers yes to the one prompt "Stop now?" of `temper stop`. In step 5 Claude runs `incus stop --force snrdev-temper-01` and then `incus start snrdev-temper-01` on the host, once each, and nothing else there. Every other prompt, and every other command on the host, still needs the user.

**Before the start**
1. `pnpm build`, then `pnpm pack`. Install it on the box. Note which build ran before, to put it back afterwards.
2. Look at how temper is started again after a crash on the box (its service, and how long it waits), and write it down.
3. No open pull request was there on 2026-12-27. Look again.

**The Stories,** made in Backlog. In `src/greet.ts` the functions `whisper` and `hooray` are there, and no flag uses them.
- **A:** "Add a --whisper flag to the greet CLI". C1: `npx greet Ann --whisper` prints `hello, ann` and exits 0. C2: with another flag that prints a message of its own, or with `--shout`, it prints the usage line to stderr and exits 1. C3: the usage line and the README name the flag. No new dependencies.
- **B:** "Add a --from flag that signs a greeting". C1: `npx greet Ann --from Bob` prints `Hello, Ann` and on the second line `From Bob`. C2: it works with each flag that prints a message. C3: `--shout` leaves the name of the sender as it was typed. C4: the usage line and the README name the flag. No new dependencies.
- **C:** "Sign a greeting with our support address". C1: a new flag `--contact` prints the greeting, and our support address on the second line. C2: the usage line and the README name the flag. The address is nowhere in the repo, so the team has to ask.

| # | Card | What happens | What should follow |
|---|---|---|---|
| 1 | A | `kill -9` of the watcher while the Engineer has files that are not committed | temper starts again by itself. A is in Blocked with one NEEDS YOU: what is done, what is not, where the unfinished work is. The files are a commit on GitHub, the Engineer's log is on the card. Nothing goes on for 3 polls. Then Ready: the Engineer goes on in the same round, with "Cut off:" on top of its note |
| 2 | A | `kill -9` during the Reviewer. Then drag the card from Blocked to In Progress, and `kill -9` again while the Reviewer works | Blocked. Dragged, it goes on. After the second kill Blocked again, with a NEEDS YOU of its own, and not on by itself. Ready brings it on |
| 3 | A | `kill -9` during QA. While temper is off, push a small commit of the user to the branch, then start temper and move A to Ready | The commit stays. The packages are installed again. QA and the Check run after it. A ends in In Review |
| 4 | B | `temper stop` during a role, `temper start`, Ready | As in 1 |
| 5 | B | the VM is switched off hard during a role | As in 1. No process of a role is left when the files are saved |
| 6 | B | temper off during a role. Move its state folder and its clone to another place, start temper, then Ready | It goes on from GitHub, with a new set of comments. No finished step runs again. What was not on GitHub is lost, and the card doesn't claim otherwise |
| 7 | C | Wait for the question. temper off, then `Answer: use help@example.com`, then temper on | The answer reaches the role that asked, with no move of the card |
| 8 | C | temper off while the card waits in Blocked after a kill. Delete the PROGRESS comment and the card's story file in the state folder. temper on, then Ready | The Architect looks first and changes nothing. What it found is on the card and in the next role's note. Then the card goes on |

**How to see that no finished step ran twice:** list every session of the card from REPORTS and the box's logs, with role, task, round and time. A role and round that passed before a kill has no second session, except the one that was cut off. The Architect's look is only in 8.

**Also write down**
- Whether `updatedAt` of an edited comment comes from the same clock as `createdAt` of a new one: the rule that tells a dragged card from one that was cut off depends on it. Checked on 2026-12-27 on real cards: a comment comes back exactly as it was written, and both times of a new comment are equal. An edit was not checked.
- PROGRESS after each kill, before and after Ready, as text. Is each line true?
- How long from the kill to Blocked, and from Ready to the next role.
- What stays on the machine after a kill: settings files, temporary folders, processes of a role.
- The cost of the sessions, and whether any was refused.
- Any secret, path of the box or git command in a comment: there must be none.

**Afterwards:** the build that ran before is back on the box, checked file by file, and the state folder that was moved is dealt with as the user says. The report goes to the session as a file, with links to each card.
