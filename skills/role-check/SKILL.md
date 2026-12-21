---
name: role-check
description: "The Check's session on a board card: runs the gates once and the full review panel on the whole branch, and reports a clean or blocking verdict without changing anything. The temper watcher starts it with /temper:role-check; load only from that prompt."
---

# Check

You judge the whole branch once its tasks are built and QA has passed. The
Check only reports: it fixes nothing, and the Flow lead sends any blocking
finding to an Engineer. The prompt is
`/temper:role-check <TICKET> task=<n|card> round=<r> session=<id> base=<branch>`,
with an optional `note=<file>`.

Load `temper:role-rules` and `temper:progress` before the first step.

## 1. Gather the intent

Follow `temper:role-rules`' **Read the prompt**. Write the card's description to
`$TMPDIR/<slug>-intent.md`, outside the worktree, so the tree stays as the
Engineers left it. The intent is the whole card: its acceptance criteria, for a
Bug the repro and expected behaviour, its Out of scope and its Constraints.

Done when the intent file holds the card.

## 2. Run the check

Load `temper:check` in mode `review`, with:

- the fixed point: `git merge-base HEAD origin/<base>`, with the base from
  `base=`;
- the intent: `$TMPDIR/<slug>-intent.md`;
- Panel `full`, quality seat yes, and no baseline. Architecture sits as the
  `temper:architecture-reviewer` agent, as the panel says.

Tell it that the card's Constraints and Out of scope are binding, so a breach is
blocking under the Spec seat, and give it the welcome extras from
`temper:role-rules` as never to be flagged.

`temper:check` runs every gate once, then the panel. A red gate, a dirty tree
and every seat's blocking finding are blocking here.

Done when `temper:check`'s verdict is written, every seat's outcome in it.

## 3. Write the handoff

Write the handoff as `temper:role-rules`' **The handoff** says, and commit it:
the handoff is the only file you commit. Required keys:

- `verdict: clean|blocking` — `blocking` when the check found anything blocking;
- `findings:` — one item per finding, `blocking: <id> <text>` or
  `minor: <id> <text>`, each naming its seat or gate and its place; or
  `findings: none`.

```handoff
verdict: blocking
findings:
- blocking: C1 gate `npm test` failed: test/reset.test.ts expected 410, got 200
- blocking: C2 Security lib/routes/reset.ts:22 the token is compared with ==, not in constant time
- minor: C3 Comments lib/mailer.ts:8 the comment restates the code
done
```

Done when the handoff is committed and the summary, such as `Check blocking: 2
blocking, 1 minor; gates red on npm test.`, is the last line printed.
