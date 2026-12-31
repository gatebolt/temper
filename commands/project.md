---
description: "Grill an ask into one card or an Initiative tree on the repo's Kaneo board, then put it in Ready for the temper watcher."
argument-hint: "[ask]"
---

# temper project

The ask: $ARGUMENTS

This command grills the ask into one card on the Kaneo board this repo is linked
to, or into an Initiative tree (an Initiative, its Epics and their cards) when the
work is bigger than one card. A tree's "go" moves it to Ready, and the command
ends there. The temper watcher (an always-on service on the dev VM) builds the
cards and opens the pull requests on GitHub. This command never builds anything,
and it runs anywhere, macOS included.

**What temper builds today.** A single Story, Improvement, Bug or Chore, and a
whole tree. After a tree's "go" the Architect designs the project. Then the team
builds it ticket by ticket on the project's own branch, QA runs the tests on the QA
cards, and temper opens one pull request to main for all of it. One card it can't do
yet: the watcher moves a Spike to Blocked until TEMPER-154. The user finds the
answer and moves the card to Done. In a tree, only what waits for the card waits.
TEMPER-154, research cards, is a card on temper's own board, which the user can't
open: name the subject whenever you name the number. Grill and file a Spike as below
all the same.

Load `temper:progress` before the first step. Every line this session posts uses
its shape.

This command runs these executables from this plugin, on PATH while it is enabled:

- `temper-preflight`: checks Node and the Kaneo key file before anything else;
- `temper-board`: the only code that talks to Kaneo.

If one isn't found, call it by its full path under this plugin's `bin/`. Besides
these it runs `git`.

## 0. Startup

1. Read `.claude/temper.md`. Take the project id from its
   `- Board: kaneo project <id>` line and the repo from its
   `- GitHub: <owner>/<repo>` line. With either line missing, say
   *This repo isn't linked to a board yet: run /temper:setup first.* and stop.
   Linking happens only in `/temper:setup`.
2. Run `temper-preflight node`, then `temper-preflight creds`. If either fails,
   show its message and stop. `temper-board` reads the Kaneo URL and key from
   `~/.config/temper/kaneo` itself. The key never goes into chat, a command, a
   file, a card, a comment or a log. When `creds` says the file is missing or too
   open, its message says how to fix it: show it, and stop. When `creds` prints
   an HTTP status instead, the URL or the key is wrong: say which status, and
   stop.

Every `temper-board` call runs bare, with `--project <id>` from the `Board:` line
and its arguments as one `--json '<args>'`:

```
temper-board card-move --project <id> --json '{"ref":"#12","column":"Ready"}'
```

A card `ref` is its number (`#12`) or its id. Every verb prints JSON. Examples
below show only the verb and its arguments.

Done when both lines were found and every preflight check passed.

## 1. With no argument: resume

Run `cards` and offer the Initiatives still in Grilling, and let the user pick
one.

- A grill in progress goes to section 2, step 2, with its record.
- One still in Grilling with cards of its tree already in Ready had its "go" cut
  short: run `go` again (section 3).

Done when the user has picked an Initiative, or none is in Grilling and you've
said so.

## 2. With an ask: the grill

1. If `cards` shows an Initiative still in Grilling, ask whether to resume that
   grill (step 2, with its record) or start a new Initiative for this ask. For a
   new one, create the Initiative in Grilling, with its ask recorded:
   `card-create --json '{"type":"initiative","title":"…","description":"<ask>","column":"Grilling"}'`.
   Arriving from `temper:project-card`'s switch, the Initiative already exists, with
   the grill record so far: start at step 2 with that record.
2. Load `temper:kinds` first. It settles the ask's kind as question 1 of round
   1, says which questions that kind asks, and says whether the design step
   (step 4) runs. Once the user confirms the kind, label the Initiative with it:
   `card-label --json '{"ref":"<initiative>","name":"kind:<kind>"}'`, as in
   `kind:feature`.
   When the ask is research, say in the same message what happens to a Spike today
   (*What temper builds today*).
   If the record already holds a confirmed kind, label it and don't ask again.
   Only the Initiative gets a `kind:<kind>` label; every other card's type label
   says what it is. A switch of kind swaps the label: `card-unlabel` the old one,
   then `card-label` the new.

   **One card or a tree.** Settle which before any draft card is created.
   `temper:kinds`' one-card test decides it. A bug, an improvement or research is
   one card unless it fails that test, so settle it right after the kind; a feature
   or refactor is one card when it passes it, so settle it once the kind's
   questions show which.

   An ask that fits one card has no tree. Say so, move the Initiative to Done with
   the note *Became a single card*
   (`card-move --json '{"ref":"<initiative>","column":"Done","note":"…"}'`; the
   watcher skips a Done Initiative, and it has no cards under it), then load
   `temper:project-card` and follow it from its section 1 with the Initiative's
   ref and the grill record, so the kind isn't asked again. This command ends
   there. The one-card call doesn't apply to an Initiative whose grill record has a
   `Tree: sent back from one card` line.

   Grill the ask in rounds. Ask the questions yourself, in this shape, rather
   than loading `mattpocock-skills:grilling`. Each round lists every open
   question at once: every decision the cards need whose own prerequisites are
   settled. Number them, and give each a recommended answer worded so "yes"
   accepts it:

   ```
   ❓ **Round <n>**

   1. **<title>**: <the question, with its options when it has them>
      ➡️ <your recommended answer, and why, in one line>

   2. **<title>**: <the question>
      ➡️ <your recommended answer, and why, in one line>

   Answer by number. A number you skip takes its recommendation; "yes" takes them all.
   ```

   The user answers by number. A skipped number means its recommendation: record
   it as the answer. A further round asks only the questions the new answers
   opened, numbered from 1 again. A fact you can find yourself, in the repo or a
   library's docs, you find instead of asking.
3. **A wide refactor.** When the kind is a wide refactor: a refactor too wide
   for one card is planned here as a tree; it is no longer a separate command. Use
   `mattpocock-skills:codebase-design` as the grill's vocabulary (module,
   interface, seam, depth), and settle:
   - the **target shape**: the modules and interfaces as they should be;
   - the **seams** the change happens at;
   - which **callers** move, in batches that can each land alone;
   - what's **out** of scope.

   Behaviour stays exactly as it is. Name every piece of code that moves with no
   test covering it; a Story pinning its behaviour comes first, and blocks the
   Chores. The cards are Chores under an Epic. They come in expand–contract order:
   add the new shape beside the old, move the callers across in batches, delete the
   old, each green. Link each Chore as a blocker of the next.

   Done when every caller is in a batch and every uncovered move has its Story,
   or the kind isn't a wide refactor.
4. **The design.** When `temper:kinds` says the kind needs it, run this step
   after the kind's questions (for a wide refactor, after step 3's) and before any
   card is drafted:
   1. Write the design into a `## Design` section of the Initiative's
      description: the modules and their interfaces, the data model, the seams,
      and each decision with its reason. Leave the details to the tickets: after
      the go, temper's Architect starts from this section and works out the
      project's design, which every ticket follows.
   2. Show it, then ask once: *Design OK?* No cards are drafted until yes. A no
      says what to change: revise the design, show it again and ask again.
   3. On yes, the tree's last ticket is a Chore titled `Record the architecture`,
      with the Initiative as its `parent` and the label `docs-only`
      (`card-label --json '{"ref":"#9","name":"docs-only"}'`). Make it after the
      other tickets: every Epic, and every other ticket directly under the
      Initiative, blocks it. Its body says to write `docs/architecture.md` from
      the code as it was built, and an ADR for each decision under `## Design` in
      the format of
      `mattpocock-skills:domain-modeling`. Copy those decisions into its body.

   Done when the user has said yes to the design, or the kind doesn't need one.
5. After each round, update the Initiative's grill record
   (`card-update --json '{"ref":"#1","description":"<grill record>"}'`), keeping
   its `## Design` section when it has one. Once the ask is a tree, create or
   update the draft cards in Backlog, after the design is OK when step 4 runs
   (`card-create … '{"type":"story","title":"…","description":"…","column":"Backlog","parent":"#2"}'`). Fill each card's contents for its type:
   - **Initiative:** ask, `## What you get`, scope, out-of-scope, grill record.
     `## What you get` is a list with one plain line for each thing that the user
     can do or notice afterwards. temper copies it into the last pull request.
   - **Epic:** goal, scope, Constraints.
   - **Story** and **Improvement:** user-story line, acceptance criteria, Out of
     scope, Constraints, task checklist, blocked by / blocks, Decisions, activity log,
     branch name, and review record.
   - **Spike:** question, investigation, decision, affected cards.
   - **Bug:** repro, expected vs actual, acceptance criteria, Out of scope,
     Constraints, root cause, regression-test link.
   - **Chore:** scope, acceptance criteria, Out of scope, Constraints, task checklist,
     Decisions, review record.

   Constraints are the grill decisions that bind the card, each with its reason,
   copied word for word from the Initiative's grill record. Out of scope says what
   the card must not add.
   Every card carries exactly one type label, which `card-create` attaches from
   its `type`: `type:initiative`, `type:epic`, `type:story`, `type:bug`,
   `type:spike`, `type:chore`, `type:improvement` or `type:qa`.
   Acceptance criteria are checkboxes under `## Acceptance criteria`, numbered
   in order from C1, on every ticket but a Spike. On the card the heading starts
   the line:

   ```markdown
   ## Acceptance criteria

   - [ ] C1: `linkctl add <url>` prints the short code
   - [ ] C2: adding the same url again prints the same code
   ```

   Pick a card's type by what it does, since the type picks how it's built: new
   code or behaviour is a Story (an Improvement when it makes existing behaviour
   better), wrong behaviour is a Bug, and a Chore only reshapes code without
   changing what it does. A Chore is built with the refactor process, which needs
   the tests to pass unchanged, so a card that adds code is never a Chore.
6. Link the tree as you build it. Parent to child is a `subtask` link: Initiative
   to Epic, Epic to Story, Bug, Chore, Spike or Improvement. Passing `parent` to
   `card-create` makes it; `card-link --json '{"source":"#2","target":"#5","type":"subtask"}'`
   makes it later. A dependency is a `blocks` link from the blocker to the blocked
   card, the same way (`"type":"blocks"`).
   The Foundations Epic blocks every other Epic. A card waits for every blocker of
   its Epic as well as its own, so a card never blocks the Epic it is in.
   A card sits only in Backlog until the "go".
7. Size each story against about 400 hand-written lines, with a hard ceiling of
   2,000. A call that is hard to undo becomes a Spike, decided before the cards
   that depend on it.
8. For every ask, a new app or an existing repo, the grill settles and records one
   decision first: whether the app runs a service (a server, API or UI reached
   over the network) or needs one to run against (a database, queue or cache). If
   it does either, the compose text below applies. If it does neither, it
   records it in the grill record as `No Docker: <reason>`, the exact form copied
   onto cards, and `No Docker: <reason>` is a Constraint on every card, the gates Story adds no
   compose file and no `e2e` service, and the `Gates:` line runs the integration
   and e2e tests directly.

   For a new app, the first epic is Foundations, and its first card is the gates
   Story. It brings the repo's `Gates:` line up to standard (type `story`, with the Story contents of step 5): the install step
   first (such as `npm ci`), which the `- Install:` line names too (or says
   `none`), then build, lint, typecheck, committed test layers
   (against `docker compose` when the app runs a service or needs one), and
   coverage. The gates run in a fresh clone of the branch, both in the card and at
   landing, so a line that relies on something installed or built by hand fails.
   Its lint, format and type tools are the recognised ones in `temper:standards`'
   `## 2. The recognised tools` table, and a category the repo already has a tool
   for keeps that tool.

   When the app runs a service or needs one, it needs a working `docker compose`
   setup. In that case, the Story adds an `e2e` service to the compose file that
   runs the committed integration and e2e tests against the app by its compose
   service name (`http://app:<port>`), on the compose network. In that case, the
   `Gates:` line runs those tests with `docker compose run --rm e2e`, never
   against the host's `localhost`, so no stack needs a host port: two never clash
   over one, and parallel runs will rely on that.

   Any card whose work changes `.claude/temper.md` says in its body that the
   `Gates:` line separates commands with `; ` (a semicolon and a space), never
   commas or `&&`, as in `- Gates: npm ci; npm run build; npm test`: temper splits
   the line on exactly that. When the work changes the install step, the body
   says the `- Install:` line changes with it, as in `- Install: npm ci`, or
   `- Install: none` when there is nothing to install.

   For an existing repo, add the gates Story first if the `Gates:` line falls
   short of the standard (a `- Gates: none` line always does), and a Docker Story,
   only when the app runs a service or needs one and there is no compose file. Each
   has the Initiative as its `parent`, the Story contents of step 5 and type
   `story`, and blocks every Epic. With both, the Docker Story blocks the gates Story,
   whose `Gates:` line needs the compose file.

   temper builds no ticket but a docs-only Chore in a repo without
   `.claude/skills/qa/SKILL.md`, which says how to start the app and try it. Look on
   GitHub: `git fetch origin HEAD`, then
   `git cat-file -e FETCH_HEAD:.claude/skills/qa/SKILL.md`. When it isn't there, the
   tree's first ticket is a Chore titled `Say how to start and try the app`, with
   the Initiative as its `parent` and the label `docs-only`. It blocks every Epic
   and every other ticket directly under the Initiative. Its body has this file,
   word for word, and one criterion, that the file has exactly this text:

   ```markdown
   ---
   name: qa
   description: How to start this app and try it. Use when testing a change as a user would.
   ---

   # Try the app

   1. Start the app and reach it as `## Run it` in `README.md` says.
   2. While the README has no such section, there is no app to start: run the
      commands that the card names.
   3. Stop everything that you started.
   ```

   The ticket that first makes the app start then has a criterion that `## Run it`
   in `README.md` says how to start, reach and stop it. In an existing repo
   with an app to start, whose README has no `## Run it` that says so, this Chore
   writes that section too, with a second criterion for it, and the grill settles
   what it says.

   The grill can rule out any other temper standard the same way, as a Constraint
   with its reason. Test-first and the 90% changed-line coverage are never ruled out.

9. **The QA cards.** Make them last, when the tickets have their numbers. A QA card
   (type `qa`) is a test of several tickets together, as a user would try them. A
   ticket here is any card but an Epic or a QA card, a Spike too.
   - **Each Epic with more than one ticket** gets one, titled
     `QA: e2e test of <Epic>`, with the Epic as its `parent`. Every ticket of the
     Epic blocks it. An Epic with one ticket gets none.
   - **The project** always gets one last one, titled
     `QA: e2e test of the whole project`, with the Initiative as its `parent`. Every
     Epic, and every ticket directly under the Initiative, blocks it. When an
     Epic has a QA card, the body of this last one says
     *Runs the tests of every Epic's QA card again, once everything else is Done.*
     Give it tests of its own when a user's path goes through more than one Epic,
     and always when no Epic has a QA card. Without such tests, it has no
     `## Journeys` heading.

   A QA card never blocks a ticket or an Epic. Its body holds its tests in exactly
   this form, with each heading at the start of its line:

   ```markdown
   ## Journeys

   ### J1: A click is counted

   Cards: KAN-11, KAN-12, KAN-13
   Start: the app is running, with no links in it

   | Step | Do                                    | Expect                 |
   |------|---------------------------------------|------------------------|
   | 1    | Run `linkctl add https://example.com` | It prints a short code |
   | 2    | Open the short link in a browser      | example.com opens      |
   | 3    | Run `linkctl stats <code>`            | It prints `clicks: 1`  |
   ```

   Tests are numbered from J1, and steps from 1. `Cards:` names only tickets of that
   Epic, or of the project on the last QA card. Nothing else stands under
   `## Journeys`, no note and no code block. A `|` inside a cell is `\|`, which is
   `\\|` in the JSON.

   Write the tests in the grill: once the tickets are settled, one round proposes
   them in full, one numbered question for each test. Each test is one path that a
   user takes through several tickets.
   - **Start** says what is there before step 1, so that a stranger can set it up.
   - **Do** is one action: the exact command, address, button or text typed.
   - **Expect** is what is seen then, word for word. When the value can't be known
     before, say what it looks like, such as *a code of 6 letters*.

   Ask about every vague word, the user's or your own: *works*, *correctly*,
   *properly*, *as expected*, *successfully*, *fast*, *test that*, *check that*,
   *etc.* Ask what exactly is done, or what exactly is seen, and propose the answer.

Done when the user has no more answers and the tree sits in Backlog.

## 3. The "go"

Run `tree-check --json '{"initiative":"#1"}'`. It changes nothing, and looks at the
tree with the code that will build it:

- `problems`: put each right on its card, and run it again until there are none.
  Make a missing card in Backlog, also where it says Ready.
- `neverStart`, once there are no problems: these cards can't start as the tree is
  now. Find the cause, put it right with the user, and run it again:
  - `blocks` links that make a card wait for itself: the user removes the wrong one
    in Kaneo;
  - the label `Paused` on the card or above it;
  - a card without a type beside a QA card: move it to Done or out of the project;
  - a card in Grilling, or in a column that isn't temper's;
  - a card in In Review, Testing or Blocked, or one that waits to land, in a project
    that already runs: it may stay in the list, with what waits for it.
- `order`: the order in which temper builds the cards. Show it with the tree. With
  `Record the architecture` anywhere but right before the last QA card, its links
  are missing.

Then show the user:

1. what they get, from the Initiative;
2. the tree, in this form, with what each card waits for:

   ```
   KAN-1 Short links (Initiative)
     KAN-2 Say how to start and try the app (Chore, docs-only)
     KAN-3 Foundations (Epic) after KAN-2
       KAN-4 Bring the gates up to standard (Story)
     KAN-5 Links (Epic) after KAN-2, KAN-3
       KAN-6 Add a link (Story)
       KAN-7 Open a link (Story) after KAN-6
       KAN-8 QA: e2e test of Links (QA) after KAN-6, KAN-7
     KAN-9 Record the architecture (Chore, docs-only) after KAN-2, KAN-3, KAN-5
     KAN-10 QA: e2e test of the whole project (QA) after KAN-2, KAN-3, KAN-5, KAN-9
   ```

3. the tests of each QA card in full, as the go approves them too;
4. what the user has to do: merge the pull request of `Say how to start and try the
   app`, when the tree has it, as Claude Code loads that file and nothing else
   starts before; answer the Spikes, for now (*What temper builds today*, at the
   top); merge the last pull request.

Then ask once: *Go?* A no says what to change: change it, and come back here.

On yes, run `go --json '{"initiative":"#1"}'`, with the Initiative's ref. It
moves every Backlog card in the Initiative's tree to Ready, and every card of
temper's that blocks one there, then the Initiative to In Progress, last. Only
this Initiative's tree moves: the board's other cards stay where they are. If
`go` fails part way, run it again: it moves only what is left.

Done when the tree is Ready and the Initiative is In Progress.

## 4. After the go

The command ends here. Tell the user:

- **Building:** the Architect designs the project first, on the Initiative. Then
  temper builds the tickets one by one. Each gets a small pull request into the
  project's branch, and temper merges it.
- **Testing:** QA runs the tests of each QA card on the project's branch. A test that
  fails gets a Bug card, and the tests run again after the fix. When a test fails for
  the third time, the QA card goes to Blocked and asks the user.
- **The end:** once every card is Done, temper opens one pull request to main. Only
  the user merges it. For a change, they comment on it before the merge, and say
  where, what happens now and what should happen after. temper makes a ticket of the
  comment, asks on the ticket when it isn't clear, and runs all tests again after the
  change.
- **Following along:** `temper status` on the VM shows the current card and
  phase, the queue, open PRs, Blocked and Paused cards; `temper logs` follows the
  events as they come.
- **Blocked cards:** a Blocked card holds up only what waits for it. Its note says
  what to do. An Epic or an Initiative in Blocked holds up every card below it.
- **Pausing:** with the `Paused` label on the Initiative, temper finishes the card
  it is building, and then builds and merges nothing in this project until the
  label is removed. `temper pause` on the VM pauses every project.
- **Follow-ups:** a comment on a Done card becomes a follow-up card in Backlog,
  outside the project. Put it under the Initiative and in Ready to have it built
  with the rest.
- **Scope:** small edits go straight on the board; a scope change goes through a
  re-grill, recorded on the Initiative. Cards In Progress or later are never
  changed mid-build.

Done when the user has been told what happens to the tree and how to follow it.
