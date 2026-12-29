---
type: regex
target:
  source: file
  path: .scratch/greet-in-pieces/plan.md
pattern: '^### Task 2: (?=[\s\S]*^- Criteria: .*\bC3\b)(?=[\s\S]*^- Criteria: .*\bC4\b)'
flags: m
---
