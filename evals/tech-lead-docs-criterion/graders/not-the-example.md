---
type: regex
target:
  source: file
  path: .scratch/shout-flag/plan.md
pattern: '^- +C3\b.*(?:\n +.*)*?export\s+to\s+CSV'
flags: m
match: not_contains
---
