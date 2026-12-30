# Grill record

- Guiding rule from the user: clarity, no guessing.
- Q2: the plan gets a `## For the Tech writer` section above the first task, one line per docs-only criterion: `- C3 — README.md: <what to write>`. Number, file and what to write are all required. The ticket's wording wins over the plan's.
- Q3: when QA fails a criterion the plan gave to the Tech writer, it goes back to the Tech writer with what QA saw, not to the Engineer. Today `qaFailures` sends every failed criterion to the Engineer. Code criteria still go to the Engineer.
- Q4: the Tech writer's report must answer every criterion it was given, saying where in the docs it is met; a missing one refuses the report. Formats must be consistent with those already used on the ticket and in reports.
- Q5: one shape in both the plan section and the report's `criteria:` list: `C3 — README.md — <what>` (no colon after the file). `criteria:` is the key QA's report already uses. The ticket's `- [ ] C3: …` lines do not change.
- Q6: a criterion has one owner: a task or the Tech writer's section, never both. Both refuses the plan, naming the criterion. Two tasks may still share a criterion, as today.
- Defaults put to the user in the closing summary: file must be a doc file; every problem listed at once; accepted plans are not held to new refusals; a piece of a split card needs code; when code stops the Tech writer, a blocking finding stands in for the criterion's answer; two role evals.
