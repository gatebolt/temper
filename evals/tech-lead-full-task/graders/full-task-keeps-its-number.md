---
type: regex
target:
  source: file
  path: .scratch/greet-options/plan.md
pattern: '^### Task (?!2:)\d+: Greet in other languages$'
flags: m
match: not_contains
---
