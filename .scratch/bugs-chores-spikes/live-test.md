# Live test of TEMPER-129: bugs, chores and one NEEDS YOU
For two helpers who know nothing of how this was built. Each has one box, and they work side by side. You play the user on a real board. Read parts 0, 1, 4 and 5, and the part of your box, before you start.

temper is a watcher. It takes cards from a Kaneo board, and a team of Claude roles builds each one into a GitHub pull request. New here: it builds Bugs and Chores too, a Chore with the label `docs-only` is done by the Tech writer and the Check alone, and every comment that asks the user something (NEEDS YOU) has the same layout.

Written on 2026-12-30 from the code of tasks 1 to 6. The scripts passed a syntax check and their imports resolve. The GitHub ones that only read were run once. Nothing that talks to a board or a box was run.

| | Box 1 | Box 2 |
|---|---|---|
| Machine, user | `snrdev-temper-01`, `dev` | `snrdev-temper-02`, `dev` |
| Board | temper-rig / RIGTS, `satjighm1eyiw3dtzn6w9sgy` | temper-rig / TEM, `iesbi8tf5655p4773u726uou` |
| Repo | `junayed711/temper-rig-ts` | `junayed711/temper-rig-ts-2` |
| Your folder, below `.superpowers/sdd/plan/live/` | `box1/` | `box2/` |
| There from before, leave alone | the cards up to RIGTS-85, pull requests #51 to #59 | TEM-1, TEM-2, pull requests #1 and #2 |
| Your part | 2 | 3 |
| Time | 1 h 40 to 2 h 30 | 1 h 40 to 2 h 25 |

## 0. Rules
The user's. No step is worth breaking one.

1. Only your own box, board, repo and folder. The other helper is at work in the other ones. On the host `incus1`, which is the way in, change nothing. No sudo. No cost cap.
2. Claude's login and subscription on the box are never checked, changed or set up. `temper status` prints a line about the sign-in by itself: pass over it.
3. The user is asked nothing. A step that needs them is `skipped`, with the reason. Questions that temper asks **on your cards** are yours to answer.
4. Never merge or close a pull request, never push to a repo (one exception stands in part 5), never pass `--yes`, never kill a process by name, print no key or token. The state folder is moved, never deleted.
5. Nothing that you write on a card or a pull request says that it is a test. Use the texts from here.
6. A fault of temper: write down what happened, with proof, and go on with what doesn't depend on it. Repair no code. Go straight to part 4 when work is lost, something loops, a secret is in a comment, or temper merges or closes something.
7. Start no other agents. After each action, add a line with `./log.sh "<what>" "<result>" "<link>"`. The scripts log what you do as the user by themselves.
8. Your notes are in UTC. `temper status` and `temper logs` print the box's local time.
9. The limits stay as they are: 200,000 tokens of context (it must be 150,000 or more), stall 15 minutes. No step is about a full memory.

**Your folder.** Run everything from there: `cd /Users/agent-zayaan/Developer/temper/.claude/worktrees/bugs-chores-spikes/.superpowers/sdd/plan/live/box<1 or 2>`. Files that you save go there too.

| Script | What it does |
|---|---|
| `bash box.sh <<< 'temper status'` | a command on your box |
| `./u.sh card.mjs card-bug.md bug` | makes a card in Backlog with that type, and prints its number. Labels can follow the type |
| `./u.sh user.mjs move <T> Ready`, `./u.sh user.mjs say <T> "Answer: …"` | moves or comments as the user |
| `./u.sh label.mjs off <T> docs-only` | takes a label off a card (`on` puts it on) |
| `./u.sh board.mjs <T> > x.txt` | the card with every comment. `./look.sh <T> x PROGRESS`: the same, and shows only the comments with that title |
| `./u.sh needs.mjs <T>` | the newest NEEDS YOU, whether its layout is right, and whether its link leads to that card |
| `./u.sh cards.mjs` | the cards that are not in Backlog or Done, and the newest eight |
| `fnm exec --using=26 node watch.mjs <T> … > watch.log 2>&1 &` | each change of column, labels, STATUS and number of NEEDS YOU. Note its pid. To add a card: stop it by that pid and start it with `>>` |
| `./until.sh watch.log '<regex>' 160` | waits for a new line. Keep each wait under 170 seconds, and repeat it |
| `./sessions.sh <T>` | every role session of the card in order, and the cost |
| `./pr.sh <T>` | the card's pull requests: title, state, files, checks |
| `./pr-say.sh <n> "<text>"`, `./replies.sh <n>`, `./prwatch.sh <n>` | comments as the user; shows temper's replies; shows each change |

A script that failed while it made a card or a comment may have done it all the same. Look first (`cards.mjs`, `board.mjs`), then try again.

**Every NEEDS YOU of this test** is saved with `./u.sh needs.mjs <T> | tee <step>-needs.txt`. It must say `LAYOUT RIGHT` and `LINK RIGHT`. Then read it as the user: is it clear what happened, and what each choice does? `CHOICES` below means the bold titles of the choices, in order. The first one has `(recommended)`.

**Not a fault, known already:** a new card's STATUS says `next: the Architect` until its first role starts, also on a Bug and a docs-only card. Branches are called `feat/<ticket>-…` for every type. A role can be refused a report once and do it again (`try 2 of 2`).

## 1. Get ready (15 minutes)
**1.1 The way in.** `./back.sh`. No sign-in should be needed. When it asks for one (Tailscale), or the box can't be reached for 15 minutes, stop here and report that: every step is `skipped`.

**1.2 The package.** In a new clone of temper in your own scratchpad, on Node 26, at the commit that the controller names and that CI is green on: `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm pack`. Name it `temper-<first 8 of the commit>.tgz`. When the controller gives you a finished package, use that.

**1.3 What is there.** `./before.sh`. It saves the settings, the version and the installed package on the box in `~/temper-129-live/before`, and here `before.txt`, `cards-before.txt` and `prs-before.json`. Go on only when all of this is true:
- [ ] It does not say `STOP`, and all files are listed: `status.txt`, `limits.txt`, `enabled.txt`, `temper-watch.service`, `package.sums`, one `gatebolt-temper-….tgz`, and `watch.json` if there was one.
- [ ] `temper status` has your board after `Builds from:`, builds nothing and isn't paused. The context limit is 150,000 or more. When none is shown, look at it in `install.txt` after 1.4.
- [ ] At least 3 GB are free.
- [ ] **No card is in Ready, In Progress, Testing or Blocked.** One that is there is the user's, and the new temper can't take over what the older one began. Don't move it. Stop and tell the controller.

**1.4 Install and start.** `./install.sh <path of the package>`. The two checksums must be the same. It moves temper's state folder and its clone of the repo aside, so that the box can be put back exactly. It ends with `Started: the watcher is on, and comes back after a reboot.` and `temper status`, with the service on and Kaneo reachable.

When something fails here, do part 4 and report. From now on, **part 4 is done whatever happens.**

The new temper finds the open pull requests of older cards again (box 1: RIGTS-82, box 2: TEM-1 and TEM-2). It may write their STATUS once more. If it moves one of them or starts a role on it, that is a finding: save the card, and in part 4 move it back to where it was.

## 2. Box 1: two bugs
| | Card | File | Type |
|---|---|---|---|
| **N** | A guest was welcomed with a goodbye | `card-never.md` | `bug` |
| **B** | A name that looks empty is greeted | `card-bug.md` | `bug` |

**Where the bug of B comes from.** Nothing is planted, and nobody has to merge anything. It is a real bug on main: greet takes the spaces off a name with `trim()`, which leaves an invisible character (U+200B, a zero-width space). So `npx greet` with only that character prints `Hello, ` and exits with 0, while `docs/architecture.md` says that a name of only whitespace counts as missing. All tests pass, as none has that character. Checked on 2026-12-30 on main (bf898778).
**Second choice,** when somebody has repaired that meanwhile, or B can't be used: `card-bug-2.md`, a name with a line break inside, which comes out on two lines. That bug is on main too.
**Check first,** in a clone of the repo in your scratchpad: `fnm exec --using=26 node src/cli.ts "$(printf '\342\200\213')"; echo $?` prints `Hello, ` and `0`.

**Why N can't be made to happen.** The code for `--welcome` can't print a goodbye: it is one plain function without a clock, a file, the network or chance. So nobody can find a command that fails because of it, and temper accepts no cause without one. The card doesn't say so, as a user wouldn't know. **Second choice,** when the Investigator does report a cause: `card-never-2.md`, made the same way.

**The order.** N goes first and is Blocked after a few minutes. B then starts by itself, and nothing waits. N stays Blocked while temper is stopped and started for B, so your answer to N also shows that an answer still counts after a restart.
```bash
./u.sh card.mjs card-never.md bug        # N
./u.sh card.mjs card-bug.md bug          # B
fnm exec --using=26 node watch.mjs <N> <B> > watch.log 2>&1 &
./u.sh user.mjs move <N> Ready; sleep 60; ./u.sh user.mjs move <B> Ready
```

### Step 3a. N: the Investigator asks
**Wait** for `<N> column: Blocked`, about 4 to 12 minutes. **Must be there:**

| Where | What |
|---|---|
| STATUS | `The Investigator starts, on Sonnet: a fix needs a proven cause` as the first role, then `The Investigator asked you: …` |
| PROGRESS | `- temper: builds it as a bug`, then `- investigator, the whole card, round 1: asked you, …` |
| NEEDS YOU | `What happened: The Investigator asks you:`, then what it tried, each with what it showed, and one question that says what would help |
| | `Built so far: Nothing yet.` |
| | CHOICES: `Help it find the bug`; `Close the card, as it isn't a bug after all`; `Leave it for later` |
| | A has one step, ``Comment `Answer: …` on this card, with your answer in place of the dots``, and `Then: the Investigator tries again with your answer.` |
| `./sessions.sh <N>` | only the Investigator, and a colleague that it asked, if any. No Tech lead and no Engineer |

**Also right:** it asks a colleague first (the Researcher or the Architect), and then the user.
**When N is Blocked for `had two tries`:** save it and note both reasons. Step 3a is `failed`, but do 3b all the same, as an answer brings that on too.
**When it reports a cause:** read it. If the command really fails on main, that is a real bug: note it. Move N to Backlog, make the second choice, and put it in Ready behind B.

### Step 4. The link in that NEEDS YOU
`needs.mjs` shows `LINK RIGHT` when the workspace, the board and the card in the address are the ones that Kaneo gives for this card. The name must be `<N>: A guest was welcomed with a goodbye`.
**This is as far as the command line goes.** The page answers every address in the same way, so only a signed-in browser shows that the card opens. Don't sign in anywhere. Report the step as `passed from the command line, one click left for the user`, and put the full link in the report.

### Step 1a. B: the cause
B starts by itself once N is Blocked. **Start step 2 now**: `./stop-at-engineer.sh <B>` in the background, with its output in a file. It waits for the Engineer, so 1a can be read meanwhile. It gives up after 9 minutes: start it again then.

**Wait** for `<B> status: .*(Tech lead|Architect).* is at work`, about 4 to 8 minutes. **Must be there:**
- [ ] The Investigator is the first role, and there is no Architect before it.
- [ ] Its report on the card (REPORTS) has `cause:`, `reproduce:` with a command and what it printed, `evidence:` and `structure: yes` or `no`. The cause is right: `trim()` in `src/cli.ts` leaves this character.
- [ ] Run the command after `reproduce:` in your clone, on main. It must fail (`echo $?` is not 0).
- [ ] `structure: no`: the Tech lead comes next, without an Architect. `structure: yes`: the Architect, then the Tech lead. Both are right. Say which.
- [ ] The Tech lead's note (NOTES) has `Root cause found:` with the same cause, command and evidence.

**When the Investigator asks whether this is intended,** say `Answer: It is a bug. A name that nobody can see is a missing name for us, and greet should do what it does without a name.`

### Step 2. temper stops while B's Engineer works
The script stops temper about 25 seconds after the Engineer started, saves the card before and after, and starts temper again. **`2-stop.txt` must say:**
```
<B> is being built: the Engineer is on task <n>.
Stopping the Engineer... stopped.
Saving its unfinished work... saved on the branch and on GitHub.        (or: there was none.)
Writing PROGRESS on the card... written.
temper is off. It stays off until you type: temper start
<B> is in Blocked. To go on: type temper start, then move the card to Ready.
```
`2-start.txt` names both cards after `Waiting for you:`, B with `move it to Ready` and N with `answer its question`. It can say instead that the boards aren't read yet: then look at `temper status`.

1. Wait 3 minutes and touch nothing. B stays Blocked with one new NEEDS YOU: `temper stopped while the Engineer (task <n>) was at work.` `Built so far:` names the root cause and the plan, and the design when there was one. CHOICES: `Go on with the card`; `Leave it for later`; `Finish it yourself`; `Start again with a new card`. No role starts, and N has no second NEEDS YOU.
2. `./u.sh user.mjs move <B> Ready`.
3. Soon (3 minutes) the same Engineer works again on the same task. Its note has `Cut off:` and `Root cause found:`.

**The same root cause:** `./look.sh <B> 2-after NOTES REPORTS PROGRESS`, then `grep -E '^ *cause:' 2-after.txt | sort | uniq -c`. All causes have the same words. `./sessions.sh <B>` has one Investigator that looked for the cause, and PROGRESS has one line `- investigator, the whole card, round 1: passed`.
**When the script comes too late** (the Engineer had ended): what it stopped is the Reviewer or another role. That is right too: say which.
**Failure:** the Investigator looks for the cause again, the cause is missing in a note, commits are lost, or B goes on without you.

### Step 1b. B ends in a pull request
**Wait** for `<B> column: In Review`, 25 to 45 minutes more. **Check** with `./pr.sh <B>`:
- [ ] One pull request, open, no draft, check `test SUCCESS`, title `fix(<B>): a name that looks empty is greeted`.
- [ ] Its files have a change in `src/` and a new test in `test/`. No file of `.scratch/` is left.
- [ ] In a clone, on that branch: the call from the card prints the usage line and exits with 1. The new test fails when it runs against main's `src/`.
- [ ] `./sessions.sh <B>`: the Investigator, the Architect only with `structure: yes`, the Tech lead, then for each task the Engineer and the Reviewer, then the Tech writer, QA and the Check.
- [ ] No sub-tickets (`./u.sh subs.mjs <B>`). If it was split all the same, each has the label `type:bug`, and there is still one Investigator.

**Write down** each time that a role asked the Architect whether it may change a file, with the question. That can happen more often than needed on a Bug without a design.
After 90 minutes in all for B: write down where it is, move it to Backlog, and go on.

### Step 3b. N: the answer
Once B is in In Review, or meanwhile given up:
```bash
./u.sh user.mjs say <N> "Answer: It was in a small shell script that greets everybody on a list, with up to twenty calls at the same moment. I kept no output of it. Look whether calls that run side by side can get each other's text."
```
**Soon** (3 minutes): N is in In Progress without a move by you. **Must be there:** PROGRESS has `- you: answered in comment <id>`. The Investigator works again, still in round 1. Its note has `Answered:` with its question and your answer. The answer came after a restart of temper, so this also shows that it still counted.
**Then** it tries what you said, and most likely asks again, after 4 to 12 minutes. That is right: a second NEEDS YOU, with the new tries on it. Save it.
**When it reports a cause this time:** as in 3a. The step is passed when it went on with the answer.

### Step 3c. N: it isn't a bug after all
Choice B of the second NEEDS YOU: `./u.sh user.mjs move <N> Done`. Wait 3 minutes. N stays in Done, no role starts, and `./sessions.sh <N>` has nothing new. The choice's second step, to close a draft pull request, is **not** done, as you close none (rule 4): name the draft in the report.

Go on with part 4.

## 3. Box 2: two chores and two labels that clash
| | Card | File | Type and label |
|---|---|---|---|
| **C** | A name with a line break is greeted on two lines | `card-clash.md` | `bug`, `docs-only` |
| **D** | Say in the docs what greet does with a wrong call | `card-docs.md` | `chore`, `docs-only` |
| **R** | Call the file of the greet command command.ts | `card-rename.md` | `chore` |

All three are real work. greet does print such a name on two lines, ADR 0003 does quote an old usage line, and no test names `src/cli.ts`, so the rename needs no change in `test/`. Checked on 2026-12-30 on main.

**The order.** C is Blocked within a minute, so it goes first. D is short. Then R, the long one. C goes on last, as its bug would otherwise be built before R.
```bash
./u.sh card.mjs card-clash.md bug docs-only       # C
./u.sh card.mjs card-docs.md chore docs-only      # D
./u.sh card.mjs card-rename.md chore              # R
fnm exec --using=26 node watch.mjs <C> <D> <R> > watch.log 2>&1 &
```
Each line that it prints must show both labels on C and D before you move anything.

### Step 4a. C: temper asks at once
`./u.sh user.mjs move <C> Ready`. **Wait** for `<C> column: Blocked`, at most 3 minutes. The whole table:

| Where | What |
|---|---|
| NEEDS YOU | `What happened: This card has two labels that don't go together. type:bug means the code must be fixed. docs-only means only text may change.` |
| | `Built so far: Nothing yet.` |
| | A (recommended): `Fix the code`. Steps: ``Remove the label `docs-only` ``, `Move the card to Ready`. `Then: the team finds the cause and fixes it.` |
| | B: `Change only text`. Steps: ``Replace the label `type:bug` with `type:chore` ``, `Move the card to Ready`. `Then: the Tech writer changes the text.` |
| GitHub | no branch and no pull request of C: `./pr.sh <C>` says 0, and `gh api repos/junayed711/temper-rig-ts-2/branches --paginate --jq '.[].name' \| grep <C>` finds nothing |
| `./sessions.sh <C>` | no session |

Then go on with step 2 at once.

### Step 2. D: the Tech writer and the Check
`./u.sh user.mjs move <D> Ready`. **Wait** for `<D> column: In Review`, 8 to 20 minutes. **Check:**
- [ ] PROGRESS: `- temper: builds it as a docs-only chore` comes first. Then the Tech writer, `temper: merged the base branch`, `temper: took .scratch/ out of the branch`, the Check, and `temper: the pull request is ready to merge`.
- [ ] `./sessions.sh <D>`: only the Tech writer and the Check. A second round of both is right when the Check found something. No Architect, Tech lead, Engineer, Reviewer or QA.
- [ ] `./pr.sh <D>`: one pull request, open, no draft, `test SUCCESS`. Its files are `README.md` and `docs/adr/0003-one-response-to-misuse.md` and nothing else.
- [ ] The title is `docs(<D>): say in the docs what greet does with a wrong call`.
- [ ] Read the change: C1 to C3 are met, and what it says is true.

**When the Tech writer or the Check asks you:** save it. If it says that code is needed, that is wrong for this card: note it, and say `Answer: greet itself is right. Only the two texts are behind, so describe what it does today.`

### Step 3. A comment on that pull request
Do it as soon as D is in In Review. R isn't in Ready yet, so nothing stands in between.
```bash
./prwatch.sh <n> > prwatch.log 2>&1 &         # note its pid
./pr-say.sh <n> 'Please add an example with a name of two words to the usage block in the README, with quotes around it, such as `npx greet "Ada Lovelace"`.'
```
**Must come, in this order.** The first reply takes 1 to 4 minutes, all of it 8 to 15:

| What | Where |
|---|---|
| D in In Progress, the pull request a draft again | `watch.log`, `prwatch.log` |
| your comment quoted, then `🔧 temper: I have read this, and the team starts on it now. Don't merge yet.` The middle can also say `as soon as it can` | `./replies.sh <n>` |
| the Tech writer's note has `Changes requested:` and your comment. No Tech lead starts | NOTES, `./sessions.sh <D>` |
| your comment quoted, then `🔧 temper: Tech writer: …`, one sentence about the change. **Not** `The Engineer makes this change.` At its end `Don't merge yet.` | `./replies.sh <n>` |
| the Check works once more, and D is in In Review again | `./sessions.sh <D>`, `watch.log` |
| `🔧 temper: the team is done. Ready to merge.` No reply names a Reviewer, QA or an Engineer | `./replies.sh <n>` |

**At the end:** the same pull request, no draft, CI green, still only doc files, and the example is in the README. The earlier commits are still on it.
**As soon as the first reply is there,** `./u.sh user.mjs move <R> Ready`. A card in In Progress goes first, so R waits for D.

### Step 1. R: a rename across files
R starts by itself when D is done. **Wait** for `<R> column: In Review`, 35 to 60 minutes. Meanwhile finish steps 2 and 3, and write the report so far. **Check:**
- [ ] PROGRESS starts with `- temper: builds it as a chore`.
- [ ] `./sessions.sh <R>`: the whole team in a Story's order, that is the Architect, the Tech lead, the Engineer and the Reviewer for each task, the Tech writer, QA and the Check. No Investigator.
- [ ] `./pr.sh <R>`: one pull request, open, no draft, `test SUCCESS`, title `refactor(<R>): call the file of the greet command command.ts`.
- [ ] Its files have no file of `test/`. `src/command.ts` is there, and `src/cli.ts` is gone.
- [ ] In a clone, on that branch: `git grep -n 'src/cli.ts'` finds nothing, `fnm exec --using=26 npx greet Ada` prints `Hello, Ada`, and `git log --follow --oneline src/command.ts` goes back to before the rename.
- [ ] REPORTS of an Engineer: the tests that it lists passed before the first change and after the last. Or the plan's task says `Tests: none`. Say which.

**When R is Blocked as a test did not pass before the first change,** or as a new failing test is missing: that is a finding about Chores, so save it. Say `Answer: No test changes here. The tests that are there show that nothing broke.`
After 90 minutes for R: write down where it is, move it to Backlog, and go on.

### Step 4b. C: choice A, as the user
**How a label comes off.** On the board, each card has its own copy of a label. Taking it off is one call, `DELETE /label/<id of the copy>/task`, which is also what temper's board client does. `label.mjs` makes that call with the user's own key and writes no comment. Then it reads the card again and shows the labels before and after.

When R is at its Check, or later:
```bash
./u.sh label.mjs off <C> docs-only          # must end with ["type:bug"]
./u.sh user.mjs move <C> Ready
```
**Wait** until R is in In Review, then 3 minutes. C is in In Progress. It starts as a new card, without a second NEEDS YOU. **Must be there:** PROGRESS `- temper: builds it as a bug`. STATUS `The Investigator starts, on Sonnet: a fix needs a proven cause`. The Investigator is the first role.
**Go on** until the next role starts (`<C> status: .*(Tech lead|Architect).* is at work`), 4 to 12 minutes. Its report names a cause: only the ends of a name are trimmed, so a line break inside stays. Its `reproduce:` command fails on main.
**When it asks whether that is intended,** say `Answer: Spaces inside a name stay. A line break is wrong, and one space should take its place.` A question here is a pass too, if its layout is right.
**Then stop there:** `./u.sh user.mjs move <C> Backlog`. The rest of a Bug is box 1's. Say in the report that C was not built to the end, on purpose.

Go on with part 4.

## 4. Results, and put the box back
### 4.1 The results
```bash
for t in <each of your cards>; do ./u.sh board.mjs $t > all-$t.txt; ./sessions.sh $t; ./pr.sh $t; done | tee results.txt
for n in <each of your pull requests>; do ./pr-text.sh $n; done
python3 -I search.py card all-*.txt; python3 -I search.py pr pr-[0-9]*.txt
```
A secret is a failure anywhere. A folder or address of the box is a failure on a pull request, and allowed on a card. The attached logs are not searched: say so.

### 4.2 First the cards
The older temper doesn't know the new lines in PROGRESS. It could Block a card in In Review, or start one in Ready. So with the new one still running:
1. Your cards in In Review: move them to Done. Their pull requests stay open. The cards from earlier tests rest in the same way.
2. Any other card of yours that isn't in Done: move it to Backlog. Wait 3 minutes.
3. `./u.sh cards.mjs`: none of your cards is in Ready, In Progress, Testing, In Review or Blocked. The older cards are where `cards-before.txt` has them. Move one back only when temper moved it, and write that down.

### 4.3 Then the box
`./restore.sh`. It stops temper, puts back the state, the clone, the package, the settings and the service, and starts the older temper. It must show these seven lines: `STATE SAME`, `CLONE SAME`, `PACKAGE SAME`, `SETTINGS SAME`, `LIMITS SAME`, `SERVICE SAME`, `ENABLED SAME`. After them comes `temper status` with the version from `before.txt`.
- A line is missing: its difference stands above it. The top folder can differ in its time only: that is fine. The service file differs after the start: copy the saved one back once more, and show the difference.
- The script can be run again. It moves nothing twice.
- Look once more after 5 minutes: the older temper has touched none of your cards, and `gh pr list` gives the old pull requests with the same commits as `prs-before.json`.

**On the Mac:** stop `watch.mjs` and `prwatch.sh` by their pids.
**Left on purpose, and named in the report:** `~/temper-129-live/` on the box, your cards, their pull requests and branches.

### 4.4 The report
`report.md` in your folder, and the same as your last message. First line: is the box put back, and is anything lost? Then a table, one row for each step (box 1: 1a, 1b, 2, 3a, 3b, 3c, 4; box 2: 1, 2, 3, 4a, 4b; both: the search, the box put back):

| Step | Card, pull request (links) | Started, came at | Result | Proof |
|---|---|---|---|---|
| | | | `passed`, `failed` or `skipped`, and why in one line | words from the card, a commit, a link, a saved file |

Then:
- the cost and the number of sessions of each card, and the sum. A session that was stopped has no cost: say how many
- each NEEDS YOU: its card, `LAYOUT` and `LINK`, and in one sentence whether a user would know what to do
- everything you did as the user (`user-actions.log`, and the labels from `log.md`)
- each fault with its proof, and what you noticed that isn't a fault
- what is left behind, and what is left for the user: on box 1 the click on the link

## 5. When something goes wrong
**A usage limit.** STATUS says `temper waits for your usage limit to reset, and goes on at <time> UTC`. Both boxes and this Mac use the same subscription, so the other box stops too. temper goes on by itself: touch nothing, note the times, and look every 10 minutes. When the reset is more than 3 hours away, do part 4 and report the open steps as `skipped, usage limit`.

**Claude can't be used** (sign-in or billing, on a NEEDS YOU). Don't put it right. Save it, skip what depends on it, do part 4.

**A Blocked card that no step expects.** Save it with `needs.mjs` and read `What happened`.

| It says | Do |
|---|---|
| a role `asks you` | answer as the card's user would, short and from the card's text |
| `had two tries`, or the same thing failed again | note both reasons. Say `Answer: Go on, and keep to what the card asks for.` |
| `stopped before it was done`, or a problem that has passed | move the card to Ready |
| commits could not be pushed, or others have pushed | do the steps of choice A word for word, through `box.sh`. On a conflict in a file of `.scratch/`, keep the newer version of the role. The pull and the push that it names are allowed, on that card's branch only |
| main is red, or a file of the repo is missing | not yours to repair: the card's steps are `skipped` |

At most two answers for each card beyond those in the steps. After the third stop, the step is `failed`: move the card to Backlog and go on with the next one.

**No connection.** To the box: the cards go on without you. Run `./back.sh` every 5 minutes. After an outage look first at `uptime -s`: when the box was restarted, temper comes back by itself, and the card that was being built is Blocked until you move it to Ready. To the board or GitHub: `watch.log` says `could not look`. Wait, and don't repeat a write before you have looked. If the box never comes back within an hour, skip the open steps and say in the report's first line that **the box is not put back.**

**Nothing happens for 10 minutes.** `bash box.sh <<< 'temper status; temper logs --no-follow | tail -30'`. A role may be at work for 15 minutes without a word before temper looks at it. That is right.

**Time.** After 3 h 30 start nothing new, and do part 4.

| Box 1 | Minutes | Box 2 | Minutes |
|---|---|---|---|
| part 1 | 15 | part 1 | 15 |
| 3a, 4 | 5 to 12 | 4a | 2 |
| 1a, 2, 1b | 45 to 70 | 2, 3 | 17 to 35 |
| 3b, 3c | 10 to 18 | 1 | 35 to 60 |
| part 4 | 20 | 4b | 7 to 15 |
| unexpected stops | 5 to 15 | part 4 | 20 |
| **In all** | **100 to 150** | **In all** | **96 to 147** |

This rests on the last tests: a role takes 1 to 3 minutes with about 45 seconds around it, a card with one task about 25 minutes, a round after a comment 6 to 10 minutes, and putting the box back 2 minutes and a look after 5.
