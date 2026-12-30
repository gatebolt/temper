---
type: regex
target:
  source: file
  path: .scratch/shout-flag/plan.md
pattern: '^### Task \d+: (?=(?:(?!^### )[\s\S])*^- Tests: test/greet\.test\.js$)(?=(?:(?!^### )[\s\S])*^- Criteria: .*\bC1\b)'
flags: m
---
