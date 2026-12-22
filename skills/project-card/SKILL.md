---
name: project-card
description: "Grills one piece of work into a single card on the repo's Kaneo board, for the temper watcher to build into a GitHub pull request. Load when /temper:project tells you to."
---

# Project: one card

The ask: what `/temper:project` passed.

This skill grills the ask into one card on the Kaneo board this repo is linked
to: a Story, Bug, Chore, Improvement or Spike, with no parent. The temper watcher
(an always-on service on the dev VM) builds it once it is in Ready and opens a
pull request to the default branch on GitHub. This skill never builds anything,
and it runs anywhere, macOS included.

With no ask given, ask what the card is for, then go on.

Load `temper:progress` before the first step. Every line this session posts uses
its shape.

This skill runs `temper-preflight` and `temper-board` from this plugin, on PATH
while it is enabled (if one isn't found, call it by its full path under this
plugin's `bin/`), and `git`.

## 1. Startup

1. Read `.claude/temper.md`. Take the project id from its
   `- Board: kaneo project <id>` line and the repo from its
   `- GitHub: <owner>/<repo>` line. With either line missing, say
   *This repo isn't linked to a board yet: run /temper:setup first.* and stop.
   Linking happens only in `/temper:setup`.
2. Run `temper-preflight node`, then `temper-preflight creds`. If either fails,
   show its message and stop. `temper-board` reads the Kaneo URL and key from
   `~/.config/temper/kaneo` itself. The key never goes into chat, a command, a
   file, a card, a comment or a log.

Every `temper-board` call runs bare, with `--project <id>` from the `Board:` line
and its arguments as one `--json '<args>'`:

```
temper-board card-create --project <id> --json '{"type":"story","title":"…","description":"…","column":"Backlog"}'
```

Done when both lines were found and every preflight check passed.

## 2. The grill

Load `temper:kinds` first. It settles the ask's kind as question 1 of round 1,
and says which questions that kind asks.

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

**Too big for one card.** An ask fits one card when it runs to about 400
hand-written lines or less, doesn't split into pieces that could ship on their
own, and needs no design step (`temper:kinds` §5).

When `temper:kinds` says the kind needs a tree (its table, or its design step), an
Initiative tree is the only way on. Say so and ask once: *Grill it as an
Initiative tree instead?* A no means the user narrows the ask to something that
fits one card; the grill then settles the kind again.

When the answers show the work only runs past about 400 hand-written lines, or
splits into pieces that could ship on their own, ask once:
*Grill it as an Initiative tree instead?*

- **Yes:** reuse the Initiative `/temper:project` passed. Move it back to Grilling:
  `card-move --json '{"ref":"<initiative>","column":"Grilling"}'`. Set its
  description to the ask and the grill record so far:
  `card-update --json '{"ref":"<initiative>","description":"<ask and grill record>"}'`.
  Then read `${CLAUDE_PLUGIN_ROOT}/commands/project.md` and follow it from its
  section 2, step 2, as a tree, with that Initiative and record. This skill ends
  there.
- **No:** carry on, and write a Decisions line on the card saying it was kept as
  one card against the size rule, with the user's reason.

A yes to either question takes the **Yes** path above.

Done when the user has no more answers and the card's kind and type are settled.

## 3. The card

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

Constraints go under `## Constraints`: the grill decisions that bind the card,
each with its reason, copied word for word from the grill record. `## Out of
scope` says what the card must not add. The grill settles whether the work runs a
service or needs one to run against; when it does neither, `No Docker: <reason>`
is one of its Constraints. Test-first and the
90% changed-line coverage are never ruled out.

Show the card's ticket and title, then ask once: *Move it to Ready now?* On yes,
`card-move --json '{"ref":"<ticket>","column":"Ready"}'`.

Tell the user: in Ready, the watcher builds it on its next poll, opens a pull
request, waits on its CI and moves the card to In Review with the PR link.
Merging is theirs. A Spike opens no pull request: the watcher writes its
decision on the card, updates the cards it affects and moves it to Done.
`temper status` on the VM shows what it is doing; in Backlog, the card
waits until they move it to Ready.

Done when the card is on the board, in Ready or Backlog as the user chose.
