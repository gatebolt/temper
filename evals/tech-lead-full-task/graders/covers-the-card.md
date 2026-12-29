---
type: regex
target:
  source: file
  path: .scratch/greet-options/plan.md
pattern: '^(?=[\s\S]*^- Criteria: .*\bC1\b)(?=[\s\S]*^- Criteria: .*\bC2\b)(?=[\s\S]*^- Criteria: .*\bC3\b)(?=[\s\S]*^- Criteria: .*\bC4\b)(?=[\s\S]*^- Criteria: .*\bC5\b)(?=[\s\S]*^- Criteria: .*\bC6\b)(?=[\s\S]*^- Criteria: .*\bC7\b)'
flags: m
---
