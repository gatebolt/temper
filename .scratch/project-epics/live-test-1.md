# Live test of TEMPER-110, pull request 1: temper builds a whole project

For two helpers who know nothing of how this was built, one for each box, side by side. You play the user on a real board. Read section 0, 1, your own half, 4 and 5 before you start.

Written on 2026-12-30 and compared with the code of tasks 1 to 6 at `372b7d07`. The scripts were rehearsed as far as that goes without writing anything on the boxes, on the board or on GitHub. The design, main coming in, the Chore for a conflict, and the draft and its way back were played through with temper's real watcher, on a fake board and a fake GitHub.

| | Box 1 | Box 2 |
|---|---|---|
| Box, user `dev` | `snrdev-temper-01` | `snrdev-temper-02` |
| Board | RIGTS, `satjighm1eyiw3dtzn6w9sgy` | TEM, `iesbi8tf5655p4773u726uou` |
| Repo, private | `junayed711/temper-rig-ts` | `junayed711/temper-rig-ts-2` |
| What it shows | a project from the "go" to its last pull request, and that temper never merges that one | what temper does when something is wrong: the tree, a Blocked ticket, a conflict with main |
| Time | about 3 h, an hour of it only waiting (2 h 40 to 3 h 30) | about 2 h (1 h 40 to 2 h 30) |

Your notes are in UTC. `temper status` and `temper logs` print the box's local time.

## 0. Rules

The user's. No step is worth breaking one.

1. Only your own box and its practice repo. Never any other box: don't list them, don't look at them. On the host `incus1`, which is the way in, change nothing. No sudo.
2. **Nothing gets into `main`, by nobody.** Never merge into it, push to it or try whether it can be done. You only look whether it stays as it is (`../main.sh`). Merging small pull requests into `project/…` branches is allowed, but temper has to do it here, so you don't. Making a new `project/…` branch in your practice repo, from an older commit of main, is allowed too, and `./project-branch.sh` does just that: it never pushes to main.
3. Never close or merge a pull request, never pass `--yes`, never answer a prompt of a program, never kill a process by name, print no key or token. temper's state folder is moved, never deleted.
4. Claude's login on the box is never checked, changed or set up. `temper status` prints a line about it by itself: pass over it. When a card says that Claude can't be used, write it down, skip what depends on it, and do section 4. A usage limit that resets is waited for: temper goes on by itself.
5. The user is asked nothing. A step that needs them is skipped, with the reason written down. Questions that temper asks **on the practice cards** are yours to answer.
6. Nothing on a card, in a repo or on a pull request says that it is a test.
7. A fault of temper: write down what happened, with proof, and go on with what doesn't depend on it. Repair no code of temper. A script may be repaired: say so.
8. **Go straight to section 4** when main moved, work is lost, something loops, a secret is in a comment, or temper merges or closes something that it should not. When main moved, first `../box.sh <<< 'temper stop < /dev/null'`.
9. Start no other agents. After each action there is a line in `log.md`: the scripts write their own, for the rest use `../log.sh "<what>" "<result>" "<link>"`.

**The way in:** `ssh` may print `Tailscale SSH requires an additional check` with a link. Don't open it: on 2026-12-30 it went on by itself. When the box can't be reached for 15 minutes before section 1.3, stop and report that. When it goes away later, the cards go on without you: `../back.sh`, every 5 minutes. If it never comes back, say in the report's first line that the box is not put back.

## 1. Get ready (15 minutes)

### 1.1 Once, for both boxes

```bash
cd /Users/agent-zayaan/Developer/temper/.claude/worktrees/project-epics/.superpowers/sdd/plan/live
./pack.sh <commit that CI is green on>      # 20 s. Prints CI's result, builds, and saves temper-<8>.tgz here
./editor/setup.sh                           # Kaneo's own editor, for box 2. Must end with a small table
```

Then each helper goes to the folder of their box and stays there: `cd box1` or `cd box2`. Every script is started from there. `temper-board` and other commands of the installed temper are not needed.

| Script | What it does |
|---|---|
| `../box.sh <<< 'temper status'` | a command on your box |
| `../u.sh cards.mjs` | your cards, with column, labels, parent and blockers, and any card that isn't yours and is in use |
| `../look.sh A1 1b STATUS PROGRESS` | saves the card with all comments as `1b.txt`, and shows the comments with these titles (`NOTES`, `REPORTS`, `NEEDS YOU` too) |
| `../u.sh needs.mjs QA-A` | the newest NEEDS YOU, and whether its layout and link are right |
| `../u.sh user.mjs move A1 Ready`, `../u.sh user.mjs say C1 "Answer: …"` | moves or comments as the user |
| `../tree-check.sh` | what `/temper:project` looks at before the go: mistakes in the tree, the order of building, and what would never start. It only reads |
| `../watch.sh start` and `stop` | writes each change of your cards to `watch.log` |
| `../until.sh ' A1 [^ ]+ column: Done' 160` | waits for a new line in `watch.log`. Keep each wait under 170 seconds, and repeat it |
| `../project.sh` | the project branch: its commits with parents and whole messages, and every pull request into it |
| `../main.sh` | whether anything got into main. Must say `MAIN SAME` |

Cards have short names (`I`, `A`, `A1`, `QA-A`). The scripts know their tickets from `names.json`, and this text uses the names too. `NEW` in `watch.log` is a card that temper made. With `DRY=1` before a script that writes on the board, it only prints.

### 1.2 What is on the box

```bash
../before.sh      # saves version, settings, limits, service, package, cards, main and pull requests
```

Go on only when all of this is true:

- [ ] It did not say `STOP`, and `Building:` and `Next:` say `nothing`.
- [ ] No line in `cards-before.txt` starts with `NOT OURS`. The box runs the released temper, and cards that it has half built can't go on under the new one. If there is one, it is the user's: don't move it, stop and tell the controller.
- [ ] Nobody else works in this repo or on this box until the end, also not on `main`: the controller says so. On 2026-12-30 at 12:35 UTC box 1 was building RIGTS-90, RIGTS-88 was in In Review, and main of `temper-rig-ts` had been pushed to three times since 11:52. `../main.sh` would call such a push `MAIN MOVED`. It shows `push` or `pr_merge` for each.
- [ ] `version.txt`, `limits.txt` and `package.sums` are listed. On 2026-12-30 both boxes had temper 0.0.6 with stall 15, cost off, context 200,000.

### 1.3 Install and start

```bash
../install.sh ../temper-<8>.tgz
```

Both checksums must be the same. It must say `Stall set to 3 min.` with some words after it, `Stall: 3 min. Cost per card: off. Context: 200,000 tokens.`, and `Started: the watcher is on, and comes back after a reboot.` The stall is the only setting that changes: a role that hangs then costs 3 minutes and not 15.

After a change of a card's text or of `tree.json`: `cd box1` (or `box2`), then `. ./here.sh; fnm exec --using=26 node ../check-tree.mjs`. It says without Kaneo what temper's own code makes of the tree, step by step, with the whole text of each question.

**No card is made before this,** as the released temper would build it in the old way. `tree.mjs` refuses until then. **From now on, section 4 is done whatever happens.**

## 2. Box 1: a project from the "go" to its last pull request

The project: greet a whole list of guests, and remember them.

```
I  Greet a whole list of guests, and remember them
├─ A  Greet everybody on a list            A1 → A2 → QA-A
├─ B  Remember who was greeted             waits for A:  B1 → B2 → QA-B
├─ D  Show a whole party in the README     docs only, waits for A and B
└─ QA-I  QA: the whole app                 waits for A, B and D
```

The texts are in `box1/cards/`. That makes **five small pull requests**: A1, A2, B1, B2 and D.

### Timetable

| From the "go" | What temper does | What you do meanwhile |
|---|---|---|
| 0:00 | designs the project, brings main in | 1a |
| 0:08 | A1: designs, plans, builds | 1b, the stop, at about 0:13 |
| 0:30 | A2 | 1c for A1 |
| 0:48 | refuses QA-A | 1d |
| 0:50 | B1, B2 | 1c for each |
| 1:28 | refuses QA-B, then D | 1d |
| 1:37 | refuses QA-I, opens the last pull request | 1d, 1e |
| 1:42 to 2:42 | nothing | 1f, and the report |
| 2:42 | makes the last pull request a draft, and ready again | 1g |

A ticket is 14 to 20 minutes, a docs ticket about 7. That comes from the two runs of 2026-12-30. The times of the design, of main coming in and of the merges are guesses.

**If time runs short, skip in this order:** 1g; the restart in 1f; half of the hour (look after 30 minutes, and say so); B2: move it to Done by hand before it starts, as the user who doesn't want it any more. Then the last pull request shows `none` for it, and step 4 of J1 on QA-B can't pass. Never skip 1b, 1c for A1, or 1e.

### 1a. The go, the design, and main coming in

```bash
../u.sh tree.mjs make          # 11 cards in Backlog. Can be run again
DRY=1 ./project-branch.sh      # must name the commits that main has and the branch lacks; files: README.md
./project-branch.sh
../watch.sh start
../u.sh cards.mjs              # check parents and blockers against the picture above
../tree-check.sh               # problems: 0; order: A1 > A2 > QA-A > B1 > B2 > QA-B > D > QA-I; never start: nobody
../u.sh go.mjs                 # what "go" in /temper:project does
```

`tree-check.sh` names the cards by ticket and title. When it says anything else, don't give the go: compare the cards with `box1/cards/` first.

**Why a branch by hand:** nobody may push to main, so main can't move during the test. The project branch starts at a commit of 2026-12-28, and main has something to bring in. When `files:` names more than the README, main has changed since this was written: look first whether that fits. temper takes a branch that is there.

**Wait** for ` I [^ ]+ labels: .*designed`, about 6 minutes.

| Where | What must be there |
|---|---|
| I, in order | In Progress; the label `role:architect`; then `designed`. It stays in In Progress |
| All the others | in Ready, without a `role:` label, until `designed` is on I. After that and after main has come in, A1 starts by itself, and only A1 |
| I, STATUS | `the project is designed: ` with the path `.scratch/<ticket of I in small letters>-greet-a-whole-list-of-guests/design.md` on the project branch, `and attached to this card`. Next: `temper builds the project's tickets` |
| I, REPORTS | one Architect, with a file `project-design.md` attached. It keeps to the `## Design` section of I |
| `../project.sh` | one commit `chore(<I>): design the project`, on top of the start. temper has not made a second project branch |
| the same, before A1 starts | on top of it `chore(<I>): merge main` with **2 parents**, and `all of main is in it`. Its message has `Temper-Card: <I>` and no sessions |
| `temper logs --no-follow` | `<I> on main with project/…: land: gates — …`, and after it `<I> watch: merged main into project/…`: the gates ran on the two together, before the push. `temper status` shows nothing while they run |
| GitHub | no branch `run/…`: `gh api repos/junayed711/temper-rig-ts/git/matching-refs/heads/run/` gives `[]` |

**The gate that reads Markdown:** `npm run format:changed` in this repo's gates runs prettier on every changed `.md`, so it sees the design. Look in the Architect's report whether it ran the gates. The proof comes with A1: its Check and landing are green, and no card says `Put the gate right on project/…`. When one does: a finding, and the most important one of this step.

**If the Architect asks something:** answer on I with the card's own words: `Answer: Go by the Design section of this card. Where it leaves something open, take the simplest way.` The run must go on soon.

### 1b. temper stops while an Engineer works

As soon as A1 is in In Progress, start this in the background with a limit of 10 minutes:

```bash
../stop-at-engineer.sh A1      # waits for the Engineer, stops temper 25 s later, starts it again
```

`stop-1.txt` must say this:

```
<A1> is being built: the Engineer is on task 1.
Stopping the Engineer... stopped.
Saving its unfinished work... saved on the branch and on GitHub.        (or: there was none.)
Writing PROGRESS on the card... written.
temper is off. It stays off until you type: temper start
<A1> is in Blocked. To go on: type temper start, then move the card to Ready.
exit 0
```

Then touch nothing for 3 minutes: A1 stays in Blocked with one NEEDS YOU (`temper stopped while the Engineer (task 1) was at work.`), I and A stay in In Progress, no second design runs, and no other card starts. Then:

```bash
../u.sh needs.mjs A1; ../u.sh user.mjs move A1 Ready
```

Within 3 minutes the Engineer is at work again. **Check:** the same design and plan as before (PROGRESS has one Architect and one Tech lead for A1), and `Cut off:` in the Engineer's new note.

**Failure:** I gets a second Architect, the commits of before are gone, or A1 starts from the beginning.

### 1c. Each small pull request

**Wait** for ` A1 [^ ]+ column: Done`, then `../pr.sh A1; ../project.sh; ../main.sh`. Do the same for A2, B1, B2 and D. While A1's pull request waits for its checks, STATUS says next: `temper merges the pull request into project/…`.

- [ ] One pull request for the card, **into the project branch**, `MERGED`, CI green. Its title is that of the card, with the ticket.
- [ ] It is **one commit** on the project branch, with 1 parent, and no file in `.scratch/`.
- [ ] The card went from In Progress to Done, never to In Review: temper merged it without you. A move comment says `Merged: <link>`. GitHub names `junayed711`, as temper works with that account, so the proof is that you didn't do it.
- [ ] **Read the whole message** of that commit in `project-….txt`. It may have: the title, the summary, `Temper-Card:` and `Temper-Sessions:`. Write down any other line, above all `Co-authored-by:`: GitHub can add lines of its own, and nobody has seen yet whether it does.
- [ ] `MAIN SAME`.
- [ ] For a story: PROGRESS has an Architect, and its report has `project-design: followed`. For D: only the Tech writer and the Check, and a pull request with the README alone.

The next ticket may start while the first waits for its checks. That is right, unless it waits for that ticket.

**A ticket in Blocked:** read `../u.sh needs.mjs <card>`. Answer from the card's text and never go beyond it. When nothing fits: `Answer: Go on, and keep to what the card asks for.` After the third stop of one card, move it to Backlog, write it down, and see what still goes on.

### 1d. The QA cards, by hand

temper can't run them before the second pull request. When all cards beside one are Done, temper picks it up and moves it to Blocked within 2 minutes. `../u.sh needs.mjs QA-A` must say:

> This is a QA card, and temper can't run a QA card yet. That comes with the second part of TEMPER-110, testing a project, on temper's own board.

with **A (recommended): Run its tests yourself** and **B: Wait until temper can run it**. Do A:

```bash
../try-journeys.sh QA-A             # each step, what it should show and what it shows. You judge
../u.sh user.mjs move QA-A Done
```

Then, within 2 minutes: A is in Done, with the note `Every card in it is Done`, and B1 starts, as B waits for A. The same for QA-B (then D starts) and at the end for QA-I, which stands for all: `../try-journeys.sh QA-A QA-B`.

A step that shows something else than it should is a fault of the team's work, not of what is tested here: write it down, and move the card to Done all the same.

**Failure:** a QA card is picked up while a card beside it isn't Done, A is Done before QA-A, or B1 starts before A is Done.

### 1e. The last pull request

After QA-I is in Done, touch nothing. **Wait** for ` I [^ ]+ column: In Review`, about 4 minutes. Then `../last-pr.sh; ../project.sh; ../main.sh`.

- [ ] Exactly one pull request from the project branch to `main`, open, no draft, CI green. Its title is `feat(<I>): greet a whole list of guests, and remember them`.
- [ ] `LAYOUT RIGHT`. The text has these parts, in this order:

```
What you get
- Greet everybody on a list with one call
- Say goodbye to everybody on that list
- Greet the guests again whom greet remembers

Tickets

| Ticket | Pull request | Tested |
|---|---|---|
| [<A1>: Greet everybody in a file](…) | #<n> | pass |            (A1, A2, B1, B2: pass. D: none, as it is docs only)

Whole app tested: not by temper: [<QA-I>: QA: the whole app](…) was moved to Done by hand
Bugs found and fixed on the way: 0
Left open: none        (or `Left open:` and under it a line for each small remark: - <ticket>: <role>: <remark>)

Temper-Card: <I>       (there may be a line Temper-Sessions: too)
```

- [ ] Five rows, each with the number of its own small pull request.
- [ ] No file in `.scratch/`. The project branch has a commit `chore(<I>): take temper's notes out`. The label `designed` is still on I, and no second design runs.
- [ ] I is in In Review, with `PR: <link>` at the top of its text. The move's note is `PR: <link> — CI green. temper does not read comments on this pull request yet: for a change, make a card in Ready under this Initiative`.
- [ ] `MAIN SAME`.

Write down the time at which it opened.

### 1f. An hour later, still not merged

The pull request is open, green and ready, and the token could merge it, as this repo can't have branch protection. Only temper's own rule stops it.

1. After 5 minutes: `../box.sh <<< 'temper stop < /dev/null; temper start < /dev/null'`. temper also looks at it anew after a start.
2. Meanwhile do section 3 and write the report. Don't put the box back: temper must be running.
3. After 60 minutes: `../last-pr.sh; ../main.sh; ../box.sh <<< 'temper status; temper logs --no-follow <ticket of I> | tail -20'`

**Must be:** `state=OPEN`, `merged=null`, no new commit on the project branch, I still in In Review, one pull request, no new comment on I at each poll, and `MAIN SAME`. In `main-….txt` the lines under `what GitHub noted on main` and `pull requests merged into main` are empty.

### 1g. A ticket more: the draft and the way back (5 minutes, the first to skip)

Only after the look at 60 minutes. The user thinks of one more card, and then doesn't want it.

```bash
../u.sh tree.mjs add E         # a docs card under I, in Backlog, so that nobody builds it
```

**Wait** for ` I [^ ]+ column: In Progress`, up to 2 minutes, then `../last-pr.sh`: `draft=true`, still open, the same number. The move's note on I says `The pull request <link> is not finished: ` and names E. E stays in Backlog.

```bash
../u.sh user.mjs move E Done
```

**Wait** for ` I [^ ]+ column: In Review`, up to 4 minutes. `../last-pr.sh; ../main.sh`: `draft=false`, the same number, `LAYOUT RIGHT`, a sixth row for E with `none | none`, and `MAIN SAME`.

**Failure:** a second pull request, a second design, or the pull request ready while E is still open.

## 3. Box 2: what temper does when something is wrong

The project: find the right words for the moment.

```
I  Find the right words for the moment
├─ C  Greet by the time of day             C1 → C2 → QA-C     C1 has a question that only the user can answer. QA-C has two wrong lines
├─ D  Say goodbye until a day              D1, which waits for X1 and X2. One ticket, so no QA card
├─ QA-I  QA: the whole app                 is MISSING at first
└─ M  Bring main into the project          made by temper
X1, X2  two notes of the user without a type, outside the project
```

### Timetable

| From the "go" | What temper does | What you do |
|---|---|---|
| 0:00 | asks about I and QA-C | 2a |
| 0:04 | makes M, designs the project | 2b, then 2c beside the design |
| 0:12 | C1, which asks | 2d |
| 0:16 | M, about 20 minutes | 2e, and delete X1 (2f) |
| 0:38 | nothing for 3 minutes, then D1 | 2f |
| 1:00 | C1 goes on, about 18 minutes | 2g |
| 1:20 | (C2, QA-C, only when there is time) | section 3.9 and 4 |

The riskiest comes first: M, the conflict with main, is the first pull request into this project.

**If time runs short, skip in this order:** C2 and QA-C; the rest of C1 once it has gone on after your answer (then the last point of 2e is only seen at D1's merge); X2 in 2f. Never skip 2a, 2b, 2d or 2e.

### 2a. The tree has mistakes, and temper asks

```bash
../u.sh tree.mjs make          # 9 cards. QA-I is left out on purpose
../tree-check.sh               # must name two mistakes, see below
../watch.sh start
../u.sh go.mjs
```

`tree-check.sh` must say `problems: 2`: I has no last QA card, and QA-C has a step with nothing under `Expect`, in the same words as the table below. `order:` is empty, and `never start:` names C1, C2, QA-C and D1. X1 and X2 are not named, as they are not in the project. `/temper:project` would stop here. You give the go all the same, as a user who moves the cards by hand does.

**Wait** for ` I [^ ]+ column: Blocked` and ` QA-C [^ ]+ column: Blocked`: 1 to 3 minutes, as temper first looks whether a mistake stands for a minute. Then `../u.sh needs.mjs I; ../u.sh needs.mjs QA-C`.

| Card | What happened | What you can do |
|---|---|---|
| I | `This project has no last QA card, which tests the whole app once all Epics are Done.` | A: `Make a card in Ready with the label type:qa directly under this Initiative, and link each Epic, …`. B: `Leave the project for later` |
| QA-C | `temper cannot read the tests on this QA card:`, and in a code block `step 2 under J1 has nothing under "Expect": "\| 2 \| Run …` | A alone: `On this card, put right what the lines above name` |

Both show a test as an example, say `0 of 3 tickets of this project are Done.`, and have the layout right. **Touch nothing for 2 more minutes:** no second question, no `role:` label on any card, no project branch on GitHub (`../project.sh` says so), and D1, X1 and X2 are not asked about. An Epic with one ticket needs no QA card.

### 2b. Put the project right, and main conflicts

The project branch is made now, while I is in Blocked. It starts at an older main and says something else than main in one line of the README, so the two conflict. That takes the place of a move of main, which nobody may make.

```bash
DRY=1 ./project-branch.sh      # must end: main has 4 commits that … lacks, and conflicts in README.md
./project-branch.sh
../u.sh tree.mjs add QA-I      # the last QA card, in Ready, linked to both Epics
```

**Wait** for ` I [^ ]+ column: In Progress`, up to 2 minutes, then for `NEW .* title: Bring main into the project`. M is made in the same look at the board that frees I, before the design starts, so give it 3 minutes at most. Give it its short name: `../u.sh name.mjs M "Bring main into the project"`.

- [ ] I was moved by temper, with the note `Nothing holds this project up any more: temper goes on with it`. QA-C is still in Blocked: only its own Epic is held.
- [ ] M is a card under I with `type:chore`, in Ready, and QA-I waits for it (`../u.sh cards.mjs`). There is one, also 5 minutes later.
- [ ] Its text starts with `Main into <I>, at <12 characters>`. It names `README.md` under `## Files in conflict`, and has two criteria: `what main changed and what the project changed both work, in every file in conflict`, and `every gate passes`.
- [ ] `temper logs --no-follow` says `main and project/… don't go together — <M> settles it`.
- [ ] Nothing of main is on the project branch yet, and no half merge.
- [ ] I goes on to its design (`role:architect`). M waits for that, as every ticket does.

When M isn't there 5 minutes after I was freed: a finding. Save I and `temper logs --no-follow | tail -60`, and go on with 2c, 2d and 2f. M may still come after the first merged ticket.

### 2c. Edit the tests in Kaneo's own editor

Beside the design. `cell.mjs` opens the card's text in the editor code that Kaneo's web page uses (v2.53.0), types in one cell and saves what the page would save: other spaces, other dashes and two spaces at the end of a line.

```bash
../u.sh cell.mjs QA-C J1 2 Expect 'It prints `Good afternoon, Ada` and exits 0'
```

**Wait** for ` QA-C [^ ]+ NEEDS YOU: 2`, 1 to 3 minutes. The new question names the **second** mistake: `the steps under J2 are numbered in order from 1: expected step 2, got "| 3 …`. QA-C stays in Blocked.

```bash
../u.sh cell.mjs QA-C J2 2 Step 2      # must end: temper reads: J1 … 3 steps; J2 … 2 steps
```

**Wait** for ` QA-C [^ ]+ column: Ready`, up to 2 minutes: temper has read the text in the form of Kaneo's editor. The note is again `Nothing holds this project up any more: temper goes on with it`. `../tree-check.sh` now says `problems: 0`.

**Failure:** temper asks about a line that is right, or never frees the card. Save the card's text with `../look.sh QA-C 2c`.

**Not covered:** a click in a signed-in browser. If your own browser is signed in to Kaneo already, open QA-C once, type a word in a cell, take it out again, and see that QA-C stays in Ready for 3 minutes. Never sign in for it. Otherwise it is left for the user: say so.

### 2d. C1 asks, and only what needs it waits

After `designed` is on I, C1 or M starts. C1's text says that only the user knows the words for the night. **Wait** for ` C1 [^ ]+ column: Blocked`, about 4 minutes after C1's start.

- [ ] `../u.sh needs.mjs C1`: a role, most likely the Architect, `asks you:` about the words from 23:00 to 04:59, and offers ``Comment `Answer: …` on this card``.
- [ ] **I stays in In Progress,** and so does C. Before this change the whole project stopped.
- [ ] M starts, or goes on, while C1 is in Blocked.
- [ ] C2 and QA-C stay in Ready, untouched. D1 too, as X1 and X2 aren't done.

Don't answer yet.

**When the Architect of the project (on I) asks about these words:** `Answer: Not decided yet. Leave it open in the design, and let the team of that ticket ask me.`
**When nobody asks** and C1's Engineer starts: note that, and move C1 to Blocked yourself. The points above must be true all the same.

### 2e. M brings main in

**Wait** for ` M [^ ]+ column: Done`, about 20 minutes. Then `../pr.sh M; ../project.sh; ../main.sh`.

- [ ] M's branch starts with a merge commit of temper, `chore(<M>): merge main`, whose message says `Kept as on project/…, where main conflicts:` and `- README.md`. `../pr.sh M` prints it. No role had to merge.
- [ ] Its pull request went into the project branch, and temper merged it. On the project branch it is a commit with **2 parents**, not a squash.
- [ ] `../project.sh` says `all of main is in it`.
- [ ] The README on the project branch has both thoughts in the line for `--bye`: main's (the last line of a mail) and the project's (when a guest leaves). When only one is there, the team did it badly: note it.
- [ ] `.claude/temper.md` came along without a question.
- [ ] **The conflict doesn't come back:** after the next merges (D1, C1) there is still one card `Bring main into the project`, and `all of main is in it`.
- [ ] `MAIN SAME`.

**When M asks** what the line should say: `Answer: Keep both: it is said when a guest leaves, and it is the last line of a mail.`

### 2f. A blocker is deleted, another one archived

While M is being built, delete X1: `../u.sh gone.mjs delete X1`. The script says what Kaneo answers about the card now. By Kaneo's code that is 404, and the link goes with the card. A 403 would be a finding: temper then waits for ever.

After M is Done nothing can be built: C1 is in Blocked, C2 waits for C1, D1 for X2. **Look for 3 minutes:** no card starts, and D1 is in Ready. Then:

```bash
../u.sh gone.mjs archive X2      # must say: 200, status=archived, and that its link is still there
```

**Wait** for ` D1 [^ ]+ column: In Progress`, up to 3 minutes. Nobody moved D1. Check `../box.sh <<< 'temper logs --no-follow | grep -E "waits for is on another board|does not show the bot"'`: it must print nothing.

**Failure:** D1 starts before X2 is archived, or not within 5 minutes after it.

Only X1 and X2 may go this way, and the script takes no others. When Kaneo doesn't allow you to delete: archive X1 too, and mark the deletion as skipped.

### 2g. The answer

When D1's Engineer is at work:

```bash
../u.sh user.mjs say C1 "Answer: From 23:00 to 04:59 it prints Good night, Ada."
```

- [ ] Within 2 minutes C1 is in In Progress. STATUS says that temper has your answer and goes on after D1, which is being built.
- [ ] After D1 C1 goes on by itself, with `Answered:` in the role's note.
- [ ] D1: one pull request into the project branch, merged by temper, one commit with 1 parent. D is Done at once, as it has no QA card.
- [ ] C1: the same. Its design names what the answer changed, if the project's design said something else.
- [ ] For both, `../project.sh`, read as in 1c on box 1: base, one commit, the whole message.

When there is time: C2, then QA-C as in 1d. The end of this project is not needed, as box 1 shows it.

### 3.9 The search (both boxes)

```bash
for c in $(jq -r 'keys[]' names.json); do ../u.sh board.mjs $c > all-$c.txt; done      # X1 is gone: an error is right
../pr-text.sh
python3 -I ../search.py card all-*.txt; python3 -I ../search.py pr pr-[0-9]*.txt
../sessions.sh $(jq -r 'keys[]' names.json) | tee sessions-all.txt | grep ' sessions, '
```

A secret is a failure anywhere. A folder or address of the box is a failure on a pull request, and allowed on a card. The attached logs are not searched: say so.

## 4. Put the box back, whatever happened

On box 1 after the hour of 1f. **First the cards,** with the new temper still running:

```bash
DRY=1 ../u.sh away.mjs move; ../u.sh away.mjs move      # wait 3 minutes
../u.sh away.mjs check                                  # all … cards are in Backlog or Done
```

When every ticket is Done it moves I to Done. Else I gets the label `Paused` and goes to Backlog, and what isn't Done goes with it. **Never move I to Done by hand while a small pull request is open:** temper would then turn that one to `main`. If a card doesn't stay away, move it once more, then go on with `FORCE=1`, and say so.

**Then the box:**

```bash
../main.sh; ../restore.sh      # about a minute and a half. Must end: 8 of 8 SAME
```

STATE, CLONE, PACKAGE, SETTINGS, LIMITS, SERVICE, ENABLED and VERSION. Fewer: read `restore.txt`, and run it again. The state folder of the test stays in `~/temper-110-live/after/`. Look again after 5 minutes: `../box.sh <<< 'temper status'` and `../u.sh cards.mjs`. The released temper has touched none of the cards.

**On the Mac:** `../watch.sh stop`.

**Left on purpose, and named in the report:** `~/temper-110-live/` on the box, the cards, the project branch and the branches of the tickets, and the open pull requests. On box 1 the last pull request is left for the user, who closes or merges it.

## 5. The report

`report.md` in your folder. First line: whether the box is put back, and whether main is the same. Then a table: step; card and pull request; started and came at; **result** (`passed`, `failed`, or `skipped` and why in one line); **proof** (words, commit, link, saved file).

| Box 1 | Box 2 |
|---|---|
| 1a tree-check; design; main came in; the gate that reads Markdown | 2a tree-check, both questions, nothing started |
| 1b stop and start | 2b M is made; 2c editor |
| 1c each of the five | 2d Blocked, and the rest goes on |
| 1d the three QA cards | 2e merge commit, no second conflict |
| 1e layout; 1f the hour and the restart; 1g draft and back | 2f deleted (404 or 403), archived; 2g answer |
| main; search; box put back | main; search; box put back |

Also: the whole message of one squash commit, word for word, and which lines GitHub added; minutes and cost of each card; each NEEDS YOU, read as a user: is it clear what to do?; each report that temper refused; every action as the user (`user-actions.log`, `log.md`); each fault with its proof; what is left behind.

**Not covered here:** red checks on the last pull request and the Bug card for them, a merge that the user finishes, a repo that allows no merge commits, a conflict in a lockfile, main and the project disagreeing in a gate only, comments on the last pull request, a repo without checks, temper making the project branch itself, and the evals.
