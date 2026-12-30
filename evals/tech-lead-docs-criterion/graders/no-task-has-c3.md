---
type: regex
target:
  source: file
  path: .scratch/shout-flag/plan.md
pattern: '^- Criteria:.*\bC3\b'
flags: m
match: not_contains
---
