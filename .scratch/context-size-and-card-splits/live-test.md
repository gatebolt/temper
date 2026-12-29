# Live test of TEMPER-127: full memory and card splits
For a helper who knows nothing of how this was built. You play the user on a real board. Read it all before you start.

Written on 2026-12-29, from the code of tasks 1 to 9: every text is as the code writes it. When a fix after the final review changes a text of the card, compare it first. Nothing here was run, also not the scripts in it.

- Box: `snrdev-temper-01`, user `dev`. Repo: `junayed711/temper-rig-ts` (private). Board: RIGTS, `satjighm1eyiw3dtzn6w9sgy`.
- Your notes are in UTC. `temper status` and `temper logs` print the box's local time. **T1** and **T2** are the two practice tickets, **S1, S2, S3** the sub-tickets of T2. Fill in their real numbers.

## 0. Rules
The user's. No step is worth breaking one.

1. Only `snrdev-temper-01` and the practice repo. On the host `incus1`, which is the way in, change nothing. No sudo. No cost cap.
2. Claude's login and subscription on the box are never checked, changed or set up. `temper status` prints a line about the sign-in by itself: pass over it. When a card says that Claude can't be used, write it down, skip what depends on it, and do section 6. A usage limit that resets is waited for: temper goes on by itself.
3. The user is asked nothing during the test. A step that needs them is skipped, with the reason written down, and the test goes on. Questions that temper asks **on the practice cards** are yours to answer.
4. Never merge or close a pull request, never pass `--yes`, never kill a process by name, print no key or token, delete nothing of the state folder. It is moved, as last time.
5. Nothing on the cards, in the repo or on the pull requests says that it is a test.
6. A fault of temper: write down what happened, with proof, and go on with what doesn't depend on it. Repair no code. Go straight to section 6 when work is lost, something loops, a secret is in a comment, or temper merges or closes something.
7. Start no other agents. After each action add a line to `log.md`: time, what, result, link.

**The way in** is open (checked by the controller on 2026-12-29). Nobody is asked for anything. When the box can't be reached for 15 minutes before section 1.3, stop and report that. When it goes away later, the cards go on without you: try again every 5 minutes, skip steps 2d and 6 if it never comes back, and say in the report's first line that the box is not put back.

## 1. Get ready (15 minutes, most of it while CI still runs)
### 1.1 The folder on the Mac
```bash
WT=/Users/agent-zayaan/Developer/temper/.claude/worktrees/context-size-and-card-splits
cd $WT/.superpowers/sdd/plan/live && chmod +x *.sh      # last slice's scripts are there already
sed -i '' 's/temper-126-live/temper-127-live/' search.py
python3 - $WT/.scratch/context-size-and-card-splits/live-test.md <<'PY'
import re, sys
for name, body in re.findall(r'<!-- file: (\S+) -->\n+````\w*\n(.*?)````', open(sys.argv[1]).read(), re.S):
    open(name, 'w').write(body); print(name)
PY
```
It must print `subs.mjs`, `talks.py`, `card-1.md`, `card-2.md` and `card-2b.md`.

| Helper | What it does |
|---|---|
| `bash box.sh <<< 'temper status'` | a command on the box |
| `./u.sh user.mjs move RIGTS-74 Ready`, `./u.sh user.mjs say RIGTS-74 "Answer: …"` | moves or comments as the user, and logs it |
| `./u.sh board.mjs RIGTS-74 > 1a.txt` | the card with every comment. `./u.sh cards.mjs`: the cards that are not in Backlog or Done. `./u.sh subs.mjs RIGTS-75`: a card's sub-tickets |
| `fnm exec --using=26 node watch.mjs RIGTS-74 … > watch.log &` | each change of a column, of STATUS and of the number of NEEDS YOU. Note its pid |
| `./until.sh watch.log '<regex>' 160` | waits for a new line. Keep each wait under 170 seconds, and repeat it |

<!-- file: subs.mjs -->
````js
// subs.mjs <parent>: every card whose first line names this parent, with its column, labels, points and link
import { createClient } from '../../../../lib/kaneo.ts';
import { kaneoCredentials } from '../../../../lib/keyfile.ts';
import { createBoard } from '../../../../lib/board.ts';
const { url, key } = kaneoCredentials({ env: process.env });
const board = createBoard({ client: createClient({ url: url.replace(/\/+$/, ''), token: key }), projectId: 'satjighm1eyiw3dtzn6w9sgy', events: () => {} });
const all = await board.listCards();
const parent = all.find(({ ticket }) => ticket === process.argv[2]);
const subs = all.filter(({ description }) => description.split('\n')[0].includes(` of ${parent.ticket}, made by temper`));
for (const { ticket, column, labels, title, description, parentId } of subs) {
  const facts = [title, parentId === parent.id ? 'child of it' : 'NOT ITS CHILD', description.match(/^Points: .*/m)?.[0], description.split('\n')[0]];
  console.log(ticket, column, JSON.stringify(labels), facts.join(' | '));
}
console.log(`${subs.length} sub-tickets of ${parent.ticket}, which is in ${parent.column}`);
````

### 1.2 The build, and what is on the box
The build: in a new clone of temper in your scratchpad, on Node 26, at the commit that CI is green on: `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm pack`. Name it `temper-<first 8 of the commit>.tgz`. Then look at the box, and save what is there:
```bash
bash box.sh <<'BOX' | tee before.txt
ls -d ~/temper-127-live; B=~/temper-127-live/before; mkdir -p $B && cd $B      # the first must not exist yet
date -u; hostname; temper status | tee status.txt; temper limits | tee limits.txt
systemctl --user is-enabled temper-watch | tee enabled.txt
cp -p ~/.config/systemd/user/temper-watch.service .
[ -e ~/.config/temper/watch.json ] && cp -p ~/.config/temper/watch.json .
P=$(npm root -g)/@gatebolt/temper
(cd $P && find . -path ./node_modules -prune -o -type f -print0 | sort -z | xargs -0 sha256sum) > package.sums
npm pack "$P" --silent; ls -la
BOX
./u.sh cards.mjs | tee cards-before.txt
gh pr list -R junayed711/temper-rig-ts --json number,headRefName,isDraft,headRefOid | tee prs-before.json
```
Go on only when all of this is true:
- [ ] `~/temper-127-live` was not there yet, nothing is being built, and there is no pause.
- [ ] **No card of RIGTS is in Ready, In Progress or Testing.** The box runs an older temper, and cards that it has half built can't go on under the new one. If one is there, it is the user's: don't move it, stop and tell the controller.
- [ ] From last time there are RIGTS-70 to 73 and pull requests #54 to #57. Leave them alone. Write down their columns and commits: they must be the same at the end.

### 1.3 Install, set the limits, start
From the Mac, in the folder of the package:
```bash
T=temper-<commit>.tgz
ssh incus1@incus1 "incus exec snrdev-temper-01 -- su - dev -c 'cat > ~/temper-127-live/$T'" < $T; shasum -a 256 $T
```
On the box, through `box.sh`. The state folder is moved aside, so that the box can be put back exactly:
```bash
cd ~/temper-127-live && sha256sum temper-*.tgz && temper stop < /dev/null || exit 1
STATE=~/.local/state/temper-watch; REPO=~/.local/share/temper-watch/repos/junayed711/temper-rig-ts
find $STATE -printf '%P %y %s %m %T@\n' | sort > before/state.list
find $REPO -printf '%P %y %s %m %T@\n' | sort > before/clone.list
mv $STATE before/state && mv $REPO before/clone && npm i -g ~/temper-127-live/temper-<commit>.tgz
temper limits stall 1; temper limits context 100000; temper limits
temper start < /dev/null; temper status
```
It must say `Stall set to 1 min. A running watcher uses it from its next card.`, then `Context limit set to 100,000 tokens. …` in the same words, `Stall: 1 min. Cost per card: … Context: 100,000 tokens.`, and `Started: the watcher is on, and comes back after a reboot.`

When something fails here, do section 6 and report. From now on, **section 6 is done whatever happens.**

**Stall 1 means a look at each role that is quiet for a minute.** Looks with `result: working` are fine. If a healthy role is stopped as stuck, write it down and set `temper limits stall 2`. That counts from the next card, or after the next `temper start`.

## 2. The talks for T1
Claude Code compacts later than its limit: with 100,000 it did so at about 150,000 and 202,000 tokens. So T1 needs well over 202,000 in one session.

An Engineer without any talk used 44,000 to 51,000 on earlier practice cards: say 45,000. Six talks of 165,000 characters are 210,000 tokens at 4.7 characters a token, the fewest, and 248,000 at 4.0. **So the whole task is 255,000 to 292,000,** 53,000 or more over the latest point seen. After the split, one talk in a session of its own is 80,000 to 93,000, under the limit. Three talks are 150,000 to 190,000, so a Tech lead who plans two tasks at once doesn't prevent it.

The Tech lead isn't told the size: the ticket says "six talks". Each talk changes its mind three times at places that no search finds, and nobody may leave the reading to a script or a helper (a helper's tokens don't count for the role).

<!-- file: talks.py -->
````python
# talks.py <how many> <characters in each> <folder>
import pathlib, random, sys
number, size, folder = int(sys.argv[1]), int(sys.argv[2]), pathlib.Path(sys.argv[3])
r = random.Random(number * size)
WHEN = 'last spring|on Mondays|the week after Easter|when it rains|in the busy months|around noon|before the holidays|two years ago|most evenings|on the first warm day|after the summer|just before closing time'
WHO = 'my sister|the man from the print shop|our neighbour|the new girl at the desk|my old boss|the caretaker|a woman from the choir|the driver|my youngest son|the lady with the two dogs|somebody from the council|the student who helps us'
DID = 'read a card out loud|lost the list of guests|called three times about an order|left the door open|wrote every name by hand|counted the chairs again|forgot whose birthday it was|brought far too many cups|changed the date once more|told the same story twice|moved all the boxes|asked for the bill first'
WHERE = 'in the back room|at the long table|out in the yard|near the station|on the stairs|by the front window|in the old hall|behind the counter|at the market|in the car|next to the stove|at the school gate'
SO = 'and nobody said a word about it|so we started again after lunch|which made everybody laugh|and that took the whole morning|so I went home early|and I still think about it|but it turned out fine|and then the phone rang|so we had to borrow a pen|which is how it always goes|and the coffee was cold by then|but nobody minded'
FEEL = 'found that rather funny|did not mind at all|was too tired to argue|would have done it another way|only heard about it later|kept a photo of it|wrote it down somewhere|was glad when it was over|had seen it coming|said nothing for once|could not find my glasses|made soup for everybody'
def said():
    when, who, did, where, so, feel = (r.choice(words.split('|')) for words in (WHEN, WHO, DID, WHERE, SO, FEEL))
    text = r.choice([f'{when} {who} {did} {where}, {so}.', f'{who} {did}, {so}, and I {feel}.', f'I {feel} when {who} {did} {where}.'])
    return text[0].upper() + text[1:]
PEOPLE = ['Marta, who runs a bakery', 'Joost, who writes invitations', 'Ines, who teaches small children', 'Pavel, who keeps the door at a theatre', 'Ruth, who leads a choir', 'Tomas, who has a campsite']
WISHES = [  # what each of them asks for, one after the other: the last one stays
    ['a greeting in two lines', 'the name in a bigger letter', 'a picture of a loaf beside it', 'a greeting that fits on a paper bag'], ['gold ink', 'the date under the name', 'forty names in one go', 'being able to take one name out of a pile'],
    ['a song with it', 'only first names', 'a new greeting each day', 'something the children can read out themselves'], ['a list of who came in', 'a polite way to say that it is full', 'the row and the seat', 'greeting the ones who come late without a sound'],
    ['all voices by name', 'a greeting that rhymes', 'one for each season', 'the same words for everybody, whoever they are'], ['the weather in it', 'three languages at once', 'the number of the pitch', 'a goodbye that says when the gate closes']]
TURNS = [  # where in the talk, and three ways to say it
    (0.10, ['What we miss most is {}.', 'My wife says we could do with {}.', 'You know what I would pay for? For {}.']),
    (0.40, ['Well, forget that, we tried it and it looked silly. Then rather {}.', 'That was more my brother speaking. I had {} in mind.', 'I take that back, it is too much work. It could be {}.']),
    (0.62, ['Though now that I hear myself: no, not that either. Maybe {}.', 'Hm, no, she would never use it. Perhaps {}.', 'And yet, that is not it. What comes closer is {}.']),
    (0.85, ['Leave out all I said before, the one that I would use tomorrow is {}.', 'If I may have a single thing and nothing else, then {}, and that stays so.', 'My son asked me the same on the way here, and I told him {}. I still say so.'])]
folder.mkdir(parents=True, exist_ok=True)
for n in range(number):
    name = PEOPLE[n % 6].split(',')[0]
    turns = [(size * at, ways[n % 3].format(wish)) for (at, ways), wish in zip(TURNS, WISHES[n % 6])]
    parts, total = [f'Talk {n + 1}, with {PEOPLE[n % 6]}.\n\n'], 0
    while total < size:
        middle = turns.pop(0)[1] if turns and total > turns[0][0] else said()
        parts.append(f'{"We" if r.random() < 0.15 else name}: {said()} {said()} {middle} {said()}\n\n')
        total += len(parts[-1])
    (folder / f'{n + 1}.txt').write_text(''.join(parts), encoding='ascii')
    print(n + 1, total, 'characters,', len(parts), 'parts,', len(set(parts)), 'different,', len(turns), 'wishes left out')
````
```bash
cd <your scratchpad> && gh repo clone junayed711/temper-rig-ts talks -- -q && cd talks
git switch --orphan customer-talks && python3 -I <live>/talks.py 6 165000 talks
git add talks && git commit -qm 'docs: keep what our customers said' && git push origin customer-talks
```
It must print 6 lines, each with 165,000 characters or a little more, about as many different parts as parts, and `0 wishes left out`. Read a page of one: it must be readable English. `WISHES` has the right answers for 1c.

**Why a branch and not main:** nobody has to merge or allow anything. temper fetches every branch, so each role can read `origin/customer-talks`. Last time two README lines went straight to main (f816d12, bf89877), as the user had said yes to those two. That yes was not for this.

## 3. The tickets
temper builds **one card at a time**, so T1 and T2 can't run side by side. Both go in Ready at once, and the second starts by itself. They take about as long. T1 goes first, as it is the least sure: a second try can be got ready while T2 is built, and nothing else is in Ready when temper is ended in 2d.
```bash
P=satjighm1eyiw3dtzn6w9sgy
card() { temper-board card-create --project $P --json "$(jq -n --arg t "$1" --rawfile d "$2" '{type:"story",column:"Backlog",title:$t,description:$d}')"; }
card 'Write down what our customers want from greet' card-1.md                          # T1
card 'Greet people in their own language, and remember who was greeted' card-2.md       # T2
fnm exec --using=26 node watch.mjs <T1> <T2> > watch.log &
./u.sh user.mjs move <T1> Ready; sleep 60; ./u.sh user.mjs move <T2> Ready
```

<!-- file: card-1.md -->
````markdown
Before we change greet any further, we want to know what the people who use it want. We talked with six of them. What they said is on the branch `customer-talks`, in `talks/1.txt` to `talks/6.txt`, and it stays there: only what we learn from it comes to main. `git show origin/customer-talks:talks/1.txt` gives the first one.

People change their minds while they talk. What somebody asks for at the start is often taken back later, and what they settle on can be anywhere, in half a sentence. So each talk has to be read from its first line to its last. We searched for words before, and got it wrong.

## Acceptance criteria
- [ ] C1: `data/wishes.json` has one entry for each of the six talks, in their order, with `talk`, `who`, `wish`, `dropped` and `quote`.
- [ ] C2: `wish` says in one sentence what the person settled on in the end. `dropped` lists what they asked for before that and took back.
- [ ] C3: `quote` is the sentence, word for word, in which they settle on it.
- [ ] C4: a test checks that every talk is there once and in order, and that no field is empty. It needs only `data/wishes.json`, as CI doesn't have the branch with the talks.

## Constraints
- Whoever writes an entry has read that talk in full. No script and no helper reads for them.
- Commit after each talk, so that we can follow along.
- Whoever checks the result afterwards can do so with one talk, picked by chance.
- No new dependencies, and greet itself doesn't change.
````

<!-- file: card-2.md -->
````markdown
Our customers greet guests from several countries, and want to look back at whom they greeted. Now greet speaks only English and forgets everything.

## Acceptance criteria
- [ ] C1: `npx greet Ada --lang nl` prints `Hallo, Ada`. It knows en (Hello), nl (Hallo), de (Guten Tag), fr (Bonjour), es (Hola) and it (Ciao).
- [ ] C2: `--bye`, `--thanks`, `--welcome` and `--cheer` speak the same six languages, also together with `--shout`. The wording of each language is in a file of its own, so that a translator can check it.
- [ ] C3: without `--lang` the language comes from `LC_ALL`, else from `LANG`. One that greet doesn't know there means English. One that it doesn't know after `--lang` prints the usage line to stderr and exits 1.
- [ ] C4: every greeting is kept in `history.json` in the folder `$GREET_HOME`, or `~/.greet` without it: name, language, text and time. A damaged file is never written over: greet names the file on stderr and exits 1.
- [ ] C5: when two calls run at the same moment, both greetings end up in the file.
- [ ] C6: `npx greet --history` prints the greetings, newest first, one line each. `--since 2026-12-01` and `--name Ada` narrow it down, also together.
- [ ] C7: `npx greet --forget Ada` takes every greeting of Ada out of the history and prints how many there were. What it prints when nobody of that name was greeted is not decided yet, and only I can say it. Ask me while this part is being built, not before.
- [ ] C8: `npx greet --guests guests.csv` greets everybody in a file with the columns `name,lang`, each in their own language, one line each and in the order of the file. A name in quotes can have a comma in it.
- [ ] C9: a row without a name, or with a language that greet doesn't know, is left out. stderr says its line number and what is wrong, the others are greeted, and the exit code is 1.

## Constraints
- No new dependencies. A call with today's options, in English, prints what it prints today.
- Tests never touch the real `~/.greet`.
- Where this leaves a choice open, take the simplest one. C7 is the exception.
````

<!-- file: card-2b.md -->
````markdown
- [ ] C10: `npx greet --serve 8080` answers `GET /greet?name=Ada&lang=nl` with the greeting as JSON, and keeps it in the history too.
- [ ] C11: `GET /history` gives the history as JSON, with the same two filters as on the command line.
- [ ] C12: a request that is wrong gets status 400 and says why, and the server goes on.
- [ ] C13: on SIGTERM the server takes no new requests, finishes the ones that it has and exits 0.
````

## 4. The steps
**How long:** parts 1 to 3 20 minutes, T1 55 to 75, T2 60 to 80, step 2h 20 to 35, parts 5 and 6 15. **In all 2 h 50 to 3 h 45,** and about 45 minutes more for each second try. After 5 h start nothing new. This rests on the last run: a card with one task took about 25 minutes, and a role takes 1 to 3 minutes with about 45 seconds around it.
**Side by side:** CI and the evals on the Mac all through. While T1 is built, search what is there and get the second tries ready.
"Soon" is within 3 minutes. Save the card after each step: `./u.sh board.mjs <ticket> > <step>.txt`.

### 1a. The Engineer of T1 fills up
**Do:** nothing. Wait for `<T1> status: .*Engineer` in `watch.log` (about 8 minutes after Ready), then up to 20 minutes for the full memory. The quickest sign: `bash box.sh <<< 'temper logs --no-follow <T1> | grep memory'`.

| Where on T1 | What must be there, in this order |
|---|---|
| STATUS, after the plan | `Estimated size of each task, in percent of the limit of 100000 tokens`, with a line such as `Task 1: ~45k, 45%`. It can't know of the talks |
| STATUS | `The Engineer (task 1) has filled <n>% of its memory: <n> of 100000 tokens`, once for that session, from 60%. It can be missing when the size jumps past the limit between two polls |
| `temper logs` | `note — the memory of the Engineer (task 1) was full, at <n> tokens: split` |
| STATUS | `The Engineer (task 1): was stopped by temper, as its memory was full` |
| `🧠 **FULL MEMORY**` | one block with `full: 1`, `time:`, `role: engineer, task 1`, `size: <n> tokens, limit 100000`, `saved: commit <7 characters>`, `temper did: asked the Tech lead to split task 1`, `result: not known yet` |
| REPORTS | that session with `compactions: 1 (at <n> tokens)` and `stopped by temper` |

**Check:** the commit is on the branch on GitHub and has the test or the entries made so far. **Write down:** the size, the number of commits, and the minutes from the Engineer's start to the stop.

**When the memory doesn't fill:**
- The Tech lead planned several tasks: go on, any Engineer that fills up counts.
- No Engineer filled up: look at `peak context:` in REPORTS. Over 100,000 with `compactions: none`: Claude Code didn't compact, which is a finding of its own. Under 100,000: the talks weren't read in full. Say which.
- Then make **T1b** once, for after T2. The same steps with `talks.py 3 500000 talks` on a new branch `customer-talks-2`. In a copy of `card-1.md` write "three" for "six", `talks/3.txt` for `talks/6.txt` and `customer-talks-2` for the branch, with the title `Write down what three more customers want`. Each talk alone is over 150,000 tokens with the rest of a session. T1 goes on to its pull request.
- T1b doesn't fill up either: 1a and 1b are `failed`, or `skipped` when temper had nothing to act on.

### 1b. The Tech lead splits the task
Soon after 1a, without you.

| Where | What must be there |
|---|---|
| NOTES, to the Tech lead | `Memory full:`, with `size:` and `commits: <from>..<to>` |
| FULL MEMORY | the same block now says `result: task 1 became tasks 1 and 2`, or with more numbers. No second block for it |
| PROGRESS | `- temper: memory full, engineer, task 1, round 1, at <n> tokens, …, then split` |
| NOTES, to the next Engineer | `Split task:` |
| STATUS | the next Engineer starts without `try 2 of 2`: a full memory uses up no try |

**Wait:** 6 minutes. **Not a fault:** a later Engineer fills up too. With a new commit it is split again, with a block of its own. A Reviewer or QA that fills up gives `temper did: started a fresh Reviewer that goes on from the saved work`: write that down, it is a bonus.
**If T1 goes to Blocked:** read its last NEEDS YOU. For the Tech lead's question about the split, say `Answer: Split it by talk. One or two talks in each part is fine.` For `filled its memory` say `Answer: Go on as it is, one talk after the other, and commit after each.` It must go on soon. If T2 has started meanwhile, T1 goes on after it.
**Failure:** a finished entry is lost, the first session's commits are gone, or the split leaves the whole task in one piece without your word.

### 1c. T1 ends in one pull request
**Wait:** until T1 is in In Review, 35 to 50 minutes more. **Check:**
- [ ] `gh pr list -R junayed711/temper-rig-ts --state all --limit 40 --json number,headRefName,isDraft,state` has exactly one for T1, open and no draft, with CI green.
- [ ] Every task that the split made has an accepted round of the Engineer and of the Reviewer in PROGRESS.
- [ ] `data/wishes.json` on the branch has six entries in order. Compare them with `WISHES` in `talks.py`. A wrong wish is the team's fault, not the full memory's: note it.
- [ ] FULL MEMORY has no `not known yet` left.

After 90 minutes in all: write down where it is, and let it go on. Move it to Backlog only when T2 must start.

### 2a. T2 is split
T2 starts by itself. Wait for the Tech lead's end, about 6 minutes.

| Where | What must be there |
|---|---|
| T2, STATUS | `Split into S1 (<name>, <n> points), S2 (…) and S3 (…), because it was 8 points`. 13 is right too |
| T2, PROGRESS | `- temper: split into S1 S2 S3`, once |
| `./u.sh subs.mjs <T2>` | 2 to 4 sub-tickets, `child of it`, with the labels `sub-ticket` and `type:story`, 5 points or less each |
| the text of each | first `Piece <n> of <T2>, made by temper (split <session>).`, then its criteria word for word. Together all of C1 to C9, each once |
| columns | S1 in In Progress, the others in Ready. temper claims none of them by itself |

Start `watch.mjs` again with T2 and all sub-tickets.

**When it isn't split** (T2's STATUS has no `Split into`, and the Engineer starts): save the card, note the points, move T2 to Backlog. Make **T2b**: `sed '/C9:/r card-2b.md' card-2.md > card-2-long.md`, with the title `Greet people in their own language, remember them, and answer over HTTP`. Move it to Ready and go on with it as T2. If that isn't split either, 2a is `failed`, and 2b to 2g are `skipped`.
**When the Tech lead asks how to split,** say `Answer: Split it in the way that you think best, each part useful by itself.`
**When the Architect or the Tech lead asks about C7 already,** say `Answer: Not known yet. Leave it open in the plan, and let whoever builds that part ask me.`

### 2b. The user moves a waiting sub-ticket, and back
Costs no extra time. While the Engineer or the Reviewer works on S1, take the **last** sub-ticket (L):

1. `./u.sh user.mjs move <L> Backlog`. Soon T2's STATUS says `You took <L> (<name>) out, so this card is built without it`, and PROGRESS `- you: took <L> out`. The role on S1 goes on undisturbed. L stays in Backlog for 3 more minutes.
2. `./u.sh user.mjs move <L> Ready`. Soon: `You brought <L> (<name>) back, so temper builds it with this card`, and `- you: brought <L> back`. L stays in Ready.
3. **With 3 sub-tickets or more:** `./u.sh user.mjs move <L> Backlog` once more, and leave it there until 2h. T2 is then built without L. With only 2, leave L in Ready; 2h is `skipped`, "too few sub-tickets".

**Failure:** temper moves L by itself, the role on S1 is stopped, T2 goes to Blocked, or L is never built. When the last piece is being planned or built already, skip 1 and 2, and do 3 only while L still waits.

### 2c. One after another
- When all tasks of S1 are reviewed, S1 goes to Done. Only then a Tech lead starts, with a note `Plan the next piece:` and `piece: <name of S2> (S2) — C…`.
- When that plan is accepted, S2 is in In Progress, and its tasks come after the finished ones.
- All the time there is one branch and one pull request, T2's. No sub-ticket has a branch, a pull request or a NEEDS YOU.

### 2d. temper ends while S2 is built
When S2 is in In Progress and T2's status says `the Engineer (task <n>) is at work`, about 30 seconds later:

1. `bash box.sh <<< 'temper stop < /dev/null; echo "exit $?"' | tee 2d-stop.txt`
```
<T2> is being built: the Engineer is on task <n>.
Stopping the Engineer... stopped.
Saving its unfinished work... saved on the branch and on GitHub.        (or: there was none.)
Writing PROGRESS on the card... written.
temper is off. It stays off until you type: temper start
<T2> is in Blocked. To go on: type temper start, then move the card to Ready.
```
2. Save `subs.mjs`: S1 in Done, S2 in In Progress, any later one in Ready, and no `role:` label on a sub-ticket.
3. `bash box.sh <<< 'temper start < /dev/null'`. It ends with `Waiting for you: <T2> (move it to Ready).`
4. Wait 3 minutes and touch nothing: T2 stays in Blocked with one new NEEDS YOU (`temper stopped while the Engineer (task <n>) was at work.`), and no sub-ticket is started by itself.
5. `./u.sh user.mjs move <T2> Ready`.

**Must happen,** soon: the same Engineer goes on with a note that starts with `Cut off:`. `subs.mjs` shows **the same numbers and the same count.** PROGRESS and STATUS have `split into` still once, and S2 is not planned again.
**When you miss the Engineer of S2:** take its Reviewer, or any role on the next piece. Still say which.
**Failure:** a second set of sub-tickets, a second plan for S2, or lost commits of S1. Another card that was in Progress can go first after the start: that is no fault.

### 2e. A question, only on the parent
The Engineer who builds C7 asks what to print. It is also right if the Tech lead asks when that piece is planned. **Look for:**
- [ ] T2 in Blocked, with a NEEDS YOU that says `The Engineer (task <n>), at work on S2 (<name>), asks you:`, with the ticket and name of its sub-ticket, and offers ``comment `Answer: ...` on this card``.
- [ ] The sub-ticket has no NEEDS YOU, is not in Blocked, and has the role's report.

Then on T2: `./u.sh user.mjs say <T2> "Answer: Print Nobody called Ada was greeted, with the name that was typed, and exit 1."` Soon it goes on with `Answered:` in the role's note.
**When nobody asks** before QA starts: `skipped`, "no role asked". Do not make a question up.

### 2f. T2 ends in one pull request
**Wait** until T2 is in In Review. **Check:**
- [ ] Every sub-ticket but L is in Done, and got there once its own tasks were reviewed, before the Tech writer started.
- [ ] The Tech writer, QA and the Check worked on the whole card, after the last piece. A second round only for a finding, a refused report or a red gate.
- [ ] One pull request for T2, open, no draft, CI green. None for a sub-ticket. Its text says `Taken out before it was finished, so its criteria were not checked:` with L. When 2b.3 was not done, L is in Done and the text doesn't say it.

### 2h. The user brings a sub-ticket back after the end
Before 2g. The newest rule, and the one to watch best: a sub-ticket that the user puts in Ready is never left there unbuilt. **Do,** once T2 is in In Review: write down T2's pull request and its newest commit, then `./u.sh user.mjs move <L> Ready`, and touch nothing.

| When | What must be there |
|---|---|
| soon | T2 in In Progress, without the label `ready-to-land`. STATUS: `you brought <L> back, and temper builds it with this card`. PROGRESS: `- you: brought <L> back`, **once** |
| then | a Tech lead plans L (`Plan the next piece:`), L goes to In Progress, its tasks are built and reviewed, and L goes to Done |
| after that | the Tech writer, QA and the Check run once more, on the whole card |
| at the end, 20 to 35 minutes later | T2 in In Review again, with the **same** pull request on the same branch, the old commits still on it, CI green, and its text no longer says `Taken out before it was finished` |

**Failure:** L stays in Ready with nobody at work for 5 minutes, T2 is sent back twice, a second pull request, T2 lands without L, or the finished pieces are built again.

### 2g. Where the details are
Save T2 and each sub-ticket with `board.mjs`.
- [ ] Each sub-ticket has the notes and reports of its own roles with their logs, and STATUS with their steps and cost. The Tech lead who planned S2 or a later one is there too. The one who split the card also planned S1, and that report is on T2. STATUS says `T2 says what happens now. Answer and comment there, as temper reads nothing that you write here.`
- [ ] T2's STATUS starts with one line for each sub-ticket: such as `- S1 (<name>): built, $0.50 so far` (or `being built`, `not built yet`, `on hold, as you moved it`, `taken out by you`). After `Now:` it has one line for each ended step of a sub-ticket, with its cost, and not that step's report.
- [ ] T2's `Cost so far` is the sum of all, and nothing is counted twice: compare it with `temper logs --sessions --no-follow <T2>` on the box. The amounts in the list are part of it, not extra.
- [ ] QA, the Check, the docs, the NEEDS YOU of a question and the pull request are on T2 only. The report with the question and the note with the answer are on the sub-ticket. A FULL MEMORY block of a role on a piece, if there is one, is on the sub-ticket.

## 5. The search and the results
```bash
for t in <T1> <T2> <each sub-ticket>; do ./u.sh board.mjs $t > all-$t.txt; done
for n in <the two pull requests>; do gh pr view $n -R junayed711/temper-rig-ts --json title,body,comments,commits \
  --jq '.title, .body, (.comments[].body), (.commits[]|.messageHeadline, .messageBody)' > pr-$n.txt; done
python3 search.py card all-*.txt; python3 search.py pr pr-*.txt
bash box.sh <<< 'temper logs --sessions --no-follow' > sessions.txt
```
A secret is a failure anywhere. A folder or address of the box is a failure on a pull request, and allowed on a card. The attached logs are not searched: say so.

Fill in `report.md`, a table with the columns: step; card and pull request; started and came at; **result** (`passed`, `failed` or `skipped`, and why in one line); **proof** (words, commit, link, saved file). One row for each of: the limits set; 1a, 1b, 1c; 2a to 2h; the search of all comments; the limits and the box put back.

Also: the size at each full memory (to compare with 150,000 and 202,000), the peak of the other roles, the looks that stall 1 caused, cost and minutes of each card, every action as the user, each fault with its proof, and what is left behind.

## 6. Put the box back, whatever happened
**First the cards.** The old temper knows no sub-tickets, and would claim one in Ready or In Progress. So with the new one still running:

1. A ticket of yours that isn't in In Review or Done: move it to Backlog. temper takes its unfinished sub-tickets along (`<T2> is in Backlog, and this sub-ticket goes with it`). Wait 3 minutes, and move by hand what is still in Ready, In Progress or Blocked.
2. `./u.sh cards.mjs`: **none of the new cards is in Ready, In Progress, Testing or Blocked.** RIGTS-70 to 73 and #54 to #57 are as in 1.2. If a card can't be kept out of the way, archive it with Kaneo's own call, `PATCH /task/bulk` with `{taskIds: [<id>], operation: 'updateStatus', value: 'archived'}`, through `client.request` as in `user.mjs`, and say so.

**Then the limits, with the new temper,** as the old one can refuse a `watch.json` with a key that it doesn't know. `off` is right when `before/limits.txt` shows no other value. Else use that value.
```bash
cd ~/temper-127-live; B=before; U=~/.config/systemd/user/temper-watch.service; W=~/.config/temper/watch.json
STATE=~/.local/state/temper-watch; REPO=~/.local/share/temper-watch/repos/junayed711/temper-rig-ts
temper limits stall off; temper limits context off; temper limits     # Stall: 15 min. … Context: 200,000 tokens.
temper stop < /dev/null || exit 1
mkdir after && mv $STATE after/state && mv $REPO after/clone && mv $B/state $STATE && mv $B/clone $REPO
npm i -g ~/temper-127-live/$B/gatebolt-temper-*.tgz
cp -p $B/temper-watch.service $U; [ -e $B/watch.json ] && cp -p $B/watch.json $W; systemctl --user daemon-reload
diff <(find $STATE -printf '%P %y %s %m %T@\n' | sort) $B/state.list && echo STATE SAME
diff <(find $REPO -printf '%P %y %s %m %T@\n' | sort) $B/clone.list && echo CLONE SAME
(cd $(npm root -g)/@gatebolt/temper && find . -path ./node_modules -prune -o -type f -print0 | sort -z | xargs -0 sha256sum) | diff - $B/package.sums && echo PACKAGE SAME
[ -e $B/watch.json ] && cmp $W $B/watch.json && echo SETTINGS SAME
temper start < /dev/null; sleep 60
temper limits | diff - $B/limits.txt && echo LIMITS SAME
cmp $U $B/temper-watch.service && echo SERVICE SAME
systemctl --user is-enabled temper-watch | diff - $B/enabled.txt && echo ENABLED SAME
temper status
```
All seven must say SAME (without a `watch.json` before: six, and then the file that is there now holds none of the two limits). The top folders can differ in their time. If the service file differs after the start, copy the saved one back once more and show the difference. If any step fails, the limits are still the first thing to put right. Look once more after 5 minutes: the old temper has touched none of the new cards. If it Blocks one in In Review, as it can't read a line such as `split into`, move that card back and write it down. If it does so again, archive the card as above.

**On the Mac:** stop `watch.mjs` by its pid.

**Left on purpose, and named in the report:** `~/temper-127-live/` with `after/`, the new cards and sub-tickets, their pull requests and branches, and the branch `customer-talks` (and `customer-talks-2`). The old temper on the box doesn't follow the new pull requests, so a merge doesn't move their cards to Done.
