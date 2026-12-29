---
type: regex
target:
  source: file
  path: .scratch/greet-in-pieces/plan.md
pattern: '^### Task 2: [\s\S]*^- Criteria: .*\bC(?![34]\b)\d+\b'
flags: m
match: not_contains
---
