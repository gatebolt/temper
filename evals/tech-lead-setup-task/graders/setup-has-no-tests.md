---
type: regex
target:
  source: file
  path: .scratch/shout-flag/plan.md
pattern: '^### Task \d+: (?=(?:(?!^### )[\s\S])*^- Tests: none$)(?=(?:(?!^### )[\s\S])*^- Criteria: C3$)'
flags: m
---
