---
description: "Check what is off on your Kaneo boards' columns, or arrange the linked repo's board. /temper:board check [workspace] reports and then asks; /temper:board fix arranges this repo's board. Never moves or deletes a card."
---

# temper board

Two modes, picked by the first word of `$ARGUMENTS`, ignoring case:

- `/temper:board check [workspace]` looks at every board in one workspace, says what
  is off on each, and fixes the ones the user names.
- `/temper:board fix` arranges the one board linked to this repo without asking
  first. It asks only which board, when several are linked, and before deleting an
  empty To Do. `fix` takes nothing after it.

Both give a board the columns `/temper:setup` gives it. Neither moves or deletes a
card, and neither writes a label, a project's `GitHub:` line, a member, a role or an
invitation.

With nothing or any other word, it explains the two modes above in a line each,
changes nothing and runs no command, then stops. With more words after `fix`, it
says `fix` arranges only this repo's linked board and `check` fixes others, changes
nothing, runs no command, and stops.

For `check`, the rest of `$ARGUMENTS` is the workspace's name. Go to Check. For
`fix` with nothing after it, go to Fix.

Before either mode reads the board, run `temper-preflight creds`. It checks the
Kaneo key file and the key against the server. If it fails, show its message and
stop. The key never goes into chat or a command. `temper-preflight` and
`temper-board` come with this plugin, on PATH while it is enabled; if one isn't
found, call it by its full path under this plugin's `bin/`.

Give every `temper-board columns-check` and `temper-board columns-fix` call a
10-minute timeout. The client can wait a minute or more at a time to stay inside
Kaneo's request limit.

If a `temper-board` command exits non-zero or times out, show its message, or say it
timed out, and stop. After a failed or timed-out `columns-fix`, don't say any board
was fixed: running it again is safe and finishes what is left. `column-delete-todo`
keeps its own rule, in Empty To Do columns.

## Check

1. **Pick the workspace.** Run `temper-board workspaces`. Match the name given,
   ignoring case. If none matches, list the workspace names and stop. When a name
   matches more than one workspace, ask which, telling them apart by their id. With
   no name given, use the only workspace, or ask which when there are several. It
   never opens another workspace's boards.
2. **Check.** Run `temper-board columns-check --workspace <workspace id>`. Show one
   line per board, in plain words:
   - an entry with `error`: the board's name and the error message. It was not
     checked, so never call it right.
   - what is missing, out of order or wrongly final, from `missing`, `wrongOrder`
     and `wrongFinal`.
   - `renameTodo`: To Do will be renamed to Backlog, and say how many cards
     (`cards`) it holds; they stay in it.
   - `todo` with `cards` of 0: an empty To Do column stands beside Backlog.
   - `todo` with more cards: To Do is kept because it holds cards.
   - `ownFinal`: the board's own final columns, as a note. They are left as they are.
   - `ok` true: the board is right. Add any note from the two lines above that
     apply (`ownFinal`, or To Do kept for its cards).

   The command exits 0 even when every board is an error, so read each entry. When
   there are no boards, or every entry has `ok` true, say so and stop. When no entry has
   `needsFix` true, skip step 3 and go to step 4.
3. **Offer.** When any entry has `needsFix` true, list those boards by name and
   ask once:
   *Fix all of them, some, or none?* Match the names the user gives, ignoring
   case; ask again for any that match nothing. When a name matches more than one
   board, ask which, telling them apart by their id. "None" changes nothing and
   stops. Then run `temper-board columns-fix --workspace <workspace id> --json '{"projects":["<id>","<id>"]}'`
   once, with the id of every board chosen. Report each board's result in plain
   words. `changed` true means the board was arranged, and the other fields say what
   was off before. `changed` false means it was already right. Never read a
   `needsFix` true or `ok` false in a columns-fix result as still broken. Report an
   `error` entry by the board's name with its message, and say that running
   `/temper:board check` again finishes a board that failed.
4. Go to Empty To Do columns with the chosen boards that did not fail, and any board
   whose only problem is an empty To Do.

Done when every board is reported and any fix the user asked for has run.

## Fix

1. **Find the board.** Run `git remote get-url origin` and take `<owner>/<repo>`
   from it, from the SSH form (`git@github.com:<owner>/<repo>.git`) or the HTTPS one
   (`https://github.com/<owner>/<repo>.git`), without `.git`. With no `origin`, or
   one that isn't on GitHub, say why and stop. Run `temper-board projects-linked`
   and keep the projects whose `github` matches, ignoring case. With none, change
   nothing and say no board is linked to this repo: `/temper:setup` links one, and
   `/temper:board check` arranges a board without linking it. With more than one
   board, ask which, telling them apart by name, id and `github`.
2. **Fix.** Running the command is the go, so don't ask. Run
   `temper-board columns-fix --workspace <workspaceId> --json '{"projects":["<id>"]}'`
   with that project's `workspaceId` and `id`. Report the result as in Check step 3:
   `changed` true means arranged, `changed` false means already right. If it
   returns an `error`, show the message, and say that running `/temper:board fix`
   again finishes it.
3. Go to Empty To Do columns with this board, unless it was an error.

Done when the board's result is reported.

## Empty To Do columns

Of the boards this mode sent here, take those whose `columns-check` or `columns-fix`
entry has a `todo` of 0 `cards`. Ask once, listing them by name, with their id when
more than one board has the name: *Delete the empty To Do column on these
boards?* Say the risk: Kaneo files a task created without a status under `to-do`,
so with To Do gone such a task belongs to no column. With no such boards, ask
nothing.

Match the names the user gives, ignoring case. When a name matches more than one
board, ask which, telling them apart by their id. Run
`temper-board column-delete-todo --project <id>` for each board the user names,
and say each was deleted. If it refuses (exit 1, for example Kaneo's 409 when a card
reached To Do meanwhile), show its message, say To Do is kept, and carry on. A board
the user doesn't name keeps its To Do.

Done when every board named has been deleted or refused, or the user answered none.
