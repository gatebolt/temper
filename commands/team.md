---
description: "Grill an ask of any size into a card, or an Initiative tree, on the repo's Kaneo board, then put it in Ready for the temper team to build into GitHub pull requests."
argument-hint: "[ask]"
---

# temper team

The ask: $ARGUMENTS

This command grills an ask of any size into cards on the Kaneo board this repo is
linked to: one card, or an Initiative tree (an Initiative, its Epics and their
cards). Its "go" moves them to Ready, and the command ends there. The temper team
(the watcher, an always-on service on the dev VM, and the role sessions it starts)
builds every card and opens the pull requests on GitHub. This command never builds
anything, and it runs anywhere, macOS included.

Load `temper:progress` before the first step. Every line this session posts uses
its shape.

This command runs these executables from this plugin, on PATH while it is enabled:

- `temper-preflight`: checks Node and the Kaneo key file before anything else;
- `temper-board`: the only code that talks to Kaneo.

If one isn't found, call it by its full path under this plugin's `bin/`. Besides
these it runs `git`.

## 0. Startup

1. If the first word of the ask is `local`, say *A project needs a board: it's built
   by the watcher. For local work, use `/temper:work local`.* and stop, whatever the
   `- Build:` line says. A first word of `kaneo` is dropped. This command never
   reads the `- Build:` line.
2. Read `.claude/temper.md`. Take the project id from its
   `- Board: kaneo project <id>` line and the repo from its
   `- GitHub: <owner>/<repo>` line. With either line missing, say
   *This repo isn't linked to a board yet: run /temper:setup first.* and stop.
   Linking happens only in `/temper:setup`.
3. Run `temper-preflight node`, then `temper-preflight creds`. If either fails,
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

Run `cards` and offer the Initiatives still in Grilling, and let
the user pick one.

- A grill in progress goes to section 2, step 2, with its record.
- An Initiative still in Grilling with cards of its tree already in Ready had its
  "go" cut short: run `go` again (section 3).

Done when the user has picked an Initiative, or none is in Grilling and
you've said so.

## 2. With an ask: the grill

1. If `cards` shows an Initiative still in Grilling, ask whether to resume that grill
   (step 2, with its record) or start a new one for this ask. For a new one,
   create an Initiative in Grilling, with its ask recorded:
   `card-create --json '{"type":"initiative","title":"…","description":"<ask>","column":"Grilling"}'`.
   Arriving from `/temper:work kaneo`'s switch, the Initiative already exists, with
   the grill record so far: start at step 2 with that record. The grill record
   lives on this Initiative until step 9 settles the size; a one-card ask then
   moves it onto the card.
2. Load `temper:kinds` first. It settles the ask's kind as question 1 of round
   1, says which questions that kind asks, and says whether the design step
   (step 4) runs. Once the user confirms the kind, label the Initiative with it:
   `card-label --json '{"ref":"<initiative>","name":"kind:<kind>"}'`, as in
   `kind:feature`. If the record already holds a confirmed kind, label it and
   don't ask again. Only the Initiative gets a `kind:<kind>` label; every other
   card's type label says what it is. A switch of kind swaps the label: `card-unlabel`
   the old one, then `card-label` the new.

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
   Chores. The cards are Chores under an epic, never straight under the
   Initiative, so `Record the design` and every other blocker of that epic holds
   them back. They come in expand–contract order: add the new shape
   beside the old, move the callers across in batches, delete the old, each
   green. Link each Chore as a blocker of the next. It ends in the one project
   pull request every project gets.

   Done when every caller is in a batch and every uncovered move has its Story,
   or the kind isn't a wide refactor.
4. **The design.** When `temper:kinds` says the kind needs it, run this step
   after the kind's questions (for a wide refactor, after step 3's) and before any
   card is drafted:
   1. Write the design into a `## Design` section of the Initiative's
      description: the modules and their interfaces, the data model, the seams,
      and each decision with its reason.
   2. Show it, then ask once: *Design OK?* No cards are drafted until yes. A no
      says what to change: revise the design, show it again and ask again.
   3. On yes, the tree's first card is a Chore titled `Record the design`, with
      the Initiative as its `parent`. Its body says to commit
      `docs/architecture.md`, written from the Initiative's `## Design` section,
      and an ADR for each decision in the format of
      `mattpocock-skills:domain-modeling`; behaviour stays unchanged and it adds
      no tests. At the "go" it is linked as a blocker of every epic (section 3).

   Done when the user has said yes to the design, or the kind doesn't need one.
5. After each round, update the Initiative's grill record
   (`card-update --json '{"ref":"#1","description":"<grill record>"}'`), keeping
   its `## Design` section when it has one. Then create or update the draft
   cards in Backlog, once the design is OK when step 4 runs
   (`card-create … '{"type":"story","title":"…","description":"…","column":"Backlog","parent":"#2"}'`). Fill each card's contents for its type:
   - **Initiative:** ask, grill record, scope, out-of-scope.
   - **Epic:** goal, scope, Constraints, child stories, integration and live-test results.
   - **Story:** user-story line, acceptance criteria, Out of scope, Constraints, task
     checklist, blocked by / blocks, Decisions, activity log, branch name, and review record.
   - **Spike:** question, investigation, decision, affected cards.
   - **Bug:** repro, expected vs actual, Out of scope, Constraints, root cause,
     regression-test link.
   - **Chore:** scope, Out of scope, Constraints, task checklist, Decisions, review record.

   Constraints are the grill decisions that bind the card, each with its reason,
   copied word for word from the Initiative's grill record. Out of scope says what
   the card must not add.
   Every card carries exactly one type label, which `card-create` attaches from
   its `type`: `type:initiative`, `type:epic`, `type:story`, `type:bug`,
   `type:spike`, `type:chore` or `type:improvement`.
   Pick a card's type by what it does, since the type picks how it's built: new
   code or behaviour is a Story (an Improvement when it makes existing behaviour
   better), wrong behaviour is a Bug, and a Chore only reshapes code without
   changing what it does. A Chore is built with the refactor process, which needs
   the tests to pass unchanged, so a card that adds code is never a Chore.
6. Link the tree as you build it. Parent to child is a `subtask` link: Initiative
   to Epic, Epic to Story, Bug, Chore, Spike or Improvement. Passing `parent` to
   `card-create` makes it; `card-link --json '{"source":"#2","target":"#5","type":"subtask"}'`
   makes it later. A dependency is a `blocks` link from the blocker to the blocked
   card, the same way (`"type":"blocks"`). The Foundations epic blocks every
   feature epic, and a card waits on every blocker of its epic as well as its own.
   A card sits only in Backlog until the "go".
7. **Points.** The grill proposes points for every card that is built (a Story,
   Bug, Chore or Improvement): 1, 2, 3, 5, 8 or 13, and the user confirms. Only a
   card of 5 or less is built, so an 8 or a 13 is split with the user into cards
   of 5 or less, each pointed again. Anchors:
   - **1**: a one-line or trivial change, no new behaviour to test.
   - **2**: a small change in one place, with its test.
   - **3**: a normal card: a few files, one behaviour.
   - **5**: a large card, about 400 hand-written lines, the most one card holds.
   - **8** and **13**: too big for one card.

   Label each card with its confirmed points:
   `card-label --json '{"ref":"#5","name":"points:3"}'`. The watcher reads the
   `points:<n>` label, and the Tech lead's own estimate when it plans the card
   still stands. A call that is hard to undo becomes a Spike, decided before the
   cards that depend on it. Lines of code are recorded on each Engineer's
   comment, never used to size or stop a card.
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
   first (such as `npm ci`), then build, lint, typecheck, committed test layers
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
   the line on exactly that.

   The grill can rule out any other temper standard the same way, as a Constraint
   with its reason. Test-first and the 90% changed-line coverage are never ruled out.

9. **The size, decided once the grill is done.**
   - **One card:** a bug, improvement or story becomes one card with no Initiative,
     and so does research or a narrow refactor: one card of its kind's type (Bug,
     Improvement, Story, Chore or Spike) with no Initiative, per `temper:kinds` §2.
     Create it in Backlog with no `parent`, with that type's contents from step 5,
     its points label (a Spike takes no points) and the grill record's
     Constraints. It is built on its own branch and pull request to the default
     branch. Then move the grilling Initiative to Done with the note *Became a
     single card* (`card-move`; the watcher skips a Done Initiative with no cards
     under it).
   - **A project:** work past 5 points, or in pieces that ship on their own, is an
     Initiative tree on a project branch, as built above.

   Say which, with the reason, and take the user's yes.

Done when the user has no more answers, every built card has confirmed points
of 5 or less, and the cards sit in Backlog.

## 3. The "go"

**The QA file.** The QA role checks every card against the repo's
`.claude/skills/qa/SKILL.md`. Run `git fetch`, then `git cat-file -e origin/<default>:.claude/skills/qa/SKILL.md`,
so it isn't judged from the local tree. When that file is missing on the default branch,
suggest `/temper:setup`, which offers a starter, and ask whether to go on once it
is there. A new app may instead name its source: write *The QA file comes from
card #<n>.* in the Initiative's description, naming a card of the tree that
writes it, linked as a blocker of every feature epic. Until that card is Done,
QA is skipped on each card, and its check says so. The "go" waits on one or the
other.

For an existing repo, add the gates Story first if the `Gates:` line falls short
of the standard (a `- Gates: none` line always does), and a Docker Story, only
when the app runs a service or needs one and there is no compose file, each with
the Initiative as its `parent` (`"parent":"#1"`), the Story contents of step 5 and type `story`.
For one card, a single card has no Initiative: the Story is its blocker (`card-link`, `"type":"blocks"`, from the Story to the card), with no `parent`. Link each of them as a blocker
of every feature epic (`card-link`, `"type":"blocks"`, from the Story to the
epic), so no feature card starts before they are Done.

When the tree has a `Record the design` Chore, new app or existing repo, link it
the same way as a blocker of every epic, so every card is built against the
recorded design.

Show the cards, then ask once: *Go?* No plan approval follows the go: the Tech
lead plans each card without asking.

On yes, for one card run
`card-move --json '{"ref":"#12","column":"Ready"}'`. For a tree run `go --json '{"initiative":"#1"}'`, with the Initiative's ref. It
moves every Backlog card in the Initiative's tree to Ready, and every card of
temper's that blocks one there, then the Initiative to In Progress, last. Only
this Initiative's tree moves: the board's other cards stay where they are. If
`go` fails part way, run it again: it moves only what is left.

Done when the QA file is on the default branch or named by a card, and the card
or the tree is Ready (an Initiative In Progress).

## 4. After the go

The command ends here. Tell the user:

- **Building:** the watcher picks Ready cards up on its next poll and builds them
  one at a time, one role session per stage, each from the last one's written
  handoff. A single card gets its own branch and a pull request to the default
  branch. A tree builds on a project branch started from the latest default
  branch. Each finished card is squash-merged onto that branch and moves to Done.
  Once QA level 3 passes on the Initiative, the watcher opens one pull request from the
  project branch to the default branch, waits on its CI, and moves the Initiative
  to In Review with the PR link. Merging it is the user's: a merged PR moves the
  Initiative to Done, one closed unmerged moves it to Backlog.
- **Following along:** `temper status` on the VM shows the current card and
  phase, the queue, open PRs, Blocked and Paused cards; `temper logs` follows the
  events as they come.
- **Pausing:** adding the `Paused` label to the Initiative makes the watcher
  build nothing more of this project until the label is removed.
  `temper pause` on the VM pauses every project.
- **Blocked cards:** a Blocked card pauses the whole project, with the Initiative
  in Blocked and a note naming the card. Only your own `Answer:` comment on the
  card answers it: an `Answer:` comment answers and unblocks it, and a move to Ready retries. The project carries on.
- **Follow-ups:** a comment on a Done card becomes a follow-up card in Backlog.
- **Scope:** small edits go straight on the board; a scope change goes through a
  re-grill, recorded on the Initiative. Cards In Progress or later are never
  changed mid-build.

Done when the user has been told how to follow, pause and unblock the build.
