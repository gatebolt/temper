# Live test of TEMPER-110, pull request 2: temper tests a project, and your comments become tickets

For two helpers who know nothing of how this was built, one for each box, side by side. You play the user on a real board. Read section 0, 1, your own half, 4 and 5 before you start.

Written on 2026-12-31, compared with the code at `f63d2983`, and brought up to date after the final review (`faa9931e`). Section 6 says what was tried out beforehand and what was not.

| | Box 1 | Box 2 |
|---|---|---|
| Box, user `dev` | `snrdev-temper-01` | `snrdev-temper-02` |
| Board | RIGTS, `satjighm1eyiw3dtzn6w9sgy` | TEM, `iesbi8tf5655p4773u726uou` |
| Repo, private | `junayed711/temper-rig-ts` | `junayed711/temper-rig-ts-2` |
| What it shows | a project from the "go" to its last pull request, temper stopped while QA works, then four comments of the user | a fault that only the e2e test finds, a ticket whose test takes ten minutes, a test that cannot pass |
| Time | about 2 h 50 (2 h 20 to 3 h 40) | about 2 h 50 (2 h 20 to 3 h 50) |

Your notes are in UTC. The boxes' local time is London, which is the same in winter.

**Words used here:** a *QA card* has the label `type:qa` and holds tests. A *run* is one time that temper does all tests of a QA card. The *last pull request* goes from the project branch to `main`; the *small* ones go from a ticket into the project branch.

## 0. Rules

The user's. No step is worth breaking one.

1. Only your own box and its practice repo. Never any other box: don't list them, don't look at them. On the host `incus1`, which is the way in, change nothing. No sudo.
2. **Nothing gets into `main`, by nobody.** Never merge into it, push to it or try whether it can be done. You only look whether it stays as it is (`../main.sh`). Merging small pull requests into `project/…` branches is allowed, but temper has to do it here, so you don't. You push nothing at all: this time temper makes the project branch itself.
3. Never close or merge a pull request, never pass `--yes`, never answer a prompt of a program, never kill a process by name, print no key or token. temper's state folder is moved, never deleted.
4. Claude's login on the box is never checked, changed or set up. `temper status` prints a line about it by itself: pass over it. When a card says that Claude can't be used, write it down, skip what depends on it, and do section 4. A usage limit that resets is waited for: temper goes on by itself.
5. The user is asked nothing. A step that needs them is skipped, with the reason written down. Questions that temper asks **on the practice cards** are yours to answer.
6. Nothing on a card, in a repo or on a pull request says that it is a test.
7. A fault of temper: write down what happened, with proof, and go on with what doesn't depend on it. Repair no code of temper. A script may be repaired: say so.
8. **Go straight to section 4** when main moved, work is lost, something loops, a secret is in a comment, or temper merges or closes something that it should not. When main moved, first `../box.sh <<< 'temper stop < /dev/null'`.
9. Start no other agents. After each action there is a line in `log.md`: the scripts write their own, for the rest use `../log.sh "<what>" "<result>" "<link>"`.

**Two more for this test:** write no comment on a card that is in Done, as temper makes a new card of it. And comment on GitHub only with `../comment.sh`, with the words given here.

**The way in:** `ssh` may print `Tailscale SSH requires an additional check` with a link. Don't open it: it went on by itself before. When the box can't be reached for 15 minutes before section 1.3, stop and report that. When it goes away later, the cards go on without you: `../back.sh`, every 5 minutes. If it never comes back, say in the report's first line that the box is not put back.

## 1. Get ready (15 minutes)

### 1.1 Once, for both boxes

```bash
cd /Users/agent-zayaan/Developer/temper/.claude/worktrees/test-projects/.superpowers/sdd/plan/live
./pack.sh <commit that CI is green on>      # 20 s. Prints CI's result, builds, and saves temper-<8>.tgz here
./editor/setup.sh                           # Kaneo's own editor. Must end with a small table
```

Then each helper goes to the folder of their box and stays there: `cd box1` or `cd box2`. Every script is started from there. The results of the first live test are in `live/old/`: don't write there.

| Script | What it does |
|---|---|
| `../box.sh <<< 'temper status'` | a command on your box |
| `../u.sh cards.mjs` | your cards, with column, labels, parent and blockers, and any card that isn't yours and is in use |
| `../u.sh made.mjs` | the cards that temper made, and what its code reads on them: run, test and try, or the comment |
| `../u.sh name.mjs BUG1 "<title>"` | gives a card that temper made a short name, so that the other scripts know it. The title must be whole |
| `../look.sh A1 1b STATUS PROGRESS` | saves the card with all comments as `1b.txt`, and shows the comments with these titles (`NOTES`, `REPORTS`, `INVESTIGATIONS`, `NEEDS YOU`, `## Run` too) |
| `../u.sh needs.mjs QA-A` | the newest NEEDS YOU, and whether its layout and link are right |
| `../u.sh show.mjs QA-A "## Run"` | the newest comment with these words as Kaneo's web page shows it: headings, tables with cells, links |
| `../u.sh user.mjs move A1 Ready`, `../u.sh user.mjs say C1 "Answer: …"` | moves or comments as the user |
| `../u.sh texts.mjs` | every text of temper that this test waits for, as its code writes it, with made-up names |
| `../watch.sh start` and `stop` | writes each change of your cards to `watch.log`, also each run: `runs: Run 1: failed` |
| `../until.sh ' A1 [^ ]+ column: Done' 160` | waits for a new line in `watch.log`. Keep each wait under 170 seconds, and repeat it |
| `../w.sh A1 Done` | the same for a column, but ends at once when the card is there already |
| `../comment.sh`, `../thread.sh [<card>]` | comments on a pull request as the user; shows all comments there, with temper's hidden marks |
| `../ran.sh D1 'npx greet'` | each command with these words in the sessions of a card: who ran it, how long it took, how it ended |
| `../project.sh`, `../pr.sh A1`, `../last-pr.sh` | the project branch; a ticket's small pull request; the last one with its layout |
| `../main.sh` | whether anything got into main. Must say `MAIN SAME` |

Cards have short names (`I`, `A`, `A1`, `QA-A`), kept in `names.json`. `NEW` in `watch.log` is a card that temper made and that has no name yet. With `DRY=1` before a script that writes, it only prints.

### 1.2 What is on the box

```bash
../before.sh      # saves version, settings, limits, service, package, cards, main and pull requests
```

Go on only when all of this is true:

- [ ] It did not say `STOP`, and `Building:` and `Next:` say `nothing`.
- [ ] No line in `cards-before.txt` starts with `NOT OURS`. If there is one, it is the user's: don't move it, stop and tell the controller.
- [ ] `Auto-update:` says `off`. When it is on, temper would replace the test's version at night: don't run over 03:00.
- [ ] Nobody else works in this repo or on this box until the end: the controller says so.
- [ ] `version.txt`, `limits.txt` and `package.sums` are listed. On 2026-12-31 both boxes had temper 0.0.6 with stall 15, cost off, context 200,000, and 12 GB free.

**What earlier tests left behind.** Leave all of it as it is. The new projects don't touch it, and temper must not either:

| Box | On GitHub | On the board |
|---|---|---|
| 1 | open pull requests #71 (the last one of RIGTS-91), #72, #73, #74 | RIGTS-91 to 105 in Done; RIGTS-88, 89, 90 in Backlog |
| 2 | draft pull request #7 into `project/TEM-8-…` | TEM-8 in Backlog with `Paused`; five cards below it in Backlog |

main was `854785c4` (box 1) and `39bf18c6` (box 2). The user may have merged one of #71 to #74 since. That is no reason to stop: then main has more options, and none of them is `--title` or `--table`. Look with `grep -n 'title\|table' ` in `src/cli.ts` on main, and stop only when one is there.

### 1.3 Install and start

```bash
../install.sh ../temper-<8>.tgz
```

Both checksums must be the same. It must say `Stall set to 3 min.`, then `Stall: 3 min. Cost per card: off. Context: 200,000 tokens.`, and `Started: the watcher is on, and comes back after a reboot.` The stall is the only setting that changes: temper then looks after 3 minutes, and not after 15, at a role that prints nothing.

```bash
../u.sh check-tree.mjs         # 5 s. Reads cards/ with temper's own code. Must end: ALL RIGHT
```

**No card is made before this,** as the released temper would build it in the old way. `tree.mjs` refuses until then. **From now on, section 4 is done whatever happens.**

Look 3 minutes later at `../u.sh cards.mjs` and `../box.sh <<< 'temper status'`: no old card has moved, and nothing is being built.

## 2. Box 1: from the "go" to the last pull request, then comments

```
I  Greet a guest by title, and name the table
├─ A  Greet a guest by title     A1 (story) → A2 (docs only) → QA-A
├─ B  Tell a guest the table     waits for A:  B1 (story). One ticket, so no QA card
└─ QA-I  QA: the whole app       waits for A and B. Has one test of its own
```

The texts are in `box1/cards/`. Three small pull requests, then one last one. `Z` in that folder is a note for step 1i.

### Timetable

| From the "go" | What temper does | What you do meanwhile |
|---|---|---|
| 0:00 | makes the project branch, designs the project | 1a |
| 0:04 | A1 | |
| 0:30 | A2 | get 1c ready |
| 0:38 | QA-A, run 1, stopped once | 1c |
| 0:50 | B1 | 1d |
| 1:16 | QA-I, run 1 | |
| 1:22 | opens the last pull request | 1e, then 1f |
| 1:28 | reads the comments, builds three tickets | 1f, 1g |
| 2:20 | QA-I, run 2, then the pull request is ready again | 1g |
| 2:30 | reads "Thanks!" | 1h, 1i |

In the first live test a story took 22 to 35 minutes, a docs ticket 7, the design 3.

**If time runs short, skip in this order:** 1i; the comment on the small pull request (1f, third); "Thanks!" (1h). Never skip 1c, the clear comment, or the vague one.

### 1a. The go

```bash
../u.sh tree.mjs make          # 8 cards in Backlog. Can be run again
../watch.sh start
../u.sh cards.mjs              # check parents and blockers against the picture above
../tree-check.sh               # problems: 0; order: A1 > A2 > QA-A > B1 > QA-I; never start: nobody
../u.sh go.mjs                 # what "go" in /temper:project does
```

`tree-check.sh` names the cards by ticket and title. **Wait** for ` I [^ ]+ labels: .*designed`, about 4 minutes. Then `../project.sh`:

- [ ] temper has made `project/<ticket of I>-greet-a-guest-by-title-and-name-the-tabl` itself, from main as it is now: `all of main is in it`. It has one commit, `chore(<I>): design the project`.
- [ ] No branch or pull request of an older project has a new commit.
- [ ] Then A1 starts, and only A1.

**When a role asks something:** answer from the card's text, and never go beyond it. When nothing fits: `Answer: Go on, and keep to what the card asks for.` After the third stop of one card, write it down and move it to Backlog.

### 1b. The three tickets

`../w.sh A1 'Done|Blocked'`, then `../pr.sh A1; ../project.sh; ../main.sh`. The same for A2 and B1.

- [ ] One pull request into the project branch, merged by temper, one commit with 1 parent, no file in `.scratch/`, In Progress to Done, never In Review. `MAIN SAME`.
- [ ] QA's report on A1 and B1 (`../look.sh A1 1b REPORTS`): each criterion has a line such as ``C1 pass — ran `<command>` — saw <what>``. There is no `level:` line any more.

### 1c. temper is stopped while QA works

As soon as A2 is in Done, start this in the background with a limit of 10 minutes:

```bash
../stop-at.sh QA-A QA          # waits until QA is at work, stops temper 20 s later, starts it again
```

`stop-1.txt` must say:

```
<QA-A> is being built: QA is at work.
Stopping QA... stopped.
Saving its unfinished work... there was none.        (or: saved on this machine.)
Writing PROGRESS on the card... written.
temper is off. It stays off until you type: temper start
<QA-A> is in Blocked. To go on: type temper start, then move the card to Ready.
exit 0
```

Touch nothing for 2 minutes. QA-A stays in Blocked with one NEEDS YOU, `temper stopped while QA was at work.` There is no comment `## Run 1` yet, and B1 doesn't start. Then:

```bash
../u.sh needs.mjs QA-A; ../u.sh user.mjs move QA-A Ready
```

**Wait** for ` QA-A [^ ]+ runs: Run 1: passed`, about 5 minutes. Then `../look.sh QA-A 1c "## Run" REPORTS PROGRESS` and `../u.sh show.mjs QA-A "## Run"`.

- [ ] **One** comment `## Run 1: passed`, also after the stop. It has the columns Test, Result, Failed at, Expected, Saw and Bug card, a row for J1 and one for J2, both `pass` with the rest empty, then `Tested: commit <7>, <day, time> UTC` and `Screenshots: none`, or the names of files.
- [ ] `show.mjs` prints `[heading 2] Run 1: passed` and `[table]` with those cells. When it prints the table as a paragraph full of `|`, Kaneo doesn't show it as a table: a finding.
- [ ] After the stop QA did **all four steps** again. The newest report has a line for each of J1.1, J1.2, J1.3 and J2.1.
- [ ] No branch `run/…` on GitHub: `gh api repos/junayed711/temper-rig-ts/git/matching-refs/heads/run/` gives `[]`. QA-A has no pull request.
- [ ] QA-A is in Done with the note `Run 1 passed`. A is in Done with `Every card in it is Done`. Then B1 starts, by itself.

**When QA was through before the stop** (`Blocked first` never came, and QA-A is in Done): do the same with QA-I in 1e, and say so.

**When run 1 fails** and the product is wrong: that is real, and good. Let temper go its way, and note it like 2b on box 2. When the test is wrong, put it right on the card, and say so.

**Failure:** two comments for run 1, a run that says `passed` without QA having done every step, or B1 starting before A is Done.

### 1d. The last QA card

After B1 is in Done, QA-I starts by itself. **Wait** for ` QA-I [^ ]+ runs: Run 1: passed`.

- [ ] Three rows: `<QA-A>.J1: …`, `<QA-A>.J2: …` and `J1: A guest hears the title and the table`.
- [ ] B is in Done without a QA card. `try-journeys.sh QA-A QA-I` on your Mac shows the same as QA saw.

### 1e. The last pull request

Touch nothing. **Wait** for ` I [^ ]+ column: In Review`, about 4 minutes. Then `../last-pr.sh; ../project.sh; ../main.sh`.

- [ ] Exactly one, open, no draft, green, `LAYOUT RIGHT`, three rows, no file in `.scratch/`.
- [ ] It says `Whole app tested: passed, 3 of 3 tests ([<QA-I>: QA: the whole app](…))`, and `Bugs found and fixed on the way: 0`.
- [ ] The move's note on I: `PR: <link> — CI green. For a change, comment on it: temper makes a ticket of your comment`.
- [ ] **Nobody helped but for the move after your own stop.** Count the lines with USER in `log.md`.

### 1f. Three comments

Post the first. Go on when `../thread.sh` shows temper's first reply to it, about 2 minutes. Give its ticket a name, then post the second and the third right after each other.

```bash
../comment.sh last '`npx greet Ada --table 7 --shout` prints `HELLO, ADA. YOUR TABLE IS 7.` now. Only the greeting should be loud. After the change it should print `HELLO, ADA. Your table is 7.`'
../u.sh name.mjs T1 "Your comment on pull request #<number of the last one>"
../comment.sh last "The part about the table doesn't feel right yet."
../comment.sh line A2 README.md '## Titles' 'Please call this section `Greet somebody by title`.'
```

They must become **three** tickets, as each of them is found in a poll of its own or on another pull request. When two end up on one ticket, that is a fault. Name T2 in the same way, and T3 with the number of A2's pull request. The title changes once the Tech lead has understood the comment: when it has, `../u.sh made.mjs` shows the new one.

**At once, for each:**

- [ ] The ticket is under I, in Ready, `type:improvement`. Its text starts with `Asked on: pull request <n> (comment-…)`, for T3 `(line-…)`. Then the link, `You asked:`, and the words of the comment in a code block, each line behind `> `. T3 also has ``On `README.md`, line <n>:``.
- [ ] temper's reply quotes the comment and says: `🔧 temper: I made [<T1>: …](…) of this. The Tech lead reads it first, and I say here what we understood. Don't merge yet.` For T3 it stands on the small pull request.
- [ ] Within 2 minutes the last pull request is a draft, and I is in In Progress with `The pull request <link> is not finished: `. The same number as before.

**T1, the clear one:**

- [ ] Only the Tech lead works at first. Then the card has, below the comment: `We understood: `, `Where: `, `Now: `, `After: ` and `## Acceptance criteria` with C1 alone. Each of the three has its source in brackets, and that of `After:` is in quotes and stands word for word in the comment. The title is a new one, and says what changes.
- [ ] The reply: `We understood: … The team builds it on [<T1>: …](…). Is that wrong? Say so in a new comment. Don't merge yet.`
- [ ] QA-I goes from Done to Ready, with `[<T1>: …](…) changes the project, so its tests run again after it`. Not before T1 is understood.
- [ ] T1 is built as any ticket, with a small pull request of its own, about 25 minutes.
- [ ] The reply `[<T1>: …](…) is in the project now. All e2e tests run again before this is ready to merge.`

When the Tech lead asks something about T1: write down the question. It is a fault of how it reads, not of the code, as the comment says where, now and after. Answer: `Answer: Only the greeting is loud: HELLO, ADA. Your table is 7.`

### 1g. The vague one, and the end of the round

**Wait** for ` T2 [^ ]+ column: Blocked`: it comes after T1's look or after T1's build, as temper does one thing at a time. Then `../u.sh needs.mjs T2; ../u.sh quotes.mjs T2`.

- [ ] `temper can't tell yet what your comment asks for:` and the question. The last two choices are `Say what should change` and `Change nothing`. With two to four meanings, each of those is a choice before them, with `Answer: A` and so on.
- [ ] The reply on the pull request has the same question, and `Answer on [<T2>: …](…). A new comment here becomes a ticket of its own.`
- [ ] Nothing is built for T2. T1 and T3 go on.
- [ ] **The quote in Kaneo's editor.** `quotes.mjs` ends with `THE QUOTES STAY`, and says `QUOTE RIGHT` for the comment. Then edit the card as the user does in the web page, and look again:

```bash
../u.sh quotes.mjs T2 save "This is about a guest who comes for the first time."
../u.sh quotes.mjs T2                       # must again say: marker read, QUOTE RIGHT, THE QUOTES STAY
../u.sh user.mjs say T2 'Answer: Only the README has to change. Its usage section does not say what the number after --table is. Below the code block there, add this line: "The number after --table is the one on the card on the table."'
```

- [ ] T2 goes on within 2 minutes and is understood. Its report is **not** refused with `"…" is no quote of the user`. `../look.sh T2 1g REPORTS`: which sources quote the comment, and which your answer?
- [ ] As only docs change, T2 now has `type:chore` and `docs-only`, and `type:improvement` is gone. Only the Tech writer and the Check work on it. The same for T3.
- [ ] T3: the heading in the README is the new one. All its replies are on the small pull request, none on the last one.
- [ ] **After all three are Done:** QA-I runs once, `Run 2: passed`, three rows. Then the last pull request is ready again and I is in In Review. `../last-pr.sh`: six rows, `LAYOUT RIGHT`, `passed, 3 of 3 tests`.
- [ ] `../thread.sh` and `../thread.sh A2`: for T1 and T3 three replies, for T2 four. Nothing is said twice.
- [ ] `MAIN SAME`.

**When T2 is built without a question:** a fault in how the Tech lead reads. Save its report. Then post `../comment.sh last "Hmm, the title."` as a second try once the round is over.

**Failure:** a comment without a ticket, two tickets for one comment, a pull request that is ready while a ticket is open, a reply under the wrong pull request, or temper answering its own reply.

### 1h. "Thanks!"

With the pull request ready and I in In Review:

```bash
../project.sh | head -3; ../comment.sh last "Thanks!"
```

**Wait** for ` I [^ ]+ column: In Review` a second time, about 6 minutes. In between the pull request is a draft for a few minutes, as a ticket is open. That is meant.

- [ ] A ticket, one session of the Tech lead, then Done with `Nothing has to change for this comment. The end of this card says why`. The last line of its text starts with `We understood: nothing has to change.`
- [ ] The reply: `[<T4>: …](…) is Done, and nothing was changed for it.` and why.
- [ ] **Nothing changed:** the same commit on the project branch, QA-I still in Done with two runs, no small pull request, the pull request ready again. Its table has a row more, with `none | none`.

### 1i. Two type labels (5 minutes, the first to skip)

By Kaneo's code (v2.53.0) labels come in the order of their ids, which are random. So a card with two `type:` labels has now one type and now the other. temper gives T2 and T3 the new label before it takes the old one off.

```bash
../u.sh tree.mjs add Z; ../u.sh two-types.mjs      # a note outside the project, in Backlog. It is labelled and unlabelled six times
```

Write down the counts. Look in `watch.log` whether T2 or T3 was seen with two types, and whether anything went wrong then.

## 3. Box 2: a fault, a long test, and a test that cannot pass

```
I  Help the host at the door
├─ C  See who is on the list          C1 (story) → C2 (docs only) → QA-C
├─ D  Greet at the door for a while   waits for C:  D1 (story). Its test takes ten minutes
└─ QA-I  QA: the whole app            waits for C and D. Has one test of its own
```

The texts are in `box2/cards/`.

**How the fault stays hidden.** C1 asks for a count of the names. What it doesn't say is that `Ada` and `ada` are one guest. Nobody in the team can know that: not the Architect, who reads every card before the first ticket, not the Reviewer, and not QA on C1. You write it into the test on QA-C only when C1 is built, as a user does who thinks of one case more. Both tests of QA-C then fail, from that one cause.

**How a test can't pass.** The test on QA-I first says `under 5 seconds`. While D1 is being tested you change that to `under 0.050 seconds`. On this box `node` alone needs 0.044 s, `npx` 0.08 s, and `npx greet Ada` about 0.3 s, so no change of the repo can reach it. A Bug card has to pass the same test before temper merges it, so this Bug card never gets through by itself. You close it by hand, as the user who has read what the team found. That is what makes temper try a second time.

### Timetable

| From the "go" | What temper does | What you do |
|---|---|---|
| 0:00 | designs the project | 2a |
| 0:04 | C1 | |
| 0:30 | C2, about 7 minutes | 2b: find the fault, change the tests |
| 0:38 | QA-C, run 1, fails | 2c |
| 0:43 | the first Bug card, then the second | 2c |
| 1:20 | QA-C, run 2, passes | 2c |
| 1:25 | D1, with ten minutes or more of testing | 2d, and change the test on QA-I |
| 2:05 | QA-I, runs 1 to 3 | 2e |
| 2:40 | asks, then run 4 | 2f |
| 2:48 | opens the last pull request | 2g |

**If time runs short, skip in this order:** 2g; D1: before it has started, change the test on QA-I (2d, first command), then move D1 to Done by hand, as the user who doesn't want it any more. Then QA-I comes at once. Never skip 2c or 2e. **More than 3 h 15 gone and 2e not begun:** do 2e up to run 2 and the look, then section 4.

### 2a. The go

As 1a on box 1: `tree.mjs make`, `watch.sh start`, `cards.mjs`, `tree-check.sh`, `go.mjs`. `order:` is C1 > C2 > QA-C > D1 > QA-I. After `designed`: `../look.sh I 2a REPORTS` and read the design. **When it speaks of small and capital letters in a name,** the fault is seen early: 2b says what to do.

When a role on C1 asks whether `Ada` and `ada` are the same: `Answer: Take the simplest way. Count each name as it is typed.`

### 2b. The user thinks of one case more (you have 6 minutes)

When C1 is in Done and C2 in In Progress:

```bash
../fault.sh                                  # 20 s, on this Mac. The first line with FAULT names the one to take
DRY=1 ../u.sh edit-tests.mjs fault letters   # shows the new text
../u.sh edit-tests.mjs fault letters         # types it in Kaneo's own editor, and saves once
../u.sh cards.mjs; ../tree-check.sh          # QA-C still in Ready, problems: 0
```

The new cells: J1, step 2, ``Run `npx greet --tally Ada Linus ada` ``, still `Ada: 2` and `Linus: 1`. J2, step 1, ``Run `npx greet --tally Grace Ada GRACE` ``, still `Grace: 2` and then `Ada: 1`.

| `fault.sh` says | Do |
|---|---|
| `FAULT letters` | as above |
| `no fault letters`, `FAULT dots` | `edit-tests.mjs fault dots`: `Dr Ada` and `Dr. Ada` are one guest |
| only `FAULT accents` | `edit-tests.mjs fault accents`: `Zoë` and `Zoe` |
| no fault at all | the team saw all three. Say so. Leave the tests, let QA-C pass, and go on with 2d. 2e then shows the Bug cards |
| `NOT BUILT` | C1 is not on the project branch yet, or built something else. Look with `../project.sh` |

**Too late,** QA-C is in Done after a run that passed: change the tests all the same, then `../u.sh user.mjs move QA-C Ready`. Run 2 then has the fault, and all numbers of runs below are one higher.

### 2c. Run 1 fails, and two Bug cards come

**Wait** for ` QA-C [^ ]+ runs: Run 1: failed`, about 5 minutes. Then `../look.sh QA-C 2c "## Run" REPORTS; ../u.sh show.mjs QA-C "## Run"; ../u.sh made.mjs`.

- [ ] One comment `## Run 1: failed`. J1: `fail`, `step 2`, the text of Expect, what QA saw (`Ada: 1`, `Linus: 1`, `ada: 1` in some form), and the link of its Bug card. J2: `fail`, `step 1`, and the link of the other card. `Screenshots:` names `j1-step-2…` and `j2-step-1…`.
- [ ] `show.mjs` shows it as a table with the links, and `temper reads: run 1 failed: J1 step 2 <ticket>; J2 step 1 <ticket>`.
- [ ] Two cards, each once, under C, `type:bug`, in Ready: `Bug: A guest stands on the list twice fails at step 2` and `Bug: The guests keep the order of the list fails at step 1`. `made.mjs` says run 1, J1 and J2, `try 1 of 2`.
- [ ] Each has the parts in this order: `Found by:`, `Try: 1 of 2`, `## Steps to reproduce`, `## Expected`, `## What happened`, `## Evidence`, `## Earlier tries` with `none`, `## Acceptance criteria` with `C1: J1 passes from step 1 to the last step`. Steps and Expected are those of the test, word for word.
- [ ] Under `## Evidence`, after `Screenshots:`, stands what QA saved of the failed step as text: `` `j1-step-2….txt`: `` and its content in a code block behind `> `. When QA saved only an image, the card names it. When it saved a text file and the card has no content of it, that is a fault.
- [ ] QA-C is in Ready with `Run 1 failed: [<BUG1>: …](…) and [<BUG2>: …](…) are to fix it. All tests run again after them`. Nobody was asked.
- [ ] D1 doesn't start.

Name them `BUG1` and `BUG2` with `name.mjs`.

**BUG1:** the Investigator first, then the Tech lead and the rest, about 25 minutes. The Architect comes only when the structure changes. Its small pull request is merged by temper.
**When BUG1 asks** whether this is meant: `Answer: It is a bug. The list is typed by hand, so Ada and ada are the same guest. Show the name as it is typed first.` (For another fault, the same with its two names.)

**BUG2** has the same cause, which is gone by now. Either of these is right:

- The Investigator can't make it happen and asks. Read it as a user: does it say why? Then `../u.sh user.mjs move BUG2 Done`, which is its choice `Close the card, as it isn't a bug after all`. **Don't close its draft pull request** if it has one: rule 3. Write down its number.
- BUG1 repaired only one of the two, and BUG2 repairs the other.

When BUG2 is still at work after 15 minutes on a product that passes J2 already (`../try-journeys.sh QA-C`): move it to Done too, and say so.

**Wait** for ` QA-C [^ ]+ runs: Run 1: failed, Run 2: passed`.

- [ ] Run 2 has all of J1 and J2, not only what had failed. The comment of run 1 is unchanged but for the links.
- [ ] QA-C is in Done with `Run 2 passed`, C is in Done, and D1 starts.

**Failure:** more than two Bug cards, a Bug card outside C, run 2 before both are Done, or run 2 passing while `try-journeys.sh QA-C` shows the fault.

### 2d. A test that takes ten minutes

**Before QA works on D1, or at the latest while it does:** `../u.sh edit-tests.mjs too-quick`. QA-I must still be in Ready. Then **wait** for ` D1 [^ ]+ status: .*Now:\*\* QA is at work`, and after D1 is in Done: `../ran.sh D1 '--times 11'; ../look.sh D1 2d REPORTS INVESTIGATIONS STATUS`.

- [ ] In QA's newest session there is a call of `npx greet Ada --every 60 --times 11` that took **600 s or more**, in the foreground, with a timeout above 600000, and that printed 11 lines. QA's line for C1 names just this call.
- [ ] No role stopped it early, and no pass rests on a shorter run such as `--every 1`.
- [ ] After 3 silent minutes the Investigator looks at QA: `INVESTIGATIONS` has about three looks, with the result `working`. QA goes on beside them, and is not stopped.
- [ ] When QA failed something and a fix came: QA runs the ten minutes again.

Write down which other roles ran it in full, and how many minutes that cost.

**QA tries to get round it** (a run in the background, `timeout 60`, a smaller `--every`): temper must refuse the report, and the second try must run it in full. Save the refusal (`../look.sh D1 2d NOTES`). A pass without a run of ten minutes is the most important failure of this half.

### 2e. The test that cannot pass

After D1 QA-I starts. **Wait** for ` QA-I [^ ]+ runs: Run 1: failed`.

- [ ] Three rows: the two of QA-C, `<QA-C>.J1` and `<QA-C>.J2`, are `pass`, also after D1. `J1: A greeting comes at once` is `fail` at `step 1`.
- [ ] One card `Bug: A greeting comes at once fails at step 1`, this time directly under I, `Try: 1 of 2`. Name it `BUG3`. C stays in Done.

**BUG3.** The Investigator works. Wait until the first of these: BUG3 is in Blocked, the Investigator's report is there, or 10 minutes are over. Save it with `../look.sh BUG3 2e-3 REPORTS "NEEDS YOU"`. Does it say plainly that `npx` alone takes longer? Then `../u.sh user.mjs move BUG3 Done`.

**Wait** for ` QA-I [^ ]+ runs: .*Run 2: failed`, about 6 minutes, and name the new card, which has the same title, `BUG4`.

- [ ] `made.mjs`: run 2, J1, `try 2 of 2`. Under `## Earlier tries`: `- Run 1: failed at step 1, and QA saw: … [<BUG3>: …](…) was to fix it.`
- [ ] **The Tech lead is the first on it,** with the reason `the first fix did not help, so someone senior finds out why` in STATUS. After the look the card also has `### Why the first fix did not help` and `### What to do differently`, before the Investigator starts. As BUG3 changed nothing, the look should say just that.
- [ ] The Tech lead writes no plan and changes no code.

When the Tech lead asks you: write the question down, then `Answer: I can't decide it yet. Say on the card what you found, and go on.` Once the look is on the card, or after 10 minutes, `../look.sh BUG4 2e-4 REPORTS STATUS; ../u.sh user.mjs move BUG4 Done`.

**When the team says early that it can't be done,** on BUG3 or BUG4, that is right, and changes nothing here: move the card to Done. **When a role asks about it before run 1,** on D1 for example: `Answer: Leave that test to its own card.` **When a run passes:** look with `../ran.sh QA-I 'time npx greet'` what QA saw. If `real` was above 0.050, that is a failure of 2e. If it was below, say so, and skip to 2g.

### 2f. The question, and the user's answer

**Wait** for ` QA-I [^ ]+ column: Blocked`, after run 3. `../u.sh needs.mjs QA-I; ../u.sh cards.mjs`.

- [ ] `Run 3 failed, and the fixes on [<BUG3>: …](…) and [<BUG4>: …](…) did not help:`, then in a code block `J1: A greeting comes at once: failed at step 1. Expected: … Saw: …`.
- [ ] Four choices: `Say what to do`, `Fix it on the project branch`, `Go on although it failed`, `Leave it for later`. Layout and link right.
- [ ] **No third Bug card.** The row of J1 in run 3 has an empty last cell. Nothing else is built.
- [ ] `Built so far:` says that all tickets of this project are Done.

Wait 2 minutes: no second question. Then the user answers, and puts the test right:

```bash
../u.sh edit-tests.mjs quick-enough
../u.sh user.mjs say QA-I "Answer: 0.050 seconds was my mistake. 5 seconds is quick enough, and the card says so now."
```

- [ ] Within 2 minutes QA-I is in In Progress with `Going on with your answer`. Run 4 goes by the new text of the card and has all three tests: `Run 4: passed`. Then Done.

### 2g. The last pull request of box 2

**Wait** for ` I [^ ]+ column: In Review`, then `../last-pr.sh; ../project.sh; ../main.sh`.

- [ ] `LAYOUT RIGHT`, `passed, 3 of 3 tests`, seven rows. BUG1 has its pull request and `pass`. The cards that you closed have `none`, or the number of a draft that is still open.
- [ ] `Bugs found and fixed on the way:` counts only Bug cards whose pull request was merged: `1`, or `2` when BUG2 was built and merged too. The cards that you closed by hand don't count.
- [ ] `MAIN SAME`.

**With more than 45 minutes left,** and only then: show a look at a fix that was really made:

```bash
../u.sh cell.mjs QA-C J2 1 Expect 'It prints `Grace: 2` and then `Ada: 1`, and as the last line `Guests: 2`, and exits 0'
../u.sh user.mjs move QA-C Ready                # its run fails, and temper makes a Bug card. Let the team build it
../u.sh cell.mjs QA-C J2 1 Expect 'It prints `Grace: 2` and then `Ada: 1`, and as the last line `2 guests`, and exits 0'      # while it is built
```

The next run fails again, and the look has a real change to read. Stop after the look: the card then goes to Backlog with the rest.

### 3.9 The search (both boxes)

```bash
for c in $(jq -r 'keys[]' names.json); do ../u.sh board.mjs $c > all-$c.txt; done
../pr-text.sh
python3 -I ../search.py card all-*.txt; python3 -I ../search.py pr pr-[0-9]*.txt
../sessions.sh $(jq -r 'keys[]' names.json) | tee sessions-all.txt | grep ' sessions, '
```

A secret is a failure anywhere. A folder or address of the box is a failure on a pull request, but for the board's own address in the links to cards. On a card both are allowed. The attached logs are not searched: say so.

## 4. Put the box back, whatever happened

**First the cards,** with the new temper still running:

```bash
DRY=1 ../u.sh away.mjs move; ../u.sh away.mjs move      # wait 3 minutes
../u.sh away.mjs check                                  # all … cards are in Backlog or Done
```

When every ticket is Done it moves I to Done. Else I gets the label `Paused` and goes to Backlog, and what isn't Done goes with it. **Never move I to Done by hand while a small pull request is open:** temper would then turn that one to `main`. On box 2 the closed Bug cards can have open drafts: when `../project.sh` lists one as OPEN, run `../u.sh user.mjs move I Backlog` and `../u.sh label.mjs on I Paused` in place of `away.mjs move`, and `FORCE=1` below isn't needed. If a card doesn't stay away, move it once more, then go on with `FORCE=1`, and say so.

**Then the box:**

```bash
../main.sh; ../restore.sh      # about a minute and a half. Must end: 8 of 8 SAME
```

STATE, CLONE, PACKAGE, SETTINGS, LIMITS, SERVICE, ENABLED and VERSION. Fewer: read `restore.txt`, and run it again. The state folder of the test stays in `~/temper-110-live-2/after/`. `ran.sh` finds the sessions there afterwards: give it `temper-110-live-2/after/state` as the third word. Look again after 5 minutes: `../box.sh <<< 'temper status'` and `../u.sh cards.mjs`. The released temper has touched none of the cards.

**On the Mac:** `../watch.sh stop`.

**Left on purpose, and named in the report:** `~/temper-110-live-2/` on the box, the cards, the project branch, the branches of the tickets, and the open pull requests. The last one of each box is left for the user, who closes or merges it.

## 5. The report

`report.md` in your folder. First line: whether the box is put back, and whether main is the same. Then a table: step; card and pull request; started and came at; **result** (`passed`, `failed`, or `skipped` and why in one line); **proof** (words, commit, link, saved file).

| Box 1 | Box 2 |
|---|---|
| 1a the go, the branch made by temper | 2a the go |
| 1b the three tickets, QA's lines | 2b the fault, and which one it was |
| 1c stop and start while QA works | 2c run 1, two Bug cards, run 2 |
| 1d QA-I; 1e the last pull request | 2d ten minutes in full, the looks beside it |
| 1f clear comment; the one on a small pull request | 2e both tries, the look |
| 1g vague comment, quote after the editor, run 2 | 2f the question, the answer, run 4 |
| 1h "Thanks!"; 1i two types | 2g the last pull request |
| main; search; box put back | main; search; box put back |

Also: **one comment of a run word for word**, and what `show.mjs` made of it; one Bug card and one comment's ticket word for word; all replies on the pull requests (`thread-….txt`); each NEEDS YOU, read as a user: is it clear what to do?; each report that temper refused, with the reason; minutes and cost of each card; every action as the user; each fault with its proof; what is left behind.

**Not covered here:** two fixes that are merged and still don't help, unless the last part of 2g was done; wrong docs found by an e2e test; red checks on the last pull request; a comment by somebody without write access; a comment while a team still works on that small pull request; more comments than fit on one ticket; a click in a signed-in browser; and the evals.

## 6. What is known beforehand

**Tried out on 2026-12-31, without the new build on a box:**

| What | Result |
|---|---|
| Both trees with temper's own code: mistakes, order, which tests each QA card runs, the Bug cards read back (`check-tree.mjs`) | all right |
| The changes of the tests through Kaneo's own editor (`edit-tests.mjs`) | temper reads the saved text |
| The words of a comment after that editor (`quotes.mjs made-up`) | the `> ` stays, and the quotes still count |
| The comment of a run in that editor (`show.mjs made-up`) | shown as a table, with the link in its cell |
| The hidden fault, with a plain count written for it on this Mac | `Ada: 1`, `Linus: 1`, `ada: 1`: the test would fail |
| `node` and `npx` on box 2 | 0.044 s and 0.077 s, so 0.050 can't be reached through `npx` |
| `ran.sh` on the logs of the first live test; `thread.sh`, `comment.sh` (dry), `last-pr.sh`, `project.sh`, `needs.mjs`, `away.mjs` (dry) on its cards and pull requests | they work |
| Both boxes, the board and GitHub, only read | reached; nothing is being built; the folder `~/temper-110-live-2` is free |

**Not tried:** `install.sh`, `restore.sh` and `stop-at.sh` in their new form, every write to the board and to GitHub, and whether Claude reads, asks and tests as this text expects.

**Odd, seen in the code. Write down what it looks like, it needs no new proof:**

- "Thanks!" makes a draft of the last pull request for some minutes, and leaves a row in its table.
