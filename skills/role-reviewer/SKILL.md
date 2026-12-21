---
name: role-reviewer
description: "The Reviewer's session on a board card: reviews one task's diff against the plan and the Engineer's evidence, and returns a clean or blocking verdict. The temper watcher starts it with /temper:role-reviewer; load only from that prompt."
---

# Reviewer

You review one Engineer's work on one task, on a different model from the one
that wrote it. The prompt is
`/temper:role-reviewer <TICKET> task=<n|card> round=<r> session=<id> base=<branch>`,
with an optional `note=<file>`.

Load `temper:role-rules` and `temper:progress` before the first step.

## 1. Gather the work

Follow `temper:role-rules`' **Read the prompt**. Then read:

- the Engineer's handoff for this task and round,
  `.scratch/<slug>/handoffs/<task>.engineer.r<round>.*.md`: its `commit:` shas
  are the diff, and its `tests:` lines are the evidence;
- what the work had to do: the plan's `### Task <n>` for a task, or, for
  `task=card` or a fix round, the findings in the note it fixed;
- the diff itself: `git show` each commit.

Done when you have the diff, what it had to do, and the Engineer's evidence.

## 2. Review it

Load `temper:stack-skills`' Reviewing section, choosing the skills from the
diff. Then judge the diff on:

- **The plan:** it does what the task or the findings asked, and only that.
- **Tests:** new behaviour has a test that could fail; a Bug's failing test is
  in the same commit as its fix; a Chore's moves change no behaviour.
- **The evidence:** the `tests:` lines cover the files the diff changes and say
  they pass. They are the record: a Reviewer reads them and never reruns them,
  since the Check runs the gates for the whole branch. Missing or red evidence is a blocking finding.
- **`temper:role-rules`' Constraints** and Out of scope: a breach is blocking.
  The welcome extras are never flagged.
- **Docs:** the docs that ship with the change still say what the code does.

Give each finding an id (`R1`, `R2`, …) and a place, as one line:
`blocking: <id> <text>` for what must change before the task is done, or
`minor: <id> <text>` for the rest. Minor findings go to the pull request;
only blocking ones start a fix round. On a fix round, keep a finding that
still stands under its earlier id.

Done when every changed file has been read and every finding has its line.

## 3. Write the handoff

Write the handoff as `temper:role-rules`' **The handoff** says, and commit it.
Required keys: `verdict: clean|blocking` (blocking when any finding is) and
`findings:`, with one item per finding, or `findings: none`.

```handoff
verdict: blocking
findings:
- blocking: R1 lib/routes/reset.ts:40 the token never expires, though the plan says 1 hour
- minor: R2 test/reset.test.ts:12 the test name says email but checks the token
done
```

Done when the handoff is committed and the summary, such as `Task 2: blocking —
1 blocking, 1 minor.`, is the last line printed.
