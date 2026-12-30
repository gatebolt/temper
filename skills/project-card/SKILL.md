---
name: project-card
description: "Grills one piece of work into a single card on the repo's Kaneo board, for the temper watcher to build into a GitHub pull request. Load when /temper:project tells you to."
---

# Project: one card

The ask: what `/temper:project` passed.

This skill grills the ask into one card on the Kaneo board this repo is linked
to: a Story, Bug, Chore, Improvement or Spike, with no parent. The temper watcher
(an always-on service on the dev VM) builds the card once it is in Ready and opens
a pull request to the default branch on GitHub, unless it is a Spike. *What temper
builds today*, at the top of `/temper:project`, says what happens to that one. This
skill never builds anything, and it runs anywhere, macOS included.

Load `temper:progress` before the first step. Every line this session posts uses
its shape.

This skill runs `temper-board` from this plugin, on PATH while it is enabled (if
it isn't found, call it by its full path under this plugin's `bin/`), and `git`.

Every `temper-board` call runs bare, with `--project <id>`, the project id
`/temper:project` read, and its arguments as one `--json '<args>'`:

```
temper-board card-create --project <id> --json '{"type":"story","title":"…","description":"…","column":"Backlog"}'
```

## 1. The grill

Load `temper:kinds` first, for the kind's questions. The kind arrives confirmed
in the grill record and isn't asked again. A switch of kind still follows
`temper:kinds` §5.

Grill the ask in rounds. Ask the questions yourself, in this shape, rather than
loading `mattpocock-skills:grilling`. Each round lists every open question at
once: every decision the card needs whose own prerequisites are settled. Number
them, and give each a recommended answer worded so "yes" accepts it:

```
❓ **Round <n>**

1. **<title>**: <the question, with its options when it has them>
   ➡️ <your recommended answer, and why, in one line>

2. **<title>**: <the question>
   ➡️ <your recommended answer, and why, in one line>

Answer by number. A number you skip takes its recommendation; "yes" takes them all.
```

The user answers by number. A skipped number means its recommendation: record it
as the answer. A further round asks only the questions the new answers opened,
numbered from 1 again. A fact you can find yourself, in the repo or a library's
docs, you find instead of asking.

The card's type follows the kind, by the `temper:kinds` table. Check the type against what the card does, since the type
picks how it's built:

- **story:** something new: new code, a new file, command, endpoint or screen.
- **improvement:** existing behaviour made better: faster, clearer, more options.
- **bug:** existing behaviour that's wrong.
- **chore:** code reshaped without changing what it does: a refactor, a rename,
  moving files. A chore is built with the refactor process, which needs the tests
  to pass unchanged, so a card that adds code or behaviour is never a chore, however
  small (adding `lib/sum.js` is a story).
- **spike:** a question to answer before anything is built. Its answer is a
  decision, recorded on the card, and the cards it affects.

Keep a grill record as you go: each decision, with its reason.

**Too big for one card.** When the kind always needs a tree (its `temper:kinds`
table row is a tree alone, or its design step runs), or the answers show the ask
fails `temper:kinds`' one-card test, say so, and ask once:
*Grill it as an Initiative tree instead?* temper builds a tree as one project, with one
pull request into main at the end. A QA card holds the e2e tests of an Epic, or of the whole
project, and temper asks the user on a card in Blocked.

- **Yes:** reuse the Initiative `/temper:project` passed. Move it back to Grilling:
  `card-move --json '{"ref":"<initiative>","column":"Grilling"}'`. Add the line
  `Tree: sent back from one card, <reason>` to the grill record. Set its
  description to the ask and the grill record so far:
  `card-update --json '{"ref":"<initiative>","description":"<ask and grill record>"}'`.
  If the kind changed during this grill, swap the Initiative's label:
  `card-unlabel --json '{"ref":"<initiative>","name":"kind:<old kind>"}'`, then
  `card-label --json '{"ref":"<initiative>","name":"kind:<kind>"}'`.
  Then read `${CLAUDE_PLUGIN_ROOT}/commands/project.md` and follow it from its
  section 2, step 2, as a tree, with that Initiative and record. This skill ends
  there.
- **No, and the kind always needs a tree:** a tree is the only way on, so the
  user narrows the ask to something that fits one card; the grill then settles the
  kind again.
- **No, and only the size fails:** carry on, and write a Decisions line on the card
  saying it was kept as one card against the size rule, with the user's reason.

Done when the user has no more answers and the card's kind and type are settled.

## 2. The card

Create the card in Backlog, with no parent:
`card-create --json '{"type":"<type>","title":"…","description":"…","column":"Backlog"}'`.
`card-create` attaches its type label (`type:story`, `type:bug`, `type:chore`,
`type:improvement` or `type:spike`). Fill its contents for its type:

- **Story** and **Improvement:** user-story line, acceptance criteria, Out of
  scope, Constraints, task checklist, Decisions, and an empty review record.
- **Bug:** repro, expected vs actual, acceptance criteria, Out of scope,
  Constraints, and empty Root cause and regression-test link sections.
- **Chore:** scope, acceptance criteria, Out of scope, Constraints, task
  checklist, Decisions, and an empty review record.
- **Spike:** question, investigation, decision, affected cards.

Write the acceptance criteria as `/temper:project` shows in its section 2, step 5.

Constraints go under `## Constraints`: the grill decisions that bind the card,
each with its reason, copied word for word from the grill record. `## Out of
scope` says what the card must not add. The grill settles whether the work runs a
service or needs one to run against; when it does neither, `No Docker: <reason>`
is one of its Constraints. Test-first and the
90% changed-line coverage are never ruled out.

Show the card's ticket and title. For a Spike, say what happens to it in Ready
today (*What temper builds today*), and that its note will say what they can do
instead. Then ask once: *Move it to Ready now?* On yes, `card-move --json '{"ref":"<ticket>","column":"Ready"}'`.

For any type but spike, tell the user: in Ready, the watcher builds the card when
its turn comes, opens a pull request, waits on its CI and moves the card to In
Review with the PR link. Merging is theirs. For every type: `temper status` on the VM
shows what the watcher is doing; in Backlog, the card waits until they move it to Ready.

Done when the card is on the board, in Ready or Backlog as the user chose.
